import type { LocalAttachmentSummary } from "@/types/agentStream";
import { cleanAgentData } from "./redlineGuardrail";
import { sudaGpaFromScore } from "./gpaEligibility";
import { domainTags, skillTags } from "./attachmentSummary";

const limit = 200 * 1024;
type Course = { course_id: string; name: string; credits: number; gpa_bearing?: boolean | null };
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

export function parseLocalAttachment(text: string, plan: Catalog = []): LocalAttachmentSummary {
  if (new TextEncoder().encode(text).length > limit || text.includes("\0")) throw new Error("仅支持不超过 200KB 的文本");
  const courses = Array.isArray(plan) ? plan : plan.courses;
  const catalog = new Map<string, Course[]>();
  for (const c of courses) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(c.course_id) || /\d{8}/.test(c.course_id)) continue;
    const key = canonical(c.name);
    catalog.set(key, [...(catalog.get(key) ?? []), c]);
  }
  const matched = new Set<string>();
  const vocabulary = new Set<string>();
  const domains = new Set<string>();
  let redacted = 0, count = 0, credits = 0, gpaCredits = 0, points = 0;
  let header: { name: number; credits: number; score: number; gpa: number } | undefined;
  const privateCols = new Set<number>();
  for (const line of text.normalize("NFKC").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = cells(line);
    const nameIndex = row.findIndex(v => /^(?:课程(?:名称|名)?|科目|course(?: name)?)$/i.test(v));
    if (nameIndex >= 0) {
      header = { name: nameIndex, credits: row.findIndex(v => /^(?:学分|课程学分|credits?)$/i.test(v)),
        score: row.findIndex(v => /^(?:百分制(?:成绩)?|(?:总|总评|最终|考试|课程)?成绩|分数|score|grade)$/i.test(v)),
        gpa: row.findIndex(v => /^(?:课程绩点|学分绩点|绩点|GPA)$/i.test(v)) };
      privateCols.clear();
      row.forEach((v, i) => { if (/姓名|学号|电话|手机|证件|身份证|邮箱|地址|住址|薪|工资/.test(v)) privateCols.add(i); });
      continue;
    }
    const cleaned = row.map((part, i) => {
      if (!part) return "";
      if (privateCols.has(i) || /姓名|我叫|学号|电话|手机|身份证|证件号|住址|家庭地址|邮箱|薪|工资|@|密码|salary|student.?id|\d{8}/i.test(part)) {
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
    const name = cleaned[header?.name ?? 0] ?? "";
    const candidates = catalog.get(canonical(name)) ?? [];
    // Two-column pastes often omit credits. Only a unique local course can supply them.
    const scoreOnly = !header && cleaned.length === 2 && candidates.length === 1;
    const reported = scoreOnly ? null : number(cleaned[header?.credits ?? 1]);
    const possible = candidates.filter(c => reported === null || c.credits === reported);
    const course = possible.length === 1 ? possible[0] : undefined;
    const credit = reported ?? course?.credits;
    const rawScoreCell = (cleaned[header?.score ?? (scoreOnly ? 1 : 2)] ?? "").trim();
    const score = number(rawScoreCell);
    const suppliedGpa = number(cleaned[header?.gpa ?? -1]);
    const fiveLevelPass = /^(?:优秀|良好|中等|及格|通过|合格|免修|[ABCD][+-]?)$/i.test(rawScoreCell);
    const fiveLevelFail = /^(?:不及格|不合格|未通过|F)$/i.test(rawScoreCell);
    if (!name || !credit || credit <= 0 || credit > 60 || (!header && !course && score === null && !fiveLevelPass && !fiveLevelFail)) continue;
    const gpa = score !== null && score <= 100 ? sudaGpaFromScore(score)
      : suppliedGpa !== null && suppliedGpa <= 4 ? suppliedGpa : null;
    if (gpa === null && !fiveLevelPass && !fiveLevelFail) continue;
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

export async function parseLocalAttachmentFile(file: File, plan: Catalog = []) {
  if (file.size > limit || !/\.(csv|tsv|txt|md)$/i.test(file.name)) throw new Error("请选择不超过 200KB 的 CSV、TSV、TXT 或 MD 文件");
  return parseLocalAttachment(await file.text(), plan);
}
