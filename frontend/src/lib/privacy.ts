import type { LabFilters } from "@/types/api";

const stripInvisible = (text: string) => text.replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
export const normalizedText = (text: string) => stripInvisible(text).normalize("NFKC");

export function sanitizeLabFilters(params: LabFilters): LabFilters {
  const clean = (value: string) => safeStudentText(redactActiveStudent(value));
  const cleanList = (values?: string[]) => values?.slice(0, 256).map((value) => clean(value).slice(0, 160));
  return {
    ...params,
    campus: params.campus && clean(params.campus).slice(0, 160),
    skill: params.skill && clean(params.skill).slice(0, 160),
    q: params.q && clean(params.q).slice(0, 1200),
    known_skills: cleanList(params.known_skills),
    completed_skills: cleanList(params.completed_skills),
    interests: cleanList(params.interests),
  };
}

export function safeText(value: string, preserveAid = false, statutoryCell = false) {
  value = stripInvisible(value);
  const modifier = String.raw`(?:约莫|大约|大概|大致|约为|约|将近|接近|左右|上下|[:=\s])`;
  const moneyStart = String.raw`[¥$￥\d零一二两三四五六七八九十百千万]`;
  const dayOrHour = String.raw`(?:天|日|小时|钟头|时|h(?:ou)?rs?\b|hours?\b|days?\b)`;
  const rateAmount = String.raw`(?:[¥$]\s*)?(?:\d[\d,.]*|[零一二两三四五六七八九十百千万]+)`;
  const rate = String.raw`(?<![a-z0-9])${rateAmount}\s*(?:人民币|元|块钱?|[kw千万元])?\s*[/／]\s*(?:${dayOrHour}|月|months?\b)|(?:日给|时给|日结|月结|每天|每日|每小时|按天给|按小时给|月给)\s*(?:给|发)?${modifier}*${rateAmount}\s*(?:元|块钱?|人民币|[kw千万元](?![a-z])|(?=$|[，。！？；,!?;）)]))|${rateAmount}\s*(?:元|块钱?|人民币)\s*(?:一|每)\s*(?:${dayOrHour}|个?月)|\b(?:day|daily|hourly|monthly)[ -]+(?:pay[ -]+)?rate\b|(?:日给|时给|日结|月结|按天给|按小时给|每天给|每小时给|每日给)\s*${modifier}*${rateAmount}`;
  const commercial = new RegExp(String.raw`薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|实习|税前|税后|基本|总)薪|授薪|带薪|工\s*资|薪金|薪俸|总包|年包|年终奖|劳务报酬|劳动报酬|(?:月|年|日)(?:收入|入账|入(?=${modifier}*${moneyStart}))|${rate}|\d+\s*薪|\b(?:salar(?:y|ies)|wages?|payroll|compensation|remuneration|stipends?|earnings|base\s*pay|take[- ]home pay|pay\s*(?:grade|band|range|rate|scale|package)|paid\s+per)\b|(?:到手|税前|税后)(?=${modifier}*${moneyStart})`, "i");
  const commercialRateShorthand = String.raw`(?<![a-z0-9.])\d+(?:\.\d+)?${modifier}*(?:k|w)(?![a-z])${modifier}*(?:[/／每]\s*(?:月|年|小时)|monthly|annually)|(?:每月|每年|按月|按年)${modifier}*\d+(?:\.\d+)?\s*(?:k|w)(?![a-z])|(?<![a-z0-9.])\d+(?:\.\d+)?\s*万\s*(?:[/／每]\s*(?:月|年)|annually|monthly)`;
  const colloquial = String.raw`(?:每个?|一)?(?:月|年)\s*(?:能|可以|可)?\s*(?:拿到?|赚到?|收|挣到?)${modifier}*${rateAmount}\s*(?:[kw](?![a-z])|[千万元块]|人民币)`;
  const explicitPay = new RegExp(commercial.source + String.raw`|${colloquial}|(?<![a-z0-9.])\d+(?:\.\d+)?\s*k\s*[-~～–—]\s*\d+(?:\.\d+)?\s*k(?![a-z0-9])|${commercialRateShorthand}`, "i");
  const restricted = new RegExp(explicitPay.source + String.raw`|\d+(?:\.\d+)?${modifier}*(?:k|w|千|万|元|人民币)${modifier}*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)`, "i");
  const periodicPay = /(?:\d[\d,.]*\s*(?:[kw千万元块]|人民币)+|[零一二两三四五六七八九十百千万]+[元块万])\s*(?:[/／每]\s*(?:月|年|小时)|monthly|annually)/i;
  const amount =
    /[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)|[零一二两三四五六七八九十百千万]+\s*[元块万](?!别|不要|不能|不可)/i;
  const context = /按月|每月|实习|转正|试用期|待遇|报酬|岗位|每小时|薪|工\s*资|总包|年包|招聘|offer|开价|给到|月给|校招给/i;
  const bareAmount =
    "\\d[\\d,.]{2,}(?![\\d,.])(?!\\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))";
  const barePay = new RegExp(
    `(?:${context.source})(?:期间|工资|待遇|发放|给到?|开到|可达|是|为|${modifier})*${bareAmount}`, "i"
  );
  const leadingAmount = new RegExp(`^${modifier}*(?:${amount.source}|${bareAmount})`, "i");
  let previousPay = false;
  const normalized = value.normalize("NFKC");
  const policyJoin = /(?:和|以及|另外)\s*(?=(?:请问|想问|苏大|苏州大学|国家|励志|学校|校内|学院|的)*(?:内部|关系|推免|保研|保送|政策|奖学金|助学金|国奖|资助|校赛|竞赛))/;
  function redactPayClause(part: string, first: boolean) {
    if (/^[。！？!?\r\n]$/.test(part)) {
      previousPay = false;
      return part;
    }
    if (part === ";" || part === "；" || !part.trim()) return part;
    const text = part;
    const detached = previousPay && leadingAmount.test(text.trimStart());
    const aid = /退役金|学费代偿|补偿代偿|国奖|国励|国助|生源地贷款|校园地贷款|家庭优待金|入伍奖励金|奖学金|助学金|助学贷款|困难补助|学费减免|学费补偿|贷款代偿|资助标准|国家教育资助|勤工助学/;
    const officialAid = /学费|一次性(?:开业|创业)补贴|场地租金补贴|创业带动就业补贴|(?:社会保险|社保)补贴|富民创业担保贷款|创业失败社保兜底|算力(?:券|补贴)|高质量数据集/;
    const commercial = explicitPay.test(text) || /薪|工\s*资|总包|年包|实习|转正|试用期|岗位|待遇|报酬|每小时|招聘|offer|开价|给到|月给|校招给|另外.*[/／每]月/i.test(text) || detached;
    const statutory = /^\s*(?:(?:全日制在校)?退役士兵(?:学生)?(?:全部享受|享受|同步提高至|统一为)3700元(?:\/生)?\/年|(?:高校在)?2500[—–-]5000元(?:范围)?内分2[—–-]3档(?:评定)?)$/;
    const officialAmount = preserveAid && (
      (first && /^\s*(?:20,?000|3,?700|4,?500|8,?000|10,?000[—–-]18,?000)元\/年$/.test(text)) ||
      (statutoryCell && /\d[\d,.]*\s*元\s*[/／]\s*(?:生\s*[/／]\s*)?年/.test(text))
    );
    if (!commercial && (aid.test(text) || preserveAid && officialAid.test(text) || statutory.test(text) || officialAmount)) {
      previousPay = false;
      return part;
    }
    const hasContext = context.test(text);
    const hasKeyword = restricted.test(text);
    const hasAmount = amount.test(text);
    const hasBarePay = barePay.test(text);
    previousPay = (hasContext || hasKeyword) && !(hasAmount || hasBarePay);
    return hasKeyword || periodicPay.test(text) || (hasContext && hasAmount) || hasBarePay || detached ? "[相关内容已隐藏]" : part;
  }
  const filtered = normalized.replace(/(?:\d,\d|[^,，。！？!?；;\r\n])+|[。！？!?；;\r\n]/g, (part, offset: number) => {
    const join = policyJoin.exec(part);
    if (join) {
      const prefix = part.slice(0,join.index);
      if (explicitPay.test(prefix) || context.test(prefix) || previousPay && leadingAmount.test(prefix.trimStart())) {
        return redactPayClause(prefix,offset===0) + ";" + redactPayClause(part.slice(join.index+join[0].length),false);
      }
    }
    return redactPayClause(part,offset===0);
  });
  return filtered === normalized ? value : filtered;
}

