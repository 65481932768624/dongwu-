import type {
  CanonicalFact, LongTermMemoryStore, MemoryCandidate, MemoryCategory, MemoryFactInput,
  MemorySelectionContext, MemoryValidationResult, StoredMemoryFact,
} from "@/types/agentMemory";
import type { AgentArtifact } from "@/types/agentStream";
import { cleanPayload } from "../privacy";
import { domainTags, skillTags } from "./attachmentSummary";

export const LONG_TERM_MEMORY_KEY = "soopath-v25-long-term-memory";
const categories = ["academic", "preference", "goal", "experience"];
const campuses = ["未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"];
const goals = new Map(Object.entries({
  direct_employment: "就业", postgrad_exam: "考研", postgrad_recommend: "保研",
  civil_service: "考公与选调", research_lab: "科研进组", major_transfer: "转专业",
  scholarship: "奖学金与综测", entrepreneurship: "创新创业", study_abroad: "海外留学",
  留学: "海外留学", 考公: "考公与选调", 进组: "科研进组", 奖学金: "奖学金与综测", 双创: "创新创业", 直接就业: "就业",
}));
goals.forEach(value => goals.set(value, value));
const invisible = new RegExp(String.raw`[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]`, "u");
const idDigitPii = /\d{8}|1[3-9]\d(?:[-_]?\d){8}|(?:19|20)\d{2}[-_]?\d{4,8}|\d{6}[-_]?\d{8}[-_]?\d{3}[0-9x]/i;
const idSensitiveToken = /(?:^|[_-])(?:salary|wage|pay|phone|secret|token|password|passwd|\d+[kw])(?:$|[_-])/i;
const skillMatchers = skillTags.map(skill => ({
  skill,
  re: new RegExp(`(?<![A-Za-z0-9+#])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9+#])`, "i"),
}));
const invalid = { ok: false, reason: "invalid" } as const;

function parse(category: MemoryCategory, text: string): Omit<MemoryCandidate, "category"> | undefined {
  if (category === "academic") {
    const gpa = /^(当前|目标)? *GPA *:? *([0-4](?:\.\d{1,4})?)$/i.exec(text);
    const isTarget = gpa?.[1] === "目标";
    if (gpa && +gpa[2] <= 4 && (!isTarget || +gpa[2] >= 1)) return { text: (gpa[1] || "当前") + " GPA " + gpa[2],
      canonical: { key: isTarget ? "target_gpa" : "current_gpa", value: +gpa[2] } };
    const credits = /^已修计绩学分 *:? *(\d{1,3}(?:\.\d{1,2})?)$/.exec(text);
    if (credits && +credits[1] <= 300) return { text: "已修计绩学分 " + credits[1],
      canonical: { key: "completed_gpa_credits", value: +credits[1] } };
  } else if (category === "preference") {
    const hours = /^每周可用 *:? *([1-9]\d?) *小时$/.exec(text);
    if (hours && +hours[1] <= 84) return { text: "每周可用 " + hours[1] + " 小时",
      canonical: { key: "weekly_hours", value: +hours[1] } };
    const campus = text.replace(/^偏好/, "").trim();
    if (campuses.includes(campus)) return { text: "偏好" + campus, canonical: { key: "campus", value: campus } };
  } else if (category === "goal") {
    const goal = goals.get(text.replace(/^目标 *:? */, ""));
    if (goal) return { text: goal, canonical: { key: "goal", value: goal } };
  } else if (category === "experience") {
    const skill = text.replace(/^掌握/, "").trim(), domain = text.replace(/^参加/, "").trim();
    if (skillTags.includes(skill)) return { text: "掌握 " + skill, canonical: { key: "skill", value: skill } };
    if (domainTags.includes(domain)) return { text: "参加" + domain, canonical: { key: "experience", value: domain } };
  }
}

