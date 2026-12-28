import type { GroundingAudit, GroundingIssue } from "@/types/api";
import { normalizedText as norm, redactActiveStudent, safeStudentText } from "../privacy";
import { guaranteeClaims } from "./policyClaims";

export interface EvidenceItem {
  eid: string; title: string; snippet: string; source_url: string; entity_id: string; entity_type: string;
  confidence_status: string; collected_at: string; advisor_name?: string; public_email?: string;
}
interface Entity { title: string; doc_type: string; advisor_name?: string }
const numeric = /(?:GPA|绩点|学分|排名|分数线|比例|门槛|阈值|保研|推免|申请条件|最低要求)\s*(?:至少|最低|不低于|达到|必须|要求|前|为|约|[≥>=:：]){0,5}\s*\d+(?:\.\d+)?[%％]?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:学分|万元|元(?:\/年)?|[%％]|绩点|GPA|月|年|分|名|人|天)|(?<!\d)(?:408|84)(?!\d)/gi;
const digits = (s: string) => s.toLowerCase().replace(/[\s,]/g, "");
const compiled = new WeakMap<Entity[], { names: Set<string>; pattern: RegExp }>();

export function catalogEntityIndex(docs: Entity[]) {
  const previous = compiled.get(docs);
  if (previous) return previous;
  const names = new Set(docs.flatMap(d => typeof d.advisor_name === "string" && d.advisor_name ? [d.advisor_name] : []));
  const terms = docs.filter(d => typeof d.title === "string" && ["lab", "major", "competition", "company", "outlet"].includes(d.doc_type)).map(d => norm(d.title));
  const pattern = [...terms, ...Array.from(names)].filter(w => w.length >= 2)
    .sort((a,b) => b.length-a.length).map(w => w.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")).join("|");
  const index = { names, pattern: new RegExp(pattern || "(?!)", "g") };
  // V8 compiles large alternatives on first use. Warm them when loading the catalog.
  index.pattern.test("苏州大学公开目录");
  index.pattern.lastIndex = 0;
  compiled.set(docs, index);
  return index;
}

export function groundingCritic(text: string, evidence: EvidenceItem[], docs: Entity[], _user = "") {
  const index = catalogEntityIndex(docs);
  const started = performance.now();
  const issues: GroundingIssue[] = [];
  function issue(code: GroundingIssue["code"], severity: GroundingIssue["severity"], action_taken: string) {
    issues.push({ code, severity, span: "[已隐去]", action_taken });
  }
  const sources = norm(evidence.map(e => e.title + " " + e.snippet).join("\n"));
  const allowed = new Set(sources.match(numeric)?.map(digits));
  const emails: string[] = [];
  const claims = guaranteeClaims(text);
  if (claims.length) {
    const verified = new Set(evidence.flatMap(e => guaranteeClaims(e.snippet)));
    if (claims.some(claim => !verified.has(claim))) {
      issue("UNVERIFIED_POLICY", "major", "改用本轮已核实的政策依据");
      text = "";
    }
  }
  let reply = norm(text).replace(/[\ue000\ue001]/g, "")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, mail => {
      if (/@suda\.edu\.cn$/i.test(mail) && evidence.some(e => e.entity_type === "lab" && e.public_email?.toLowerCase() === mail.toLowerCase()))
        return "\ue000" + (emails.push(mail)-1) + "\ue001";
      issue("FABRICATED_EMAIL", "critical", "移除未核实邮箱");
      return "（请以学院官网为准）";
    })
    .replace(/https?:\/\/[^\s，。；、！？（）\[\]<>"')]+|\[E\d+\]/gi, ref => {
      if (evidence.some(e => ref === e.source_url || ref === "[" + e.eid + "]")) return ref;
      issue("INVALID_CITATION", "minor", "移除无效引用");
      return "";
    })
    .replace(/(导师|教授|指导教师|课题组|实验室)\s*(?:[:=]|是|为)\s*([\u3400-\u9fffA-Za-z·]{2,32})/g, (match, label, name) => {
      if (label === "课题组" || label === "实验室") {
        if (evidence.some(e => e.entity_type === "lab" && e.title === name)) return match;
        issue("UNGROUNDED_ENTITY", "major", "移除证据外条目");
        return "相关方向";
      }
      if (evidence.some(e => e.entity_type === "lab" && e.advisor_name === name)) return match;
      issue("INVENTED_ADVISOR", "major", "改用目录证据");
      return "校内教师";
    })
    .replace(/[\u3400-\u9fffA-Za-z·]{2,48}有限公司/g, name => {
      if (sources.match(/[\u3400-\u9fffA-Za-z·]{2,48}有限公司/g)?.some(company=>name.endsWith(company))) return name;
      issue("UNGROUNDED_ENTITY", "major", "改用已核实的企业名称");
      return "相关企业";
    })
    .replace(index.pattern, name => {
      if (index.names.has(name)) {
        if (evidence.some(e => e.advisor_name === name)) return name;
        issue("UNGROUNDED_ADVISOR", "major", "移除证据外导师");
        return "相关";
      }
      if (sources.includes(name)) return name;
      issue("UNGROUNDED_ENTITY", "minor", "移除未引证条目");
      return "相关方向";
    })
    .replace(/([\u3400-\u9fff]{2,4}?)(副教授|教授|老师|导师|课题组)/g, (match, name: string, role: string) => {
      if (role === "课题组" && evidence.some(e => e.entity_type === "lab" && e.title.includes(name))) return match;
      if (sources.includes(match) || evidence.some(e => e.advisor_name && name.endsWith(e.advisor_name)) ||
          /(?:专业|辅导员|任课|学院|指导|联系|授课|相关|目标|对口|咨询|匹配|科研|推荐|校内|苏大|已核验|未核验|核验|的)$/.test(name)) return match;
      issue("INVENTED_ADVISOR", "major", "改用目录证据");
      return "校内教师";
    })
    .replace(numeric, n => {
      if (allowed.has(digits(n))) return n;
      issue("UNVERIFIED_NUMBER", "minor", "移除无依据数值");
      return "（具体数值以当年通知为准）";
    });
  const clean = safeStudentText(redactActiveStudent(reply), undefined, true);
  if (reply !== clean) issue("COMPLIANCE_REDACTED", "critical", "隐去敏感内容");
  reply = clean.replace(/\ue000(\d+)\ue001/g, (_, n) => emails[Number(n)] || "");
  const nums = issues.filter(i => i.code === "UNVERIFIED_NUMBER");
  if (nums.length >= 2) nums[0].severity = "major";
  const fallback = issues.some(i => i.severity === "major") || issues.filter(i => i.code === "UNGROUNDED_ENTITY").length > 2;
  const audit: GroundingAudit = { issues, status: fallback ? "fallback_evidence" : issues.length ? "patched_locally" : "passed",
    checked_evidence_count: evidence.length, guardrail_passed: !issues.some(i => i.severity === "critical"),
    extra_llm_calls: 0, critic_latency_ms: performance.now() - started };
  return { reply: issues.length ? reply : text, audit };
}
