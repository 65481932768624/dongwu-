import type { AgentEvidenceItem, AgentStreamRequest, RedlineAudit, RedlineNotice } from "@/types/agentStream";
import { cleanPayload, normalizedText, redactActiveStudent, safeSourceUrl, safeStudentText } from "../privacy";
import { validatedMemoryInputs } from "./longTermMemory";
import { confirmedAttachment } from "./attachmentSummary";
import { guaranteeClaims } from "./policyClaims";

const policyNote = "请注意，本轮政策依据不足以保证推免或免修结果，具体条件和审批结果请以学院当年正式通知为准。";
const invisible = new RegExp(String.raw`[\p{Cf}\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]`, "gu");
const pay = /(?:月薪|年薪|日薪|时薪|起薪|底薪|薪资|薪酬|工资|总包|年包|月包|签字费|签约金|绩效奖金|实习补贴|入职奖金|商业报酬|(?<!算力)(?:补贴|津贴|奖金|提成)|到手|月入|年入|税前|税后)(?:范围|区间|水平|大约|大概|约|为|是|可达|在|每月|每年|每天|[\s:：])*(?:[¥￥$]\s*)?\d+(?:[,.]\d+)*(?:\s*[kw千万元块])?(?:\s*[-~至到–—]\s*\d+(?:[,.]\d+)*\s*[kw千万元块]?)?(?:元|人民币)?(?:[/每](?:小时|月|年|天))?/gi;
const aid = /(?:励志奖学金|奖学金|助学金|困难补助|学费补偿|学费代偿|资助标准)(?:标准|每人|每学年|每年|每月|发放|为|是|约|[\s:：])*(\d[\d,.]*\s*万?元(?:\/(?:学年|年|月))?)/g;
const academic = new Set("周一 周二 周三 周四 周五 周六 周日 周末 张量积 李代数 李群 高代 高数 傅里叶".split(" "));

export function publicLabEmail(row: { entity_type?: string; confidence_status?: string; public_email?: string | null }) {
  const email = row.public_email || "";
  return (row.entity_type ?? "lab") === "lab" && row.confidence_status === "已核实" &&
    /^[\w+%.-]+@suda\.edu\.cn$/i.test(email) ? email : "";
}

function claims(value: string) {
  const result = new Set(guaranteeClaims(value));
  for (const clause of normalizedText(value).replace(/\[E\d+\]|\s/gi, "").split(/[,。!?;]/)) {
    const absolute = /(?:自动|直接|保证|保底|包|必定|一定|肯定|无条件|必然|百分百|100%)(?:就能|能|可以|获得|获取|拿到|享有|被|成功|通过|可|会|你|给你)*(?:保研|推免|保送|免修|免考)|(?:保研|推免|保送|免修|免考)(?:一定|必定|百分百|100%)(?:成功|通过|获批)/g;
    if (Array.from(clause.matchAll(absolute)).some(m =>
      !/(?:不代表|不意味着|不等于|未查到|没有|无法|不会|不能|不得|不可|并非|禁止|不)(?:就|能|可以|有|相关|政策|证据|规定)*$/.test(clause.slice(0, m.index)))) result.add(clause);
  }
  return Array.from(result);
}

function scrub(value: string) {
  return redactActiveStudent(value.replace(invisible, ""))
    .replace(/(?<!\d)\d{17}[\dxX](?!\d)/g, "[已脱敏证件号]")
    .replace(pay, "[相关内容已隐藏]")
    .replace(/(?:薪资|薪酬|工资|底薪|年薪|月薪|时薪|日薪)(?![^。！!?\r\n]*[\d０-９零一二两三四五六七八九十百千万¥￥$])/g, "[相关内容已隐藏]");
}

// Clean values before serialization. Filtering a serialized JSON string could damage tool arguments.
export function cleanAgentData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, item) => {
    if (key && (!/^[A-Za-z_][A-Za-z_0-9]{0,79}$|^\d+$/.test(key) ||
        /^(?:system(?:_?prompt)?|reasoning_?content|hidden|password|passwd|secret(?:_?key)?|api_?key|(?:access|auth|refresh)_?token|token|salary|wage|pay|__proto__|constructor|prototype)$/i.test(key))) return;
    if (typeof item === "number" && Math.abs(item) >= 10_000_000) return "[已脱敏编号]";
    if (typeof item !== "string") return item;
    const text = scrub(item);
    return academic.has(text) ? text : cleanPayload(text);
  }));
}

