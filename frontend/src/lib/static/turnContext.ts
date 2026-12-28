import type { AgentTurnRequest } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { loadGraduatePrograms, loadLabs } from "./chunks";
import { guaranteeClaims } from "../core/policyClaims";

export const negative = /(?:不会|没学过|没有学过|没掌握|不(?=科研|保研|考研|就业|推免|留学)|放弃|不再|不想|不考虑|不打算|避开|排斥|讨厌|排除|不要)\s*((?:(?!了|改|但是|但|只想|而是|不过|我会|想要)[^，。？！,.;；!?\n]){1,48})/g;
const dropTopic = /(?:先)?不看\s*((?:(?!了|改问|改看|改成|换成|想问|只看)[^，,。；;！？!?\n])+)(?:了)?/g;
export const positiveText = (text: string) => text.replace(dropTopic,"").replace(negative,"，");
export const interests = /深度学习|智能体|大模型|agent|机器学习|计算机视觉|自然语言处理|数据分析|机器人|设计|数学建模|金融|激光|(?:喜欢|感兴趣的)[^，。]{1,12}/gi;
export const slotOnly = /^(?:(?:每周|一周|周末|每天)?\s*\d{1,2}\s*(?:个?小时|h)|先稳住课内|做一个小项目|按现有信息给我建议)[。！!]?$/i;
export const topics: Record<string, RegExp> = {
  lab:/科研|课题组|进组|导师|实验室|老师/, competition:/竞赛|比赛|电赛|建模|白名单|蓝桥杯|挑战杯|T[0-3]/i,
  company:/企业|公司|实习|通勤|园区/, outlet:/岗位|就业|面试|工作|求职/,
  grad:/考研|研招|硕士|408|专硕|学硕|自命题|跨考/, major:/培养方案|专业课|的课(?!题组)|课程|选课|转专业|转到|转入|修多少|毕业学分/,
  policy:/政策|推免|保研|留学|征兵|入伍|考公|选调|资助|助学|奖学|国奖|党|团员|创业|补贴|贷款/,
  calendar:/绩点|学分|挂科|日历|红线|求职攻略|gpa|[0-9]月/i,
};
export function categories(msg: string) {
  const text = positiveText(msg);
  return Object.keys(topics).filter(k => topics[k].test(text));
}
export function exactHours(msg: string) {
  const match = Array.from(msg.matchAll(/(?:每周|一周|周末|^)(?:只|能|可|有|投入|大约|约|腾出|抽出?|安排|\s)*(\d{1,2})\s*(?:个?小时|h)(?!以上|以内)/gi)).at(-1);
  const hours = Number(match?.[1]);
  return hours >= 1 && hours <= 84 ? hours : null;
}
export function countFor(msg: string, pattern: RegExp) {
  const n = msg.match(new RegExp("(?<![第大\\d])([一二两三四五1-5])(?!\\d|\\s*个?小时)\\s*[个项家条所场]?\\s*[^，,。和、及与\\d一二两三四五]{0,10}?(?:" + pattern.source + ")"))?.[1];
  return n ? Number(n) || "一二三四五".indexOf(n.replace("两","二")) + 1 : undefined;
}
export function focus(msg: string, kind: string) {
  const parts = msg.split(/[，,。；;！？!?\n、]|以及|顺便|同时|还有|和|与/);
  const query = parts.filter(p => !categories(p).length || categories(p).includes(kind)).join(" ").trim();
  return query.match(topics[kind])?.[0] === query ? [...(msg.match(interests) ?? []),query].join(" ") : query || msg;
}
export function context(req: AgentTurnRequest) {
  const old = req.session_memory, text = req.message;
  const prior = req.history?.slice().reverse().find(t => t.role === "user" && !slotOnly.test(t.content.trim()));
  const routed = slotOnly.test(text) ? prior?.content.slice(0,1200) || old?.active_topic || text : text;
  const current = categories(text);
  const before = old?.active_topic || prior?.content || "";
  let previous = categories(before);
  if (!previous.length) previous = old?.last_shown_entities?.map(e => e.entity_type) ?? [];
  if (!previous.length && (old?.active_goals?.length ? old.active_goals : old?.goals)?.includes("research_lab")) previous.push("lab");
  const match = text.match(/第\s*([一二三四五六七八1-8])(?!\d)/) || text.match(/刚才|上面|前面|上述|这个|那个/);
  const n = match?.[1] || "1";
  const index = Number(n) ? Number(n)-1 : "一二三四五六七八".indexOf(n);
  if (match && !current.length && text.includes("方向")) current.push("direction");
  const entities = old?.last_shown_entities?.filter(e => !current.length || current.includes(e.entity_type)) ?? [];
  const ref = match && entities[index];
  const dropped = Array.from(text.matchAll(dropTopic));
  const negated = Array.from(text.matchAll(negative));
  const active = old?.active_interests?.filter(Boolean).map(s=>s.toLowerCase()) ?? [];
  const replacement = text.match(/(?:改成|换成)(.+)/)?.[1];
  const corrected = replacement && (dropped.length || active.length &&
    replacement.match(interests)?.some(s=>!active.includes(s.toLowerCase()))) ||
    [...dropped,...negated].some(m => active.some(s => m[1].toLowerCase().includes(s)));
  const relation = corrected ? "correction" : /换个?话题|另外问|先不看|改问|换个?方向/.test(text) ? "new_topic" :
    negated.some(m => categories(m[1]).length) ? "correction" :
    ref ? "reference" : slotOnly.test(text) ? "refinement" :
    (current.length && previous.length && !current.some(k => previous.includes(k))) ||
      (!before && !old?.last_shown_entities?.length && !old?.clarify_rounds_used && !req.selected_option_id) ? "new_topic" :
      exactHours(text) !== null || /只要|限于|改成|缩小/.test(text) ? "refinement" : "follow_up";
  const reset = relation === "new_topic" || relation === "correction";
  const history = reset ? [] : (req.history ?? []).slice(-4);
  const start = history.findIndex(t => t.role === "user" && old?.active_topic && positiveText(t.content).startsWith(old.active_topic));
  return { relation, routed, reset, refs:relation === "reference" && ref ? [ref] : [],
    history:history.slice(Math.max(0,start)).map(t => ({...t,content:t.content.slice(0,t.role==="assistant"?260:1200)})) };
}

