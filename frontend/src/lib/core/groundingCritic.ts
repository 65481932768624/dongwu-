import type { GroundingAudit, GroundingIssue } from "@/types/api";
import { normalizedText as norm, redactActiveStudent, safeStudentText } from "../privacy";
import { guaranteeClaims } from "./policyClaims";

export interface EvidenceItem {
  eid: string; title: string; snippet: string; source_url: string; entity_id: string; entity_type: string;
  confidence_status: string; collected_at: string; advisor_name?: string; advisor_title?: string; public_email?: string;
  match_level?: "exact" | "adjacent" | "filter_only";
  retrieval_hop?: 1 | 2;
  matched_field?: string;
  matched_excerpt?: string;
}
export interface CriticContext {
  majorNames?: string[];
  weeklyHoursBudget?: number | null;
}
interface Entity { title: string; doc_type: string; advisor_name?: string }
const numeric = /(?:GPA|绩点|学分|排名|分数线|比例|门槛|阈值|保研|推免|申请条件|最低要求)\s*(?:至少|最低|不低于|达到|必须|要求|前|为|约|[≥>=:：]){0,5}\s*\d+(?:\.\d+)?[%％]?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:学分|万元|元(?:\/年)?|[%％]|绩点|GPA|月|年|分(?!钟)|名|人|天|分钟|个?小时)|(?<!\d)(?:408|84)(?!\d)/gi;
const advisorSuffix = /(?:副教授|教授|研究员|副研究员|老师|导师|课题组|团队)$/;
const personal = /(?:你是|我是|你就读于?|就读于?|本人(?:是)?|作为|你的专业是|你所在的|你目前是)\s*(?:大[一二三四五]的?)?$/;
const rule = /免修|免考|认定|公示|请假|规定|要求|限时|时限|面试|保研|推免|学分|截止|期限|申请|招生|政策|录取|奖学|毕业|实习|学费|上限|下限/;
const hardRule = /免修|免考|认定|公示|请假|规定|要求|限时|时限|面试|保研|推免|学分|截止|期限|申请|招生|政策|录取|奖学|毕业|实习|学费/;
const commonMentorPrefix = /(?:[的是为和与及向给找问看查把将由被让请叫当按据以在从或等这那该某各每些个位几哪谁不未无非也都才就再又还只仅可能回会要需应须想先更最很太而但却并且故因之们里中内外有跟对]|任课|专业|授课|学院|指导|辅导员|联系|咨询|各位|这位|目标|相关|不同|对口|合适|加入|筛选|苏大|推荐|了解|科研|研究生|报考|选择|校内|匹配|心仪|研究|所在|这个|一个|已核验|未核验|核验|所有|全部|其他|其余|另外|上述|以上|以下|这些|那些|那个|多个|几个|两个|三个|每个|各个|哪位|那位|每位|某位|本院|同院|跨院|校外|本校|学校|院系|大学|企业|行业|产业|官方|公开|目录|对应|候选|备选|首选|意向|潜力|热门|核心|主力|重点|方向|领域|邻近|衔接|具体|同类|学科|学业|学术|实验|课题|项目|论文|毕业|本科|硕士|博士|硕博|保研|推免|考研|直博|联培|青年|年轻|资深|一线|优秀|知名|主讲|带队|班主任|教务|学工|行政|竞赛|双创|大创|实习|兼职|专任|兼任|外聘|客座|特聘|请教|沟通|对接|查询|挑选|进入|申请|拜访|约见|发给|抄送|确认|核实|通知|公告|招生|招募|信息|名单|列表|主页|邮箱|简介|情况|意见|建议|回复|反馈|要求|标准|说明|直接|间接|精准|潜在|视觉|图形|渲染|重建|感知|光学|成像|驾驶|智能|人工|机器|深度|学习|模型|算法|网络|系统|安全|芯片|电路|材料|纳米|化学|物理|数学|生物|医学|临床|药学|法学|金融|经济|管理|人文|语言|交叉|前沿|计算|数据|软件|信息|通信|电子|机电|能源|环境|建筑|纺织|音乐|体育|教育|传媒|心理|艺术|设计|三维|二维|多模态|具身|自动|控制|量子|光子|传感|声学)$/;
const studyActionVerb = /^\s*(?:学|复现|读|阅读|看论文|查证|核对|核实|拆解|搭建|运行|配置|调试|调研|联系|撰写|总结|梳理|入门|刷题|实操|跟进|跑通|测试|备考|准备|做|练|预习|复习|推进|完成|整理|实验)/;
const titles = /(?<![副助理])(?:副教授|教授|副研究员|研究员|副研究馆员|研究馆员|讲师|助理研究员)/g;
function claimAt(text: string, start: number, length: number) {
  const boundary = /[，,。；;！!？?\n]/;
  return [text.slice(0,start).split(boundary).at(-1) || "", text.slice(start+length).split(boundary)[0]];
}
const digits = (s: string) => s.toLowerCase().replace(/[\s,]/g, "").replace(/％/g, "%");
const compiled = new WeakMap<Entity[], { names: Set<string>; pattern: RegExp }>();

function parseWeeklyHours(text: string): number | null {
  const match = Array.from(text.matchAll(/(?:每周|一周|周末|^)(?:只|能|可|有|投入|大约|约|腾出|抽出?|安排|\s)*(\d{1,2})\s*(?:个?小时|h)(?!以上|以内)/gi)).at(-1);
  const hours = Number(match?.[1]);
  return hours >= 1 && hours <= 84 ? hours : null;
}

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

