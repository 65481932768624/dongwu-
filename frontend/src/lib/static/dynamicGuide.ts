import type {
  CompetitionItem,
  ControlledCandidate,
  CourseItem,
  DirectionItem,
  DynamicGuideChip,
  GuideChipKind,
  LabItem,
  MajorGuideResponse,
  MajorPlan,
} from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { planVerification } from "../academicCredits";
import { isGeneralCourse, searchKey } from "../matching";
import {
  loadAdvisorChunk,
  loadBootstrap,
  loadCompetitions,
  loadDirectionsChunk,
  loadLabs,
  loadMajorPlan,
} from "./chunks";

const GRADE_LABELS = ["大一", "大二", "大三", "大四", "大五"];

const GRADE_POLICY_TABS: Record<number, string[]> = {
  1: ["all_advancement", "curriculum_credit_rules", "scholarships"],
  2: ["scholarships", "entrepreneurship", "postgrad_recommendation"],
  3: ["postgrad_recommendation", "domestic_kaoyan", "study_abroad"],
  4: ["domestic_kaoyan", "public_exams", "postgrad_recommendation"],
  5: ["domestic_kaoyan", "postgrad_recommendation", "public_exams"],
};

const STARTER_KIND_ORDER: Record<number, GuideChipKind[]> = {
  1: ["course", "direction", "lab", "policy"],
  2: ["lab", "competition", "course", "direction"],
  3: ["policy", "lab", "direction", "course"],
  4: ["course", "policy", "direction", "lab"],
  5: ["course", "policy", "direction", "lab"],
};

function clampGrade(grade?: number | null): number {
  return typeof grade === "number" && Number.isInteger(grade) && grade >= 1 && grade <= 5 ? grade : 1;
}

function normCollege(value: string): string {
  return searchKey(value).replace(/\s+|\([^)]*\)|（[^）]*）/g, "");
}

function stageCourses(plan: MajorPlan, grade: number): CourseItem[] {
  const semesters = new Set([grade * 2 - 1, grade * 2]);
  let inStage = plan.courses.filter((c) => semesters.has(c.recommended_semester));
  if (inStage.length < 2) {
    const maxSem = Math.max(1, ...plan.courses.map((c) => c.recommended_semester));
    const upperFloor = Math.max(1, Math.min(grade * 2 - 1, maxSem - 1));
    const extra = plan.courses.filter((c) => c.recommended_semester >= upperFloor && !inStage.includes(c));
    inStage = [...inStage, ...extra];
  }
  if (!inStage.length) inStage = [...plan.courses];
  return inStage.sort(
    (a, b) =>
      Number(!a.is_core) - Number(!b.is_core) ||
      Number(isGeneralCourse(a.module)) - Number(isGeneralCourse(b.module)) ||
      Math.abs(a.recommended_semester - (grade * 2 - 1)) - Math.abs(b.recommended_semester - (grade * 2 - 1)) ||
      a.recommended_semester - b.recommended_semester ||
      (a.course_id < b.course_id ? -1 : a.course_id > b.course_id ? 1 : 0),
  );
}

function starterLabel(c: ControlledCandidate, gradeLabel: string): string {
  if (c.kind === "course") return `核对${gradeLabel}核心课：${c.label.slice(0, 18)}`;
  if (c.kind === "direction") return `探索方向：${c.label.slice(0, 18)}`;
  if (c.kind === "lab") {
    const who = c.advisor_name ? `${c.advisor_name}老师` : c.label.slice(0, 14);
    return `了解${who}课题组`;
  }
  if (c.kind === "competition") return `备赛：${c.label.slice(0, 18)}`;
  return `政策核对：${c.label.slice(0, 18)}`;
}

function directionResourceIds(direction: DirectionItem, labs: LabItem[], comps: CompetitionItem[]) {
  const labKeys = [...(direction.related_lab_keywords ?? []), ...(direction.recommended_skills ?? []).slice(0, 4)]
    .map((k) => k.toLowerCase())
    .filter(Boolean);
  const compKeys = [...(direction.related_comp_keywords ?? []), ...(direction.recommended_skills ?? []).slice(0, 4)]
    .map((k) => k.toLowerCase())
    .filter(Boolean);
  const labIds = new Set<string>();
  const compIds = new Set<string>();
  if (labKeys.length) {
    for (const lab of labs) {
      const hay = (lab.lab_name + " " + lab.research_directions.join(" ")).toLowerCase();
      if (labKeys.some((k) => hay.includes(k))) labIds.add(lab.lab_id);
    }
  }
  if (compKeys.length) {
    for (const comp of comps) {
      const hay = (comp.name + " " + comp.required_skills.join(" ")).toLowerCase();
      if (compKeys.some((k) => hay.includes(k))) compIds.add(comp.comp_id);
    }
  }
  return { labIds, compIds };
}