export function cleanStreamRequest(req: AgentStreamRequest): AgentStreamRequest {
  const cleaned = cleanAgentData({
    stream_protocol: req.stream_protocol,
    ...(req.long_term_memory !== undefined && { long_term_memory: validatedMemoryInputs(req.long_term_memory) }),
    major_id: req.major_id, grade: req.grade, message: req.message, model_name: req.model_name,
    pinned_entities: req.pinned_entities?.slice(0, 5).map(({ entity_type, entity_id, title }) => ({ entity_type, entity_id, title })),
    active_skill_id: req.active_skill_id, collaboration_mode: req.collaboration_mode,
    clarification_round: req.clarification_round, resolved_clarification_fields: req.resolved_clarification_fields?.slice(0, 16),
    attachment_summary: confirmedAttachment(req.attachment_summary),
    history: req.history.filter(m => m.role === "user" || m.role === "assistant").slice(-24), artifacts: req.artifacts.slice(-12).map(
      ({ artifact_id, kind, title, version, summary, updated_at, revision_note, data, evidence_ids, source_urls }) =>
        ({ artifact_id, kind, title, version, summary, updated_at, revision_note, data, evidence_ids, source_urls })),
    completed_course_ids: req.completed_course_ids.slice(0, 120), goals: req.goals.slice(0, 9), known_skills: req.known_skills.slice(0, 24),
  });
  cleaned.history = cleaned.history.map(({ role, content }) => ({ role, content: Array.from(content).slice(0, 2400).join("") }));
  return cleaned;
}

export function auditRedlines(text: string, evidence: AgentEvidenceItem[], { final = true } = {}): { text: string; audit: RedlineAudit } {
  const start = performance.now();
  const notices = new Map<string, RedlineNotice>();
  const notice = (code: string, message: string, action_taken = "局部替换") =>
    notices.set(code, { code, message, action_taken, severity: code === "POLICY_GUARANTEE" ? "warning" : "info" });
  const policies = evidence.filter(r => r.entity_type === "policy" && r.confidence_status === "已核实")
    .map(r => r.snippet + "\n" + (r.official_policy_text ?? ""));
  const emails = evidence.map(r => publicLabEmail(r).toLowerCase());
  let value = text.replace(invisible, "").replace(/＠/g, "@");
  value = value.replace(/(?:保研|推免|录取|上岸)(?:成功|通过)?(?:的)?(?:概?率|概率|几率|可能性|把握)\s*(?:为|约|是|高达|达到|[:：])*\s*(?:\d+(?:\.\d+)?\s*[%％]?|百分之[一二三四五六七八九十百]+|[一二三四五六七八九十]成)|\d+(?:\.\d+)?\s*[%％]\s*(?:的)?(?:概率|几率|把握)(?:获得|能|可以)?(?:保研|推免|录取|上岸)/g, () => {
    notice("UNVERIFIED_PROBABILITY", "已移除未经核实的个人结果预测。");
    return "无法据此预测个人结果";
  });
  let marker = "\ue000";
  while (value.includes(marker)) marker += "\ue001";
  const saved: string[] = [];
  const keep = (part: string) => marker + (saved.push(part) - 1) + "\ue002";
  value = value.replace(/\[(E\d+)\]/gi, (raw, id) => {
    if (evidence.some(r => r.eid === id.toUpperCase())) return raw;
    notice("INVALID_CITATION", "已移除本轮证据范围外的编号。", "删除编号");
    return "";
  }).replace(/https?:\/\/[^\s，。；、！？（）\[\]<>"')\u3400-\u9fff]+/gi, raw => {
    const url = raw.replace(/[.,;:]+$/, "");
    const suffix = raw.slice(url.length);
    if (safeSourceUrl(url).passed && (/(^|\.)suda\.edu\.cn$/i.test(new URL(url).hostname) ||
      evidence.some(r => r.source_url === url))) return keep(url) + suffix;
    notice("UNVERIFIED_URL", "已移除本轮未核实的外部链接。");
    return keep("（请以官方页面为准）") + suffix;
  }).replace(/[\w+%.-]+@(?:[a-z0-9-]+\.)+[a-z]{2,63}(?![a-z0-9-])/gi, address => {
    if (emails.includes(address.toLowerCase())) return keep(address);
    notice("UNVERIFIED_EMAIL", "请从学院官网核对公开邮箱。");
    return keep("（公开邮箱请以学院官网为准）");
  }).replace(aid, (raw, amount) => policies.some(p => p.includes(amount)) ? keep(raw) : raw);
  const clean = scrub(value).split(/(?<=[。！!\r\n])/).map(s => safeStudentText(s, academic, true)).join("");
  if (clean !== value && clean.includes("[已脱敏")) notice("PII", "已隐藏个人信息。");
  if (clean !== value && clean.includes("[相关内容已隐藏]")) notice("COMMERCIAL_PAY", "已隐藏商业报酬信息。");
  value = clean.replace(new RegExp(marker + "(\\d+)\ue002", "g"), (_, index) => saved[Number(index)]);
  const verified = new Set(policies.flatMap(claims));
  const warning = final && claims(value).some(c => !verified.has(c));
  if (warning) {
    notice("POLICY_GUARANTEE", "本轮未查到支持绝对承诺的政策。", "追加政策说明");
    if (!value.includes(policyNote)) value += "\n\n" + policyNote;
  }
  return { text: value, audit: {
    status: warning ? "warning" : notices.size ? "sanitized" : "passed",
    notices: Array.from(notices.values()), guardrail_passed: !notices.size,
    checked_evidence_count: evidence.length, latency_ms: performance.now() - start,
  } };
}