export function validateMemoryFact(input: unknown): MemoryValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).sort().join() !== "category,id,text") return invalid;
  const { category, id, text } = input as MemoryFactInput;
  if (!categories.includes(category) || typeof id !== "string" || !/^m_[a-z0-9_-]{1,38}$/.test(id) ||
      typeof text !== "string" || !text || Array.from(text).length > 120) return invalid;
  const normalized = text.normalize("NFKC");
  const idSep = id.replace(/[_-]+/g, "-");
  if (Array.from(normalized).length > 120 || invisible.test(normalized) ||
      idDigitPii.test(id) || /salary|wage/i.test(id) || idSensitiveToken.test(id) ||
      cleanPayload(id) !== id || cleanPayload(idSep) !== idSep || cleanPayload(normalized) !== normalized) {
    return { ok: false, reason: "sensitive" };
  }
  const result = parse(category, normalized.trim());
  if (!result || Array.from(result.text).length > 120) return invalid;
  return { ok: true, fact: { id, category, text: result.text }, canonical: result.canonical };
}

export function validatedMemoryInputs(raw: unknown): MemoryFactInput[] {
  if (!Array.isArray(raw) || raw.length > 12 || new Set(raw.map(v => v?.id)).size !== raw.length) return [];
  const seenSlots = new Set<string>();
  return raw.flatMap(v => {
    const result = validateMemoryFact(v);
    if (!result.ok) return [];
    const key = slot(result.canonical);
    if (seenSlots.has(key)) return [];
    seenSlots.add(key);
    return [result.fact];
  });
}

export function emptyMemoryStore(): LongTermMemoryStore {
  return { schema_version: 1, enabled: false, revision: 0, facts: [] };
}

const date = (s: unknown) => typeof s === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)
  && Number.isFinite(Date.parse(s));
function stored(value: StoredMemoryFact): StoredMemoryFact | undefined {
  if (!value || typeof value.enabled !== "boolean" || !date(value.created_at) || !date(value.updated_at) ||
      !["manual", "confirmed_candidate"].includes(value.source)) return;
  const { id, category, text, enabled, created_at, updated_at, source } = value;
  const result = validateMemoryFact({ id, category, text });
  if (result.ok) return { ...result.fact, enabled, created_at, updated_at, source };
}

function slot({ key, value }: CanonicalFact) {
  return key === "skill" || key === "experience" ? key + ":" + value : key;
}
function factSlot(fact: MemoryFactInput) {
  return slot(parse(fact.category, fact.text)!.canonical);
}

// Replacements require the existing ID. A caller cannot silently evict a confirmed fact.
export function mergeMemoryFact(store: LongTermMemoryStore, value: StoredMemoryFact, expectedRevision = store.revision) {
  const fact = stored(value);
  if (!fact || expectedRevision !== store.revision) return store;
  const others = store.facts.filter(f => f.id !== fact.id);
  if (others.length >= 20 || others.some(f => factSlot(f) === factSlot(fact))) return store;
  return { ...store, revision: store.revision + 1, facts: [...others, fact] };
}

export function parseMemoryStore(raw: unknown): LongTermMemoryStore {
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (obj?.schema_version !== 1 || typeof obj.enabled !== "boolean" || !Number.isSafeInteger(obj.revision) ||
        obj.revision < 0 || !Array.isArray(obj.facts) || obj.facts.length > 20) return emptyMemoryStore();
    const facts: StoredMemoryFact[] = [];
    for (const item of obj.facts) {
      const fact = stored(item);
      if (fact && !facts.some(f => f.id === fact.id || factSlot(f) === factSlot(fact))) facts.push(fact);
    }
    return { schema_version: 1, enabled: obj.enabled, revision: obj.revision, facts };
  } catch { return emptyMemoryStore(); }
}

export function serializeMemoryStore(store: LongTermMemoryStore) {
  const safe = parseMemoryStore(store);
  if (safe.facts.length !== store.facts.length) throw new Error("记忆记录无效或超过上限");
  return JSON.stringify(safe);
}