export function buildMajorGuideFromCatalog(
  majorId: string,
  grade: number | undefined,
  catalog: Pick<AdvisorCatalog, "majors_catalog" | "directions" | "labs" | "competitions" | "advisor">,
  plan?: MajorPlan,
): MajorGuideResponse {
  const g = clampGrade(grade);
  const gradeLabel = GRADE_LABELS[g - 1] ?? "大一";
  const catalogVersion = catalog.majors_catalog.version || "6.0";
  const catalogRow = catalog.majors_catalog.majors.find((m) => m.major_id === majorId);
  const policies = catalog.advisor?.policies ?? [];

  if (!catalogRow || !plan) {
    const fallbackCandidates: ControlledCandidate[] = [];
    const tabs = GRADE_POLICY_TABS[g] ?? GRADE_POLICY_TABS[1];
    for (let idx = 0; idx < policies.length; idx++) {
      const row = policies[idx];
      if (tabs.includes(row.policy_tab)) {
        const eid = `policy_${idx}`;
        fallbackCandidates.push({
          candidate_id: `cand_policy_${eid}`,
          kind: "policy",
          scope: "official_major_track",
          scope_label: "校内正式学业与升学政策",
          label: row.title.slice(0, 96),
          subtitle: (row.summary || "").slice(0, 180),
          entity_id: eid,
          prompt_text: `请按公开政策原文帮我核对「${row.title}」的申请条件和关键时间节点。`,
          source_url: row.source_url || "",
          collected_at: row.collected_at || "",
        });
        if (fallbackCandidates.length >= 2) break;
      }
    }
    for (const d of catalog.directions.directions.slice(0, 2)) {
      fallbackCandidates.push({
        candidate_id: `cand_dir_${d.direction_id}`,
        kind: "direction",
        scope: "research_interest",
        scope_label: "研究兴趣/技能方向",
        label: d.name.slice(0, 96),
        subtitle: (d.tagline || d.domain_group).slice(0, 180),
        entity_id: d.direction_id,
        prompt_text: `想了解「${d.name}」方向的入门路线、苏大课题组和推荐竞赛。`,
        source_url: d.source_url || "",
        collected_at: d.collected_at || "",
      });
    }
    return {
      major_id: majorId || "",
      major_name: "未检索到该专业",
      college: "",
      grade: g,
      duration_years: 4,
      catalog_version: catalogVersion,
      collected_at: catalog.majors_catalog.collected_at || "",
      source_url: "",
      plan_verified: false,
      missing_plan_notice: "未检索到该专业目录记录（状态：待核对），请先在培养方案目录中选择对应专业与入学年份版本。",
      curriculum_summary: {
        total_credits_required: 0,
        course_count: 0,
        has_detailed_dag: false,
        has_prerequisites: false,
        current_semester: g * 2 - 1,
        stage_core_courses: [],
        major_core_skills: [],
        official_tracks: [],
      },
      starter_chips: fallbackCandidates.slice(0, 3).map((c, idx) => ({
        chip_id: `starter_unknown_g${g}_${idx + 1}`,
        label: c.label.slice(0, 40),
        prompt_text: c.prompt_text,
        kind: c.kind,
        reason: `${c.scope_label} · ${c.subtitle.slice(0, 50)}`,
        candidate_id: c.candidate_id,
        entity_id: c.entity_id,
        source_url: c.source_url,
        collected_at: c.collected_at,
      })),
      controlled_candidates: fallbackCandidates,
    };
  }

  const { hasPrereqs, planVerified } = planVerification(plan);
  const missingNotice = planVerified
    ? ""
    : plan.stale_warning
      ? "当前培养方案采集时间较早（状态：待核对），请前往培养方案目录核对本入学年份执行版本与教务处最新通知。"
      : plan.has_detailed_dag && hasPrereqs && plan.confidence_status === "待核实"
        ? "含先修图谱，来源待核实（状态：待核对）。请在培养方案目录核对本入学年份教务处正式版本。"
        : !plan.has_detailed_dag && !hasPrereqs
          ? "当前专业暂缺精细化培养方案与先修依赖链路（状态：待核对），参考课程与学分请前往培养方案目录核对本入学年份执行版本。"
          : !plan.has_detailed_dag
            ? "当前专业为目录参考版培养方案（状态：待核对），具体模块学分与先修要求请前往培养方案目录核对本入学年份执行版本。"
            : "当前培养方案部分信息待核实（状态：待核对），请前往培养方案目录核对教务处正式版本。";

  const courses = stageCourses(plan, g);
  const currentSemester = Math.min(Math.max(1, g * 2 - 1), Math.max(1, (plan.duration_years || 4) * 2));
  const rawTracks = catalogRow.curriculum_highlights?.length ? catalogRow.curriculum_highlights : plan.curriculum_highlights;
  const officialTracks: string[] = [];
  for (const item of rawTracks ?? []) {
    const clean = item.trim();
    if (clean && !officialTracks.includes(clean)) officialTracks.push(Array.from(clean).slice(0, 60).join(""));
  }
  if (!officialTracks.length) {
    for (const mod of plan.modules) {
      if (mod.module_name && mod.module_name.includes("专业") && !officialTracks.includes(mod.module_name)) {
        officialTracks.push(mod.module_name.slice(0, 60));
      }
    }
  }

  const candidates: ControlledCandidate[] = [];
  // 1. Official curriculum courses
  for (const c of courses.slice(0, 4)) {
    candidates.push({
      candidate_id: `cand_course_${c.course_id}`,
      kind: "course",
      scope: "official_major_track",
      scope_label: "学校正式专业方向/培养方案",
      label: c.name.slice(0, 96),
      subtitle: `第${c.recommended_semester}学期 · ${c.credits}学分 · ${c.module}`.slice(0, 180),
      entity_id: c.course_id,
      prompt_text: `我是${gradeLabel}${catalogRow.major_name}学生，请核对「${c.name}」的先修依赖与本学期培养方案学分缺口。`,
      source_url: plan.source_url,
      collected_at: plan.collected_at,
      semester: c.recommended_semester,
      credits: c.credits,
    });
  }

  // 2. Research interest / skill directions (order matches backend major_ranked_directions via advisor.interview.major_direction_order)
  const dirById = new Map(catalog.directions.directions.map((d) => [d.direction_id, d]));
  const orderedIds = catalog.advisor?.interview?.major_direction_order?.[majorId] ?? [];
  const rankedDirs = orderedIds.length
    ? orderedIds.map((id) => dirById.get(id)).filter((d): d is DirectionItem => Boolean(d))
    : catalog.directions.directions;
  const topDirLabs = new Set<string>();
  const topDirComps = new Set<string>();
  rankedDirs.slice(0, 4).forEach((d, idx) => {
    if (idx < 2) {
      const res = directionResourceIds(d, catalog.labs, catalog.competitions);
      res.labIds.forEach((id) => topDirLabs.add(id));
      res.compIds.forEach((id) => topDirComps.add(id));
    }
    candidates.push({
      candidate_id: `cand_dir_${d.direction_id}`,
      kind: "direction",
      scope: "research_interest",
      scope_label: "研究兴趣/技能方向",
      label: d.name.slice(0, 96),
      subtitle: (d.tagline || d.domain_group).slice(0, 180),
      entity_id: d.direction_id,
      prompt_text: `我是${gradeLabel}${catalogRow.major_name}学生，想探索「${d.name}」方向，我该先补哪些基础并匹配哪些苏大课题组和竞赛？`,
      source_url: d.source_url || "",
      collected_at: d.collected_at || "",
    });
  });

  // 3. Verified research labs
  const majorCollegeNorm = normCollege(catalogRow.college);
  const labPool: Array<{ key: [number, number, number, number, string]; lab: LabItem }> = [];
  for (const lab of catalog.labs) {
    const majorHit = lab.related_majors.includes(catalogRow.major_name) ? 1 : 0;
    const collegeHit = normCollege(lab.college) === majorCollegeNorm ? 1 : 0;
    const dirHit = topDirLabs.has(lab.lab_id) ? 1 : 0;
    if (majorHit || collegeHit || dirHit) {
      const verifiedRank = lab.confidence_status === "已核实" ? 0 : 1;
      labPool.push({ key: [verifiedRank, -majorHit, -collegeHit, -dirHit, lab.lab_id], lab });
    }
  }
  if (!labPool.length) {
    for (const lab of catalog.labs) {
      if (lab.open_to_cross_majors) {
        labPool.push({ key: [lab.confidence_status === "已核实" ? 0 : 1, 0, 0, 0, lab.lab_id], lab });
      }
    }
  }
  labPool.sort(
    (a, b) =>
      a.key[0] - b.key[0] ||
      a.key[1] - b.key[1] ||
      a.key[2] - b.key[2] ||
      a.key[3] - b.key[3] ||
      (a.key[4] < b.key[4] ? -1 : a.key[4] > b.key[4] ? 1 : 0),
  );
  const seenAdvisors = new Set<string>();
  const pickedLabs: LabItem[] = [];
  for (const { lab } of labPool) {
    if (seenAdvisors.has(lab.advisor_name) && labPool.length > 3) continue;
    seenAdvisors.add(lab.advisor_name);
    pickedLabs.push(lab);
    if (pickedLabs.length >= 3) break;
  }
  for (const lab of pickedLabs) {
    const dirsText = lab.research_directions.slice(0, 2).join("、");
    const loc = lab.campus || lab.college;
    candidates.push({
      candidate_id: `cand_lab_${lab.lab_id}`,
      kind: "lab",
      scope: "research_interest",
      scope_label: "校内已核验课题组",
      label: lab.lab_name.slice(0, 96),
      subtitle: `${lab.advisor_name} · ${loc} · ${dirsText}`.slice(0, 180),
      entity_id: lab.lab_id,
      prompt_text: `请介绍${lab.advisor_name}老师的「${lab.lab_name}」研究方向、本科生入门准备和联系建议。`,
      source_url: lab.source_url,
      collected_at: lab.collected_at,
      campus: lab.campus || "",
      advisor_name: lab.advisor_name,
    });
  }

  // 4. T0 / 84-whitelist competitions
  const tierOrder: Record<string, number> = { T0: 0, T1: 1, T2: 2, T3: 3 };
  const compPool: Array<{ key: [number, number, number, number, string]; comp: CompetitionItem }> = [];
  for (const comp of catalog.competitions) {
    const allMajors = [...comp.related_majors, ...(comp.suitable_majors ?? [])];
    const majorHit = allMajors.includes(catalogRow.major_name) || allMajors.includes(catalogRow.major_id) ? 1 : 0;
    const dirHit = topDirComps.has(comp.comp_id) ? 1 : 0;
    if (majorHit || dirHit) {
      compPool.push({
        key: [-majorHit, -dirHit, tierOrder[comp.tier] ?? 4, comp.in_84_whitelist ? 0 : 1, comp.comp_id],
        comp,
      });
    }
  }
  if (!compPool.length) {
    for (const comp of catalog.competitions) {
      if (comp.tier === "T0" || comp.in_84_whitelist) {
        compPool.push({
          key: [0, 0, tierOrder[comp.tier] ?? 4, comp.in_84_whitelist ? 0 : 1, comp.comp_id],
          comp,
        });
      }
    }
  }
  compPool.sort(
    (a, b) =>
      a.key[0] - b.key[0] ||
      a.key[1] - b.key[1] ||
      a.key[2] - b.key[2] ||
      a.key[3] - b.key[3] ||
      (a.key[4] < b.key[4] ? -1 : a.key[4] > b.key[4] ? 1 : 0),
  );
  for (const { comp } of compPool.slice(0, 3)) {
    const wl = comp.in_84_whitelist ? " · 84白名单" : "";
    const win = comp.registration_window || comp.hard_tech_track || "";
    candidates.push({
      candidate_id: `cand_comp_${comp.comp_id}`,
      kind: "competition",
      scope: "research_interest",
      scope_label: "学科竞赛与白名单",
      label: comp.name.slice(0, 96),
      subtitle: `${comp.tier}${wl} · ${win}`.slice(0, 180),
      entity_id: comp.comp_id,
      prompt_text: `我是${gradeLabel}${catalogRow.major_name}学生，想参加「${comp.name}」，报名时间、组队分工和备赛日程怎么安排？`,
      source_url: comp.source_url,
      collected_at: comp.collected_at,
    });
  }

  // 5. Grade-relevant formal policies
  const pickedTabs = new Set<string>();
  for (const tab of GRADE_POLICY_TABS[g] ?? GRADE_POLICY_TABS[1]) {
    for (let idx = 0; idx < policies.length; idx++) {
      const row = policies[idx];
      if (row.policy_tab === tab && !pickedTabs.has(tab)) {
        pickedTabs.add(tab);
        const eid = `policy_${idx}`;
        candidates.push({
          candidate_id: `cand_policy_${eid}`,
          kind: "policy",
          scope: "official_major_track",
          scope_label: "校内正式学业与升学政策",
          label: row.title.slice(0, 96),
          subtitle: (row.summary || "").slice(0, 180),
          entity_id: eid,
          prompt_text: `我是${gradeLabel}${catalogRow.major_name}学生，请按公开政策原文帮我核对「${row.title}」的申请条件和关键时间节点。`,
          source_url: row.source_url || "",
          collected_at: row.collected_at || "",
        });
        break;
      }
    }
    if (pickedTabs.size >= 2) break;
  }

  // Build 3-4 starter chips strictly backed by controlled_candidates
  const starterChips: DynamicGuideChip[] = [];
  const used = new Set<string>();
  for (const kind of STARTER_KIND_ORDER[g] ?? STARTER_KIND_ORDER[1]) {
    const match = candidates.find((c) => c.kind === kind && !used.has(c.candidate_id));
    if (!match) continue;
    used.add(match.candidate_id);
    starterChips.push({
      chip_id: `starter_${majorId}_g${g}_${starterChips.length + 1}`,
      label: starterLabel(match, gradeLabel),
      prompt_text: match.prompt_text,
      kind: match.kind,
      reason: `${match.scope_label} · ${match.subtitle.slice(0, 60)}`,
      candidate_id: match.candidate_id,
      entity_id: match.entity_id,
      source_url: match.source_url,
      collected_at: match.collected_at,
    });
    if (starterChips.length >= 4) break;
  }

  return {
    major_id: catalogRow.major_id,
    major_name: catalogRow.major_name,
    college: catalogRow.college,
    grade: g,
    duration_years: plan.duration_years || 4,
    catalog_version: catalogVersion,
    collected_at: plan.collected_at || catalog.majors_catalog.collected_at || "",
    source_url: plan.source_url,
    plan_verified: planVerified,
    missing_plan_notice: missingNotice,
    curriculum_summary: {
      total_credits_required: plan.total_credits_required,
      course_count: plan.courses.length,
      has_detailed_dag: plan.has_detailed_dag,
      has_prerequisites: hasPrereqs,
      confidence_status: plan.confidence_status,
      stale_warning: plan.stale_warning,
      current_semester: currentSemester,
      stage_core_courses: courses.slice(0, 5).map((c) => ({
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
        prerequisites: [...c.prerequisites],
      })),
      major_core_skills: (plan.major_core_skills?.length ? plan.major_core_skills : catalogRow.major_core_skills ?? []).slice(0, 8),
      official_tracks: officialTracks.slice(0, 4),
    },
    starter_chips: starterChips,
    controlled_candidates: candidates,
  };
}