export function groundingCritic(text: string, evidence: EvidenceItem[], docs: Entity[], user = "", ctx?: CriticContext) {
  const index = catalogEntityIndex(docs);
  const started = performance.now();
  const issues: GroundingIssue[] = [];
  function issue(code: GroundingIssue["code"], severity: GroundingIssue["severity"], action_taken: string) {
    issues.push({ code, severity, span: "[已隐去]", action_taken });
  }
  const sources = norm(evidence.map(e => e.title + " " + e.snippet).join("\n"));
  const contextMajors = new Set((ctx?.majorNames ?? []).filter(Boolean).map(norm));
  const budget = ctx?.weeklyHoursBudget ?? (user ? parseWeeklyHours(user) : null);
  const allowed = new Set(sources.match(numeric)?.map(digits));
  const hasTitle = (name: string, role: string) => evidence.some(e => e.entity_type === "lab" &&
    e.advisor_name === name && e.advisor_title?.match(titles)?.includes(role));
  for (const major of Array.from(contextMajors)) {
    if (!major) continue;
    for (let i = text.indexOf(major); i >= 0; i = text.indexOf(major,i+major.length)) {
      const after = claimAt(text,i,major.length)[1];
      if (rule.test(after) && !sources.split("\n").some(s => s.includes((major+after).split("[")[0].trim())))
        issue("UNVERIFIED_POLICY", "major", "移除未取证的专业制度");
    }
  }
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
    .replace(/(导师|教授|指导教师|课题组|实验室)\s*(?:[:=]|是|为)\s*([\u3400-\u9fffA-Za-z·]{2,32})/g, (match, label, name: string) => {
      const base = name.replace(advisorSuffix, "");
      if (label === "课题组" || label === "实验室") {
        if (evidence.some(e => e.entity_type === "lab" && (e.title === name || (base && e.advisor_name === base && /(?:课题组|实验室|团队)$/.test(name))))) return match;
        issue("UNGROUNDED_ENTITY", "major", "移除证据外条目");
        return "相关方向";
      }
      for (const e of evidence) {
        if (e.entity_type !== "lab" || !e.advisor_name || !name.startsWith(e.advisor_name)) continue;
        const tail = name.slice(e.advisor_name.length);
        const role = tail.match(/^(老师|导师|副教授|教授|副研究员|助理研究员|研究员|讲师)/)?.[0];
        if (!tail || role && (["老师","导师"].includes(role) || hasTitle(e.advisor_name, role))) return match;
      }
      issue("INVENTED_ADVISOR", "major", "改用目录证据");
      return "校内教师";
    })
    .replace(/[\u3400-\u9fffA-Za-z·]{2,48}有限公司/g, name => {
      if (sources.match(/[\u3400-\u9fffA-Za-z·]{2,48}有限公司/g)?.some(company=>name.endsWith(company))) return name;
      issue("UNGROUNDED_ENTITY", "major", "改用已核实的企业名称");
      return "相关企业";
    })
    .replace(index.pattern, (name, offset: number, whole: string) => {
      if (index.names.has(name)) {
        if (evidence.some(e => e.advisor_name === name)) return name;
        issue("UNGROUNDED_ADVISOR", "major", "移除证据外导师");
        return "相关";
      }
      if (sources.includes(name) || (contextMajors.has(name) && personal.test(whole.slice(0,offset)))) return name;
      issue("UNGROUNDED_ENTITY", "minor", "移除未引证条目");
      return "相关方向";
    })
    .replace(/([\u3400-\u9fff]{2,4}?)(副教授|教授|副研究员|助理研究员|研究员|讲师|老师|导师|课题组)/g, (match, name: string, role: string) => {
      const advisor = evidence.find(e => e.advisor_name && name.endsWith(e.advisor_name))?.advisor_name;
      if (advisor && !["老师","导师","课题组"].includes(role)) {
        if (hasTitle(advisor,role)) return match;
        issue("INVENTED_ADVISOR", "major", "移除未经证实的职称");
        return name+"老师";
      }
      if (role === "课题组" && evidence.some(e => e.entity_type === "lab" && e.title.includes(name))) return match;
      if (sources.includes(match) || evidence.some(e => e.advisor_name && name.endsWith(e.advisor_name)) ||
          commonMentorPrefix.test(name)) return match;
      issue("INVENTED_ADVISOR", "major", "改用目录证据");
      return "校内教师";
    })
    .replace(numeric, (n, offset: number, whole: string) => {
      const [left,right] = claimAt(whole,offset,n.length);
      const clause = (left+n+right).replace(/\[E\d+\]/g,"").trim();
      const d = digits(n);
      const trailingNum = d.match(/(\d+(?:\.\d+)?)$/)?.[1];
      const trailingUnit = right.match(/^(学分|万元|元(?:\/年)?|[%％]|绩点|GPA|月|年|分(?!钟)|名|人|天)/i)?.[1];
      const combined = trailingNum && trailingUnit ? digits(trailingNum + trailingUnit) : "";
      if (allowed.has(d) || (combined && allowed.has(combined)) ||
          Array.from(allowed).some(a => a === d + "/年" || a === d + "/学年" || a === d + "/生/年")) return n;
      const duration = n.match(/^(\d+(?:\.\d+)?)\s*(天|分钟|个?小时)$/);
      if (duration && !hardRule.test(clause)) {
        const value = Number(duration[1]);
        if (duration[2] === "天") {
          if (budget && Number.isInteger(value) && value >= 1 && value <= 7 && /(?:分|分成|拆成|安排|拆分为)\s*$/.test(left)) return n;
        } else {
          const minutes = duration[2] === "分钟" ? value : value*60;
          if (/(?:每周|一周|周末)\s*$/.test(left) && budget && minutes === budget*60) return n;
          if (studyActionVerb.test(right) && minutes > 0 && minutes <= (budget ? budget*60 : 90)) return n;
        }
      }
      if (rule.test(clause)) {
        if (sources.split("\n").some(s => s.includes(clause))) return n;
      }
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