export function redactPhone(value: string) {
  value = stripInvisible(value);
  const separator = "[ \\t().\\-‐‑–\\u200b\\u200c\\u200d]*";
  const phone = new RegExp(
    `(?<![A-Za-z0-9])(?:tel(?:ephone)?|mobile|phone)?(?:(?:\\+86|0086)${separator})?1${separator}[3-9](?:${separator}[0-9]){9}(?![A-Za-z0-9])`,
    "gi"
  );
  const normalized = value.replace(/[０-９＋（）．－　]/g, (character) => character.normalize("NFKC"));
  let result = "";
  let offset = 0;
  for (const match of Array.from(normalized.matchAll(phone))) {
    result += value.slice(offset, match.index) + "[已脱敏手机号]";
    offset = match.index + match[0].length;
  }
  return result + value.slice(offset);
}

const commonSurname = String.raw`欧阳|司马|上官|诸葛|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹苏潘葛范彭鲁韦马苗方俞任袁柳唐罗薛贺倪汤滕殷傅余顾孟黄萧尹姚邵汪毛戴宋庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路江童颜郭梅盛林刁钟徐邱高夏蔡田胡霍万卢莫经房解丁邓洪包左石崔龚程邢裴陆翁荀于惠甄曲封储靳段富巫乌焦巴弓牧山车侯宁甘文温庄阎谭廖易龙曾谌覃赖肖叶白米岳关康仇涂艾单翟牟冉欧]`;
const advisorName = new RegExp(String.raw`(^|[,。;、!?\n][ \t]*)((?:${commonSurname})[\u3400-\u9fff]{1,2})(?=[ \t]*(?:[,。;、!?\n]|学号|手机|电话|邮箱|\[已脱敏|1[3-9]\d{9}|$))`, "g");
const advisorTerms = new Set("高数 高数挂 高考 高绩点 吴江 宁波 常州 苏州人 苏大人 宿舍 全国 金融 金工 李群 米哈游 周六 周日 周三 周一 周二 周四 周五 周末忙".split(" "));
const standaloneName = new RegExp(String.raw`^(?:${commonSurname})[\u3400-\u9fff]{1,2}$`);
const academicLabels = new Set("保研 考研 考公 留学 转专业 学术 科研 校招 辅修 法学 商法 民法 刑法 周末 周报 周计划 张量 方程 马原 杨枝塘 夏令营 单细胞 单科线 吴中 东吴 苏大 中文 英语 日语 数学 苏州 周易 张量法 金融".split(" "));