export type CatalogSelection = Pick<ControlledCandidate, "kind" | "entity_id" | "label" | "semester">;

export async function resolveCatalogCandidate(id: string, guide: MajorGuideResponse, data: AdvisorCatalog):
  Promise<{ selected?: CatalogSelection; guide: MajorGuideResponse }> {
  const selected = guide.controlled_candidates.find(c => c.candidate_id === id);
  if (selected) return { selected, guide };
  if (id.startsWith("cand_lab_")) {
    const row = (await loadLabs()).find(r => "cand_lab_" + r.lab_id === id);
    if (row) return { guide, selected: { kind: "lab", entity_id: row.lab_id, label: row.lab_name } };
  } else if (id.startsWith("cand_comp_")) {
    const row = (await loadCompetitions()).find(r => "cand_comp_" + r.comp_id === id);
    if (row) return { guide, selected: { kind: "competition", entity_id: row.comp_id, label: row.name } };
  } else if (id.startsWith("cand_dir_")) {
    const row = data.directions.directions.find(r => "cand_dir_" + r.direction_id === id);
    if (row) return { guide, selected: { kind: "direction", entity_id: row.direction_id, label: row.name } };
  } else if (id.startsWith("cand_course_")) {
    const cid = id.slice("cand_course_".length);
    // Find the owning plan without fetching all 143 chunks. Verify again in that plan.
    const { majors, suffixes } = (await import("./courseIndex.json")).default;
    const owner = Object.entries(majors).find(([, [prefix, group]]) =>
      typeof prefix === "string" && cid.startsWith(prefix) && suffixes[Number(group)].split(" ").includes(cid.slice(prefix.length)))?.[0];
    if (owner && data.majors_catalog.majors.some(m => m.major_id === owner)) {
      const row = (await loadMajorPlan(owner)).courses.find(c => c.course_id === cid);
      if (row) return {
        guide: owner === guide.major_id ? guide : await getMajorGuide(owner, guide.grade),
        selected: { kind: "course", entity_id: row.course_id, label: row.name, semester: row.recommended_semester },
      };
    }
  }
  return { guide };
}

