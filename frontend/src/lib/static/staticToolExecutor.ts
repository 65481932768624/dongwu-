import type { AgentArtifact, AgentArtifactKind, AgentEvidenceItem, AgentStreamRequest } from "@/types/agentStream";
import { auditRedlines } from "../core/redlineGuardrail";
import { V22_READ_TOOLS, V22_TOOL_NAMES } from "../core/toolSchemas";
import { createStaticReadTools } from "./staticReadTools";
import { executeStaticArtifact, type NativeArtifactToolName, unknownEmail, verifyPreviousRecipient } from "./staticArtifactTools";

type Fields = Record<string, unknown>;
function clarificationCard(args: Fields, req: AgentStreamRequest): Fields {
  const deny = /学号|学籍号|姓名|名字|全名|真名|贵姓|大名|叫什[么麼]|手机|电话|号码|身份证|证件|校园卡|一卡通|宿舍|寝室|房间号|密码|口令|验证码|密钥|私钥|凭据|住址|地址|联系方式|邮箱|微信|qq号?|账号|帐号|银行卡|家住|住哪|真实身份|私密|联系电话|收入|薪|工资|报酬|待遇|已脱敏|已隐藏|忽略.*指令|https?|@|studentid|studentnumber|realname|fullname|yourname|^name$|idnumber|phone|identity|idcard|password|passwd|passcode|credential|mobile|salary|wage|email|secret|token|wechat|dorm/i;
  const safe = (v: unknown): v is string => {
    if (typeof v !== "string" || !v.trim() || Array.from(v.trim()).length > 240) return false;
    const norm = v.normalize("NFKC");
    const collapsed = norm.replace(/[^a-zA-Z0-9\u3400-\u9fff]/g, "");
    return !deny.test(norm) && !deny.test(collapsed) && auditRedlines(v, []).text === v;
  };
  const seen = new Set(req.resolved_clarification_fields);
  const round = (req.clarification_round ?? 0) + 1;
  const questions = [];
  if (round <= 2 && safe(args.title) && safe(args.reason) && Array.isArray(args.questions) &&
      args.questions.length >= 1 && args.questions.length <= 3) {
    for (const row of args.questions) {
      const { id, question, multi_select, options } = row ?? {};
      if (!safe(id) || !/^[a-z][a-z0-9_]{0,63}$/.test(id) || seen.has(id) || !safe(question) ||
          typeof multi_select !== "boolean" || !Array.isArray(options) || options.length < 2 ||
          options.length > 6 || !options.every(safe)) continue;
      const choices = Array.from(new Set(options.map((v: string) => v.trim())));
      if (choices.length < 2) continue;
      seen.add(id);
      questions.push({ id, question, multi_select, options: choices, allow_skip: true });
    }
  }
  if (!questions.length) return { error: "已达到澄清上限或字段已明确，请直接给出条件性方案。" };
  return { clarification_id: "clarify_" + round + "_" + questions[0].id, round, max_rounds: 2,
    title: args.title, reason: args.reason, questions,
    hit_count: questions.length, summary: `已发起 ${questions.length} 项条件澄清` };
}

export class StaticV22Dispatcher {
  readonly evidence: AgentEvidenceItem[] = [];
  readonly artifacts = new Map<AgentArtifactKind, AgentArtifact>();
  private readonly reads: ReturnType<typeof createStaticReadTools>;
  constructor(private req: AgentStreamRequest) {
    this.reads = createStaticReadTools({ req, evidence: this.evidence, artifacts: this.artifacts });
    for (const item of req.artifacts) {
      if ((this.artifacts.get(item.kind)?.version ?? 0) >= item.version) continue;
      this.artifacts.set(item.kind, item.kind === "outreach_email" ? {
        ...item, data: { ...item.data, recipient_email: unknownEmail, requires_confirmation: true, auto_send: false },
      } : item);
    }
  }


  verifyPreviousRecipient() {
    return verifyPreviousRecipient(this.artifacts);
  }

  get scoutFailed() { return this.reads.scoutFailed; }

  scout(deep: boolean) {
    return this.reads.scout(deep);
  }

  offlineFallback() {
    return this.reads.offlineFallback();
  }

  async execute(name: string, args: Fields): Promise<{ result: Fields; artifact?: AgentArtifact }> {
    if (!V22_TOOL_NAMES.includes(name)) throw new Error("未知工具");
    if (V22_READ_TOOLS.has(name)) return this.reads.execute(name, args);
    if (name === "request_student_clarification") return { result: clarificationCard(args, this.req) };
    return executeStaticArtifact(name as NativeArtifactToolName, args, {
      req: this.req, evidence: this.evidence, artifacts: this.artifacts,
    });
  }
}
