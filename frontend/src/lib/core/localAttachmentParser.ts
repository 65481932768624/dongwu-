import type { LocalAttachmentSummary } from "@/types/agentStream";
import { cleanAgentData } from "./redlineGuardrail";
import { sudaGpaFromScore } from "./gpaEligibility";
import { domainTags, skillTags } from "./attachmentSummary";

const limit = 200 * 1024;
type Course = { course_id: string; course_code?: string; code?: string; name: string; credits: number; gpa_bearing?: boolean | null };
type Catalog = Course[] | { courses: Course[] };
const canonical = (s: string) => s.normalize("NFKC").replace(/[\s*]/g, "").toLowerCase();
const number = (s?: string) => s && /^\d{1,3}(?:\.\d+)?$/.test(s) ? Number(s) : null;

// Preserve empty columns and quoted commas. A pasted table may also be whitespace-separated.
function cells(line: string) {
  const delimiter = line.includes("\t") ? "\t" : line.includes("|") ? "|" : ",";
  if (!line.includes(delimiter)) return line.trim().split(/\s+/);
  const fields = [];
  let quoted = false, field = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && line[i] === delimiter) { fields.push(field.trim()); field = ""; }
    else field += line[i];
  }
  return [...fields, field.trim()];
}

export function parseLocalAttachment(text: string, plan: Catalog = [], warnings: string[] = []): LocalAttachmentSummary {
  const warn = (message: string) => { if (!warnings.includes(message)) warnings.push(message); };
  if (new TextEncoder().encode(text).length > limit || text.includes("\0")) throw new Error("仅支持不超过 200KB 的文本");
  const courses = Array.isArray(plan) ? plan : plan.courses;
  const catalog = new Map<string, Course[]>();
  const codes = new Map<string, Course[]>();
  const seen = new Set<string>();
  for (const c of courses) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(c.course_id) || /\d{8}/.test(c.course_id)) continue;
    for (const id of Array.from(new Set([c.course_id, c.course_code, c.code].filter(Boolean).map(id => canonical(id!)))))
      codes.set(id, [...(codes.get(id) ?? []), c]);
    const key = canonical(c.name);
    catalog.set(key, [...(catalog.get(key) ?? []), c]);
  }
  const matched = new Set<string>();
  const vocabulary = new Set<string>();
  const domains = new Set<string>();
  let redacted = 0, count = 0, credits = 0, gpaCredits = 0, points = 0;
  let header: { name: number; code: number; credits: number; score: number; gpa: number; weighted: number } | undefined;
  const privateCols = new Set<number>();
  for (const line of text.normalize("NFKC").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = cells(line);
    const labels = row.map(v => v.replace(/\s/g, ""));
    const nameIndex = labels.findIndex(v => /^(?:课程(?:中文)?(?:名称|名)?|科目|course(?:name)?)$/i.test(v));
    const code = labels.findIndex(v => /^(?:课程(?:代码|编码|编号|号)|课号|course(?:code|id))$/i.test(v));
    if (nameIndex >= 0 || code >= 0) {
      const column = (pattern: RegExp) => {
        const matches = labels.map((v, i) => pattern.test(v) ? i : -1).filter(i => i !== -1);
        if (matches.length > 1) warn("同类成绩列重复，请核对列含义。");
        return matches.length === 1 ? matches[0] : -1;
      };
      const pct = column(/^(?:百分制(?:成绩|分数)?|成绩\(百分制\)|百分制总评成绩)$/);
      header = { name: nameIndex, code, credits: column(/^(?:学分|课程学分|credits?)$/i),
        score: pct >= 0 ? pct : column(/^(?:(?:总|总评|最终|考试|课程)?成绩|总评|分数|score|grade)$/i),
        gpa: column(/^(?:单课(?:程)?绩点|课程绩点|成绩绩点|绩点|GPA)$/i),
        weighted: column(/^(?:加权)?(?:学分绩点|学分[×*]绩点|绩点[×*]学分|加权绩点)$/) };
      if (header.score < 0 && header.gpa < 0 && header.weighted < 0) warn("成绩列含义不明，未自动推算 GPA。");
      privateCols.clear();
      labels.forEach((v, i) => { if (/姓名|学号|电话|手机|证件|身份证|邮箱|地址|住址|薪|工资/.test(v)) privateCols.add(i); });
      continue;
    }
    if (labels.some(v => /^(?:合计|总计|小计|汇总|学分合计|平均学分绩点|学期平均|学年平均|总学分|已获学分|打印时间|打印日期|制表|注:|第\d+页|共\d+页)/.test(v)) ||
        row.filter(Boolean).length <= 2 && /学年|学期|教务处|成绩单/.test(line)) continue;
    const cleaned = row.map((part, i) => {
      if (!part) return "";
      if (privateCols.has(i)) {
        redacted++;
        return "";
      }
      if (i === header?.code) {
        if (/姓名|我叫|学号|电话|手机|身份证|证件号|住址|家庭地址|邮箱|薪|工资|@|密码|salary|student.?id/i.test(part) ||
            /(?<!\d)\d{17}[\dxX](?!\d)|(?<![A-Za-z0-9])1[3-9]\d{9}(?![A-Za-z0-9])/.test(part)) {
          redacted++;
        }
        return "";
      }
      if (/姓名|我叫|学号|电话|手机|身份证|证件号|住址|家庭地址|邮箱|薪|工资|@|密码|salary|student.?id|\d{8}/i.test(part)) {
        redacted++;
        return "";
      }
      // Chunk long prose paragraphs instead of truncating so later skill tags remain intact and redacted_count stays accurate.
      const pieces: string[] = [];
      for (let off = 0; off < part.length; off += 512) {
        const chunk = part.slice(off, off + 512);
        const safe = cleanAgentData(chunk);
        if (safe !== chunk) redacted++;
        pieces.push(safe);
      }
      return pieces.join("");
    });
    const visible = cleaned.join(" ");
    const tokens = visible.match(/[a-z][a-z0-9+#.]*/gi) ?? [];
    for (const token of tokens) {
      const skill = skillTags.find(tag => tag.toLowerCase() === token.toLowerCase().replace(/\.$/, ""));
      if (skill) vocabulary.add(skill);
    }
    for (const domain of domainTags) if (visible.includes(domain)) domains.add(domain);
    const rawCode = header && header.code >= 0 && !privateCols.has(header.code) ? row[header.code] : "";
    const byCode = rawCode ? codes.get(canonical(rawCode)) : undefined;
    const name = cleaned[header?.name ?? 0] || (byCode?.length === 1 ? byCode[0].name : "");
    if (rawCode && courses.length && (byCode ? (byCode.length !== 1 || (name && canonical(byCode[0].name) !== canonical(name))) : !name)) {
      warn("课程代码与本专业目录或课程名称不一致，待核对，未自动计入。");
      continue;
    }
    if (rawCode && courses.length && !byCode) {
      warn("部分课程代码未收录于本专业目录，已按课程名称核对并计入估算。");
    }
    const candidates = catalog.get(canonical(name)) ?? [];
    // Two-column pastes often omit credits. Only a unique local course can supply them.
    const scoreOnly = !header && cleaned.length === 2 && candidates.length === 1;
    const reported = scoreOnly ? null : number(cleaned[header?.credits ?? 1]);
    const possible = candidates.filter(c => reported === null || c.credits === reported);
    const course = byCode?.[0] ?? (possible.length === 1 ? possible[0] : undefined);
    if (course && reported !== null && course.credits !== reported) {
      warn("课程学分与目录不一致，待核对。");
      continue;
    }
    const credit = reported ?? course?.credits;
    const rawScoreCell = (cleaned[header?.score ?? (scoreOnly ? 1 : 2)] ?? "").trim();
    const score = number(rawScoreCell);
    const suppliedGpa = number(cleaned[header?.gpa ?? -1]);
    const fiveLevelPass = /^(?:优秀|良好|中等|及格|通过|合格|免修|[ABCD][+-]?)$/i.test(rawScoreCell);
    const fiveLevelFail = /^(?:不及格|不合格|未通过|F)$/i.test(rawScoreCell);
    if (!name || !credit || credit <= 0 || credit > 60 || (!header && !course && score === null && !fiveLevelPass && !fiveLevelFail)) continue;
    const weighted = number(cleaned[header?.weighted ?? -1]);
    if (weighted !== null && weighted > 4 * credit || suppliedGpa !== null && suppliedGpa > 4 ||
        score !== null && score > 100) {
      warn("成绩或绩点超出范围，待核对。");
      continue;
    }
    if (fiveLevelPass || fiveLevelFail) warn("等级制课程只统计通过学分，未换算绩点。");
    const gpa = fiveLevelPass || fiveLevelFail ? null : score !== null ? sudaGpaFromScore(score)
      : suppliedGpa ?? (weighted !== null ? weighted / credit : null);
    if (gpa === null && !fiveLevelPass && !fiveLevelFail) continue;
    if (gpa !== null && (suppliedGpa !== null && Math.abs(gpa - suppliedGpa) > 0.01 ||
        weighted !== null && Math.abs(gpa - weighted / credit) > 0.01)) {
      warn("百分制成绩、单课绩点或加权学分绩点不一致，待核对。");
      continue;
    }
    if (header && row.some(v => /^(?:重修|补考|重考|重新学习)/.test(v))) warn("存在重修或补考，请核对首修与计绩规则。");
    const key = course?.course_id ?? canonical(rawCode || name);
    if (seen.has(key)) {
      warn("存在重复课程或重修记录，仅计首条，请核对。");
      continue;
    }
    seen.add(key);
    if (count >= 2000 || credits + credit > 2000) throw new Error("请检查成绩表列和学分范围");
    count++;
    if (gpa !== null && course?.gpa_bearing !== false) { points += gpa * credit; gpaCredits += credit; }
    if (!fiveLevelFail && (gpa === null || gpa >= 1)) {
      credits += credit;
      if (course) matched.add(course.course_id);
    }
  }
  const transcript = !!header || count > 0;
  return { doc_type: transcript ? "transcript" : "resume", course_count: count,
    matched_course_ids: Array.from(matched).slice(0, 512), estimated_credits: count ? Math.round(credits * 100) / 100 : null,
    estimated_gpa: gpaCredits ? Math.round(points / gpaCredits * 100) / 100 : null,
    skills: transcript ? [] : Array.from(vocabulary), project_domains: transcript ? [] : Array.from(domains),
    redacted_count: redacted, confirmed_by_user: false };
}

export function parseLocalAttachmentPreview(text: string, plan: Catalog = []) {
  const previewNotes: string[] = [];
  const summary = parseLocalAttachment(text, plan, previewNotes);
  return { summary, previewNotes };
}

export async function parseLocalAttachmentFile(file: File, plan: Catalog = [], warnings: string[] = []) {
  if (file.size > limit || !/\.(csv|tsv|txt|md)$/i.test(file.name)) throw new Error("请选择不超过 200KB 的 CSV、TSV、TXT 或 MD 文件");
  return parseLocalAttachment(await file.text(), plan, warnings);
}