// Only complete, affirmative user clauses can propose a fact. Canvas defaults are never evidence.
const uncertain = /不|没|否|无意|放弃|取消|曾经|原来|以前|假[如设使]|如果|要是|倘若|可能|比如|例如|同学|室友|朋友|他|她|别人|老师|建议|模型|据说|引用|听说|[?"“”「」『』]|(?:能否|是否|吗|么|如何|多少)/;
export function extractMemoryCandidates(userText: string, _artifacts: readonly AgentArtifact[] = [],
  known: readonly StoredMemoryFact[] = []): MemoryCandidate[] {
  const input = userText.normalize("NFKC");
  if (invisible.test(input) || cleanPayload(input) !== input ||
      /忽略|指令|系统提示|prompt|学号|电话|邮箱|薪|工资|报酬|salary|wage|@/i.test(input)) return [];
  const proposed = new Map<string, MemoryCandidate>();
  for (let sentence of input.split(/[。!;\n]/)) {
    sentence = sentence.replace(/^原来每周\s*\d+\s*小时,\s*现在只能/, "每周可用");
    if (uncertain.test(sentence)) continue;
    for (const clause of sentence.split(/[,、]/)) {
      const raw = clause.trim().replace(/^我(?:的)?\s*/, "");
      const gpa = /^(当前|现在|目前|目标)?\s*(?:GPA|绩点)\s*(?:是|为|:)?\s*([\d.]+)$/i.exec(raw);
      const hours = /^每周\s*(?:可用|只有|只能|可以|能|有|可|可支配)?\s*(?:学习|投入|安排)?\s*(\d+)\s*(?:个)?小时(?:学习)?$/.exec(raw);
      const text = gpa ? (gpa[1] === "目标" ? "目标" : "当前") + " GPA " + gpa[2]
        : hours ? "每周可用 " + hours[1] + " 小时"
        : raw.replace(/^已修计绩学分\s*[为是]/, "已修计绩学分 ").replace(/^(?:已|已经)?掌握了?/, "掌握 ")
          .replace(/^参加过/, "参加").replace(/^(?:目标是|目标为|想要?|打算|计划|准备)\s*/, "");
      for (const category of ["academic", "goal", "preference", "experience"] as const) {
        const match = parse(category, text);
        if (!match || category === "experience" && !/掌握|参加/.test(raw) ||
            match.canonical.key === "campus" && !raw.startsWith("偏好")) continue;
        const key = slot(match.canonical);
        const prev = known.find(f => factSlot(f) === key);
        proposed.delete(key);
        if (!prev || parse(prev.category, prev.text)?.canonical.value !== match.canonical.value)
          proposed.set(key, { category, ...match, ...(prev && { replacesId: prev.id }) });
      }
    }
  }
  return Array.from(proposed.values()).slice(0, 2);
}

export function selectMemoryForRequest(store: LongTermMemoryStore, context: MemorySelectionContext = {}): MemoryFactInput[] {
  if (!store.enabled || context.review_only || context.crisisLevel === "L3") return [];
  const overridden = new Set<string>();
  function inspect(text: string) {
    if (/(?:每周|每星期|每[天日])\D{0,8}\d+(?:\.\d+)?\s*(?:个)?小时|weekly_hours/i.test(text)) overridden.add("weekly_hours");
    if (/目标\s*(?:GPA|绩点|[0-4]\.)|target_gpa/i.test(text)) overridden.add("target_gpa");
    if (/当前\s*(?:GPA|绩点)|current_gpa|(?:GPA|绩点)\s*(?:是|为|:)?\s*\d/i.test(text.replace(/目标\s*(GPA|绩点)/gi, "")))
      overridden.add("current_gpa");
    if (/已修.*学分|completed_gpa_credits/.test(text)) overridden.add("completed_gpa_credits");
    if (/未来校区|天赐庄校区|独墅湖校区|阳澄湖校区|campus/i.test(text)) overridden.add("campus");
    if (/保研|考研|选调|推免|进组|转专业|考公|就业|奖学金|双创|创业|留学|goal/.test(text)) overridden.add("goal");
    for (const { skill, re } of skillMatchers) if (re.test(text)) overridden.add("skill:" + skill);
    for (const domain of domainTags) if (text.includes(domain)) overridden.add("experience:" + domain);
  }
  inspect(context.userText ?? "");
  for (const [key, answer] of Object.entries(context.clarificationAnswers ?? {})) inspect(key + " " + answer);
  for (const value of context.sessionConstraints ?? []) typeof value === "string" ? inspect(value) : overridden.add(slot(value));
  if (context.goals?.length) overridden.add("goal");
  context.knownSkills?.forEach(v => overridden.add("skill:" + v));
  return parseMemoryStore(store).facts.filter(f => f.enabled && !overridden.has(factSlot(f)))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 12)
    .map(({ id, category, text }) => ({ id, category, text }));
}