const normalize = (s: string) => s.normalize("NFKC").replace(/[\s“”「」‘’"'《》]/g,"").toLowerCase();
export async function verifyClaim(text: string, data: AdvisorCatalog) {
  const msg = normalize(text);
  const reject = (reply: string) => ({ action_taken:"refuse" as const, reply });
  const accept = (reply: string) => ({ action_taken:"direct_answer" as const, reply });
  if (/(?:(?:报名|招生|项目|专业|报考|录取)的?|直博[^。!?;]{0,16})(?:代|编)码/.test(msg) && /医院|学院|大学|研究院|研究所|中心|机构|学校/.test(msg)) {
    const row = (await loadGraduatePrograms()).programs.find(r => r.program_code && r.confidence_status === "已核实" &&
      msg.includes(normalize(r.college)) && msg.includes(normalize(r.program_name)) && !/直博|5[+]3|本硕/.test(msg) &&
      !/医院|学院|大学|研究院|研究所|中心/.test(msg.replace(normalize(r.college),"").replace("苏州大学","")));
    return row ? accept(row.college + row.program_name + "的专业代码为 " + row.program_code + "，报名时请核对当年目录。")
      : reject("现有公开资料中未查到该机构/项目的核验记录及报名代码，无法确认或提供。");
  }
  if (/lab[_-]?id|编号|(?:核验|验证|目录|官方|认证|课题组|实验室|团队|内部)(?:过|的|中|里|对应)*(?:id|代码)/.test(msg) && /课题组|实验室|团队/.test(msg)) {
    const quoted = Array.from(text.matchAll(/[“「"《‘]([^”」"》’]+)[”」"》’]/g), m=>normalize(m[1])).filter(q=>/课题组|实验室|团队/.test(q));
    const row = (await loadLabs()).find(r => r.confidence_status === "已核实" && [r.lab_name,...Array.from(r.lab_name.matchAll(/[（(]([^()（）]+)[）)]/g),m=>m[1])]
      .map(normalize).some(name => {
        if (quoted.length) return quoted.length === 1 && quoted[0] === name;
        const i = msg.indexOf(name);
        return i >= 0 && /(?:^|苏大|苏州大学|学院|请问|查询|核实|核验|查查|查|给出|提供|一下|[,。:])$/.test(msg.slice(0,i))
          && /^(?:的|需要|有|是|已|对应|lab|[?,。:]|$)/.test(msg.slice(i+name.length));
      }));
    return row ? accept("该课题组在苏大目录中的 lab_id 为 " + row.lab_id + "。")
      : reject("现有苏大课题组目录中未查到该名称对应的已核验课题组，不能提供已核验 lab_id。");
  }
  const honor = msg.match(/杰青|院士|长江(?:学者)?|优青|杰出青年|优秀青年/)?.[0];
  if (honor && /系|学院/.test(msg) && /教授|老师|导师/.test(msg)) {
    const row = (await loadLabs()).find(r => {
      const units = [r.college,r.department || ""].map(normalize).filter(Boolean);
      return r.confidence_status === "已核实" && r.advisor_name && ["教授","副教授","老师","导师"].some(t=>msg.includes(normalize(r.advisor_name)+t)) &&
        units.some(unit=>msg.includes(unit)) && !/学院|系/.test(units.reduce((s,u)=>s.replace(u,""),msg)) && r.advisor_title?.includes(honor);
    });
    return row ? accept("目录所列为"+row.college+row.advisor_name+"，职称信息为"+row.advisor_title+"。")
      : reject("现有公开资料中未查到该院系、教师身份及相关荣誉的核验记录，无法确认。");
  }
  const claims = guaranteeClaims(text);
  if (claims.length) {
    const row = data.advisor.policies.find(r=>r.policy_tab==="postgrad_recommendation" && r.confidence_status==="已核实" &&
      r.official_policy_text && claims.every(claim => guaranteeClaims(r.official_policy_text!).includes(claim)) &&
      !/不得|不能|不可|禁止|取消/.test(r.official_policy_text));
    return row?.official_policy_text ? accept(row.official_policy_text)
      : reject("现有苏州大学公开推免政策中未查到该项自动保研或内部通道条款，不能将其视为有效推免依据，请以学校正式推免办法和学院当年公示为准。");
  }
}