export function isStandaloneStudentName(value: string, majorNames?: ReadonlySet<string>) {
  const label = normalizedText(value).trim().replace(/^[「『“"']+|[」』”"']+$/g, "").trim();
  return standaloneName.test(label) && !academicLabels.has(label) && !majorNames?.has(label);
}

export function safeStudentText(value: string, majorNames?: ReadonlySet<string>, preserveAid = false, statutoryCell = false, advisorAliases?: ReadonlySet<string>) {
  value = stripInvisible(value);
  if (isStandaloneStudentName(value, majorNames) && !advisorAliases?.has(value.trim()) && !(advisorAliases && advisorTerms.has(value.trim()))) return "[已脱敏姓名]";
  const normalized = value.normalize("NFKC");
  const withoutContacts = normalized
    .replace(/(?<!\d)\d{17}[\dxX](?!\d)/g, "[已脱敏证件号]")
    .replace(
      /[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])/g,
      "[已脱敏邮箱]"
    )
    .replace(/(学号(?:是|为)?\s*[:=]?\s*)[A-Za-z]{0,4}[0-9](?:[ \t\-‐‑–]*[0-9]){7,11}(?![ \t\-‐‑–]*[0-9])/g, "$1[已脱敏学号]");
  const landlineRe = /(?<![A-Za-z0-9-])0512-(?:65880000|65880110|65880902|67165400|65880249|69395877|65886120)(?![A-Za-z0-9-])/g;
  const inLandline = (spans: Array<[number, number]>, start: number, end: number) =>
    spans.some(([s, e]) => s <= start && end <= e);
  const phoneCleaned = redactPhone(withoutContacts);
  const sepSpans: Array<[number, number]> = Array.from(phoneCleaned.matchAll(landlineRe), (m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const sepCleaned = phoneCleaned.replace(
    /(?<![A-Za-z0-9-])\d{4}(?:([-\s])\d{2,4}(?:\1\d{2,4}){1,3}|[-\s]\d{4,8})(?![A-Za-z0-9-])/g,
    (candidate, _sep, offset: number) => {
      if (inLandline(sepSpans, offset, offset + candidate.length)) return candidate;
      const digits = candidate.replace(/\D/g, "").length;
      return /^\d{4}-\d{2}-\d{2}$|^\d{4}[-\s](?:19|20)\d{2}$/.test(candidate) || digits < 8 || digits > 12
        ? candidate : "[已脱敏学号]";
    }
  );
  const idSpans: Array<[number, number]> = Array.from(sepCleaned.matchAll(landlineRe), (m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const cleaned = sepCleaned
    .replace(/(?<![A-Za-z0-9])[0-9]{8,12}(?![A-Za-z0-9])/g, (candidate, offset: number) =>
      inLandline(idSpans, offset, offset + candidate.length) ? candidate : "[已脱敏学号]"
    )
    .replace(
      /((?<!培养)联系人\s*[:=]?\s*|(?:联系|本人|学生|同学)(?:\s*[:=]\s*|[ \t]+)|(?:^|(?<=[,，。;；\r\n]))[ \t]*本人(?=[\u3400-\u9fff]{2,4}(?![\u3400-\u9fff])))[\u3400-\u9fff]{2,4}/g,
      "$1[已脱敏姓名]"
    )
    .replace(
      /((?:我叫|姓名(?:是|为|(?=\s*[:=])|(?=[\u3400-\u9fff])))[ \t]*[:=]?[ \t]*[「『“"']?)(?:(?!(?:和|及|与|填写|一栏|字段|信息|金额|加密|脱敏|住院号))[\u3400-\u9fff](?:(?!(?:同学|老师|来自|今年|目前|现在|想|请|可以|希望|正在|是|在|的|学号|手机|邮箱|邮件))[\u3400-\u9fff·]){1,7}|[A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Z][A-Za-z'-]*)*)/g,
      "$1[已脱敏姓名]"
    )
    .replace(
      /(我是[ \t]*[「『“"']?)((?!(?:大[一二三四五]|新生|学生|本科|硕士|博士|研一|研二|零基础|小白|新手|文科|理科|工科|商科|金融|中文|计科|苏大|转专业|在读|普通|应届|跨考|迷茫|准备|想要|打算|外院|传媒|材料))[\u3400-\u9fff]{2,4}?)(?=大[一二三四五1-5]|同学|老师|来自|今年|目前|现在|学号|手机|邮箱|[（(，,。！？!?；;、\s」』”"']|$)/g,
      (match, intro: string, name: string) => /(?:学|工程|技术|科学|管理|设计|教育|医学|艺术|专业)$/.test(name) || advisorAliases?.has(name)
        ? match : `${intro}[已脱敏姓名]`
    )
    .replace(
      new RegExp(String.raw`(?:各位|所有|全体|本科|大[一二三四]|新生|本校|在校|参军|迷茫|优秀|困难|退役|转专业)(?=同学)|((?:${commonSurname})(?:(?!同学)[\u3400-\u9fff]){1,3})(?=同学)`, "g"),
      (match, name: string | undefined, offset: number, source: string) => {
        const prefix = source.slice(Math.max(0, offset + match.length - 8), offset + match.length);
        const academicSuffix = /(?:理工或经管|高分子|工程管理|冶金与力学|文商背景|英语强背景|文商跨转|非视觉方向|公共卫生)$/;
        return name && !/[的们位名届级]|(?:各位|所有|全体|本科|大[一二三四]|新生|本校|在校|参军|迷茫|优秀|困难|退役|转专业)$/.test(name) && !academicSuffix.test(prefix)
          ? "[已脱敏姓名]" : match;
      }
    );
  const safe = advisorAliases ? cleaned.replace(advisorName, (match, prefix: string, word: string) =>
    academicLabels.has(word) || advisorTerms.has(word) || advisorAliases.has(word) || majorNames?.has(word) ? match : prefix + "[已脱敏姓名]") : cleaned;
  return safeText(safe === normalized ? value : safe, preserveAid, statutoryCell);
}

const privateUrlKey = /email|mail|phone|mobile|tel|student.?id|name|token|secret|password|session|credential|auth|学号|姓名|邮箱|手机/i;

function decodedUrlPart(value: string) {
  let decoded = value;
  for (;;) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return decoded;
      decoded = next;
    } catch {
      return decoded;
    }
  }
}

export function safeSourceUrl(value: string): { url: string; passed: boolean; invalid?: boolean } {
  if (!value) return { url: "", passed: true };
  try {
    if (!/^https?:\/\//i.test(value)) throw new Error();
    const url = new URL(value);
    const path = decodedUrlPart(url.host + url.pathname);
    if (url.username || url.password || safeStudentText(path) !== path) return { url: "", passed: false };
    const query = decodedUrlPart(url.search);
    const fragment = decodedUrlPart(url.hash);
    const queryPassed = Array.from(url.searchParams).every(([key, item]) => {
      const pair = `${decodedUrlPart(key)}=${decodedUrlPart(item)}`;
      return !privateUrlKey.test(decodedUrlPart(key)) && safeStudentText(pair) === pair;
    }) && safeStudentText(query) === query;
    const fragmentPassed = !privateUrlKey.test(fragment) && safeStudentText(fragment) === fragment;
    if (queryPassed && fragmentPassed) return { url: value, passed: true };
    if (!queryPassed) url.search = "";
    if (!fragmentPassed) url.hash = "";
    return { url: url.href, passed: false };
  } catch {
    return { url: "", passed: false, invalid: true };
  }
}

export interface CorrectionPayload {
  target_type: string;
  target_id: string;
  issue_description: string;
  suggested_source_url?: string;
}

let activeStudent: { student_id: string; name: string } | null = null;

export function setPrivateStudent(student: { student_id: string; name: string } | null) {
  activeStudent = student && { student_id: student.student_id, name: student.name };
}

export function redactActiveStudent(value: string) {
  value = stripInvisible(value);
  if (!activeStudent) return value;
  const rawFields: Array<[string, string, boolean]> = [
    [activeStudent.student_id, "[已脱敏学号]", true],
    [activeStudent.name, "[已脱敏姓名]", false],
  ];
  const fields = rawFields.sort(([a], [b]) => b.length - a.length);
  const normalized = value.normalize("NFKC");
  let cleaned = normalized;
  for (const [field, label, isId] of fields) {
    const trimmed = normalizedText(field).trim();
    if (!trimmed) continue;
    const isAsciiToken = /^[A-Za-z0-9._-]+$/.test(trimmed);
    if (isId && isAsciiToken && trimmed.length < 2) continue;
    const literal = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = isAsciiToken ? `(?<![A-Za-z0-9])${literal}(?![A-Za-z0-9])` : literal;
    cleaned = cleaned.replace(new RegExp(pattern, "giu"), label);
  }
  return cleaned === normalized ? value : cleaned;
}

export function cleanPayload<T>(payload: T, onRedaction?: () => void): T {
  return JSON.parse(JSON.stringify(payload, (key, value) => {
    if (key === "weekly_hours_num") return Number.isInteger(value) && value >= 1 && value <= 84 ? value : null;
    if (typeof value !== "string") return value;
    const clean = safeStudentText(redactActiveStudent(value), undefined, true);
    if (/\[已脱敏|\[相关内容已隐藏/.test(clean)) onRedaction?.();
    return clean;
  }));
}

export function sanitizeCorrection(payload: CorrectionPayload, majorNames?: ReadonlySet<string>) {
  const target = safeStudentText(redactActiveStudent(payload.target_id.trim()), majorNames);
  const description = safeStudentText(redactActiveStudent(payload.issue_description.trim()), majorNames);
  const type = safeStudentText(payload.target_type, majorNames);
  const source = payload.suggested_source_url?.trim() ?? "";
  const decoded = decodedUrlPart(source.replaceAll("+", " "));
  const url = redactActiveStudent(decoded) === decoded ? safeSourceUrl(source) : { url: "", passed: false, invalid: false };
  const passed = type === payload.target_type && target === payload.target_id.trim() && description === payload.issue_description.trim() && url.passed;
  return { passed, invalidUrl: Boolean(url.invalid), fields: {
    target_type: type, target_id: target.slice(0, 150),
    issue_description: description.slice(0, 1500), suggested_source_url: url.url,
  } };
}