export async function getMajorGuide(majorId: string, grade = 1): Promise<MajorGuideResponse> {
  const [boot, advisorChunk, directionsChunk, labs, competitions] = await Promise.all([
    loadBootstrap(),
    loadAdvisorChunk(),
    loadDirectionsChunk(),
    loadLabs().catch(() => [] as LabItem[]),
    loadCompetitions().catch(() => [] as CompetitionItem[]),
  ]);
  const exists = boot.majors_catalog.majors.some((m) => m.major_id === majorId);
  const plan = exists ? await loadMajorPlan(majorId).catch(() => undefined) : undefined;
  return buildMajorGuideFromCatalog(
    majorId,
    grade,
    {
      majors_catalog: boot.majors_catalog,
      directions: directionsChunk.directions,
      labs,
      competitions,
      advisor: advisorChunk.advisor,
    },
    plan,
  );
}

export function resolveDynamicChips(
  guide: MajorGuideResponse,
  proposed?: Array<{ candidate_id?: unknown; reason?: unknown; evidence_ids?: unknown }> | null,
  validEids: Set<string> = new Set(),
  excludedTerms: string[] = [],
  maxChips = 4,
  evidenceEntities?: ReadonlyMap<string, string>,
): { chips: DynamicGuideChip[]; droppedInvalid: number } {
  const pool = new Map(guide.controlled_candidates.map((c) => [c.candidate_id, c]));
  const excludedLow = excludedTerms.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const isExcluded = (c: ControlledCandidate) => {
    const hay = `${c.label} ${c.subtitle} ${c.prompt_text}`.toLowerCase();
    return excludedLow.some((term) => hay.includes(term));
  };

  const chips: DynamicGuideChip[] = [];
  const seen = new Set<string>();
  let droppedInvalid = 0;

  for (const item of proposed ?? []) {
    if (!item || typeof item !== "object") {
      droppedInvalid++;
      continue;
    }
    const cid = typeof item.candidate_id === "string" ? item.candidate_id : "";
    const cand = pool.get(cid);
    if (!cand) {
      droppedInvalid++;
      continue;
    }
    if (seen.has(cid) || isExcluded(cand)) continue;
    seen.add(cid);
    const eids = Array.isArray(item.evidence_ids)
      ? item.evidence_ids.filter((id): id is string => typeof id === "string" && validEids.has(id) && evidenceEntities?.get(id) === cand.entity_id).slice(0, 6)
      : [];
    const reason = `${cand.scope_label} · ${cand.subtitle.slice(0, 60)}`;
    chips.push({
      chip_id: `dyn_${guide.major_id || "gen"}_${chips.length + 1}`,
      label: cand.label.slice(0, 48),
      prompt_text: cand.prompt_text || `请详细介绍「${cand.label}」`,
      kind: cand.kind,
      reason: reason.slice(0, 180),
      candidate_id: cand.candidate_id,
      entity_id: cand.entity_id,
      evidence_ids: eids,
      source_url: cand.source_url,
      collected_at: cand.collected_at,
    });
    if (chips.length >= maxChips) break;
  }

  for (const starter of guide.starter_chips) {
    if (chips.length >= maxChips) break;
    const cid = starter.candidate_id;
    if (cid && seen.has(cid)) continue;
    const cand = cid ? pool.get(cid) : undefined;
    if (cand && isExcluded(cand)) continue;
    if (cid) seen.add(cid);
    chips.push(starter);
  }

  if (chips.length < Math.min(3, guide.controlled_candidates.length)) {
    for (const cand of guide.controlled_candidates) {
      if (chips.length >= Math.min(maxChips, 3)) break;
      if (seen.has(cand.candidate_id) || isExcluded(cand)) continue;
      seen.add(cand.candidate_id);
      chips.push({
        chip_id: `dyn_${guide.major_id || "gen"}_${chips.length + 1}`,
        label: cand.label.slice(0, 48),
        prompt_text: cand.prompt_text,
        kind: cand.kind,
        reason: `${cand.scope_label} · ${cand.subtitle.slice(0, 60)}`,
        candidate_id: cand.candidate_id,
        entity_id: cand.entity_id,
        source_url: cand.source_url,
        collected_at: cand.collected_at,
      });
    }
  }

  return { chips: chips.slice(0, maxChips), droppedInvalid };
}
