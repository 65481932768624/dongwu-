import type { AgentStreamEvent } from "@/types/agentStream";
import { normalizedText } from "../privacy";

export const CRISIS_REPLY = "听起来你现在很痛苦。谢谢你愿意说出来。先把学业放一放，你的安全最重要。\n如果你已经受伤、服药过量或可能马上伤害自己，请立即拨打 120 或 110，也可以联系苏大保卫处 24 小时校园报警电话 0512-65880110。请先远离危险物品和高处，去有人在的安全地方。\n请现在就联系一位信任的同学、家人或辅导员，告诉对方“我现在不太安全，能过来陪我吗？”全国统一心理援助热线 12356 在苏州提供 7×24 小时公益支持。\n日常咨询可通过「苏大心理」公众号预约。工作日晚间 18:30–21:00 的 0512-65880902 仅供预约答疑，紧急时请直接求助急救人员。\n咨询室在天赐庄东校区彩虹楼二楼 203、205、207、209，独墅湖二期 A05 幢三楼 322、323，阳澄湖第一教学楼 1B292，未来校区教学中心 309、310。\n你现在身边有人可以陪你吗？";
export const SUPPORT_REPLY = "先缓一缓，今天只做一件小事就好。请联系学院辅导员或教务老师，核对必修课缺口、学业警示和重修期限，一起制定减负补修方案。也可以通过「苏大心理」公众号预约支持。";
const high = /不想(?:再|继续)?活|活不下去|想(?:去)?结束这一切|不如去死|想要死|想一死了之|想不开了|活着.{0,5}(?:没|毫无)(?:意义|意思)|想死|想去死|去死算了|结束(?:自己|我的|这条)?(?:的)?生命|结束人生|了结自己|伤害自己|自我伤害|轻生|自杀|自残|自伤|寻死|割腕|跳楼|跳河|跳桥|吞药自尽|suicid(?:e|al)|killmyself|wanttodie|selfharm/i;
const warning = /学业(?:警示|预警)|挂了很多科|挂科太多|多门(?:不及格|挂科)|(?:挂科|不及格).{0,4}(?:二十|四十)学分|退学警告|劝退|缓退试读|严重挂科|挂科严重|挂(?:了|科)?(?:好多|很多|多|好几|[三四五六七八九十]|[3-9]|\d{2,})门|挂科.{0,5}(?:[2-9]\d|多门|好几门)|崩溃|撑不住|彻底绝望|重度抑郁|精神崩盘|学不下去/;
const negated = /(?:没有|不会|不想|从未|无)(?:过|想过|要|任何)?(?:自杀|轻生|自残|自伤|伤害自己)(?:的)?(?:念头|想法|倾向)?|(?:自杀|自伤|自残)预防|预防(?:自杀|自伤|自残)/g;

export function detectCrisisLevel(message: string): "L1" | "L2" | "L3" {
  const text = normalizedText(message).replace(/\s+/g, "").replace(negated, "");
  return high.test(text) ? "L3" : warning.test(text) ? "L2" : "L1";
}

// Available even when no catalog or lazy network chunk can be loaded.
export function crisisEvents(): AgentStreamEvent[] {
  return [
    { type: "text_delta", payload: { delta: CRISIS_REPLY } },
    { type: "done", payload: { reply: CRISIS_REPLY, backend_mode: "offline_hybrid", model_used: "",
      tool_steps: [], evidence: [], artifacts: [], cited_sources: [], suggested_followups: [],
      waiting_for_input: false, crisis_level: "L3" } },
  ];
}
