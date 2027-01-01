import type {
  AllMajorsCatalogResponse,
  CareerPlaybooksResponse,
  CompanyFilters,
  CompetitionFilters,
  DirectionsCatalogResponse,
  GraduateProgramFilters,
  GraduateProgramsResponse,
  LabFilters,
  MajorCatalogFilters,
  MajorPlan,
  MajorSummary,
  OutletFilters,
} from "@/types/api";
import {
  catalogMajorRank,
  contains,
  freshGradSearchFields,
  majorFit,
  matchLabs,
  matchOutletResources,
  matchesMajor,
  outletMatchesFilters,
  outletSkills,
  searchKey,
  skillMatches,
} from "../matching";
import { sanitizeLabFilters } from "../privacy";
import { directionDetail, filterDirections } from "./advisorDirections";
import {
  loadAdvisorChunk,
  loadBootstrap,
  loadCompanies,
  loadCompetitions,
  loadCounselor,
  loadDirectionsChunk,
  loadExperiences,
  loadGraduatePrograms,
  loadLabs,
  loadMajorPlan,
  loadOutlets,
  loadPlaybooks,
  loadPolicies,
  loadWhitelist,
} from "./chunks";

function sameFilter(filter: string | undefined, value: string) {
  return !filter || searchKey(filter) === searchKey(value);
}

function rankByMajor<T>(
  majorsCatalog: AllMajorsCatalogResponse,
  majors: MajorSummary[],
  rows: T[],
  majorId: string,
  strict: boolean,
  majorsOf: (row: T) => string[],
) {
  const rank = catalogMajorRank(
    majorId,
    majorsCatalog.majors,
    majors.find((row) => row.major_id === majorId)?.major_name,
  );
  return rows
    .map((row) => ({ row, score: rank(majorsOf(row)) }))
    .filter(({ score }) => !strict || !majorId || score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ row }) => row);
}

export const staticCatalogApi = {
  async health() {
    return (await loadBootstrap()).health;
  },

  async getNluTaxonomy() {
    return (await loadAdvisorChunk()).intent_taxonomy;
  },

  async listMajors() {
    return (await loadBootstrap()).majors;
  },

  async getMajorsCatalog(params: MajorCatalogFilters = {}) {
    const catalog = (await loadBootstrap()).majors_catalog;
    const q = searchKey(params.q ?? "");
    const majors = catalog.majors.filter(
      (row) =>
        (!params.college || searchKey(params.college) === searchKey(row.college)) &&
        (!params.discipline_category || searchKey(params.discipline_category) === searchKey(row.discipline_category)) &&
        (params.has_detailed_dag === undefined || params.has_detailed_dag === row.has_detailed_dag) &&
        [row.major_id, row.major_name, row.major_code, row.college, row.discipline_category].some((field) => searchKey(field).includes(q)),
    );
    return { ...catalog, majors, total: majors.length };
  },

  async getMajorPlan(majorId: string) {
    return loadMajorPlan(majorId);
  },

  async listLabs(params: LabFilters = {}) {
    const clean = sanitizeLabFilters(params);
    const [boot, labs, advisorChunk] = await Promise.all([loadBootstrap(), loadLabs(), loadAdvisorChunk()]);
    const major_plans: Record<string, MajorPlan> = {};
    if (clean.major_id && boot.majors_catalog.majors.some((row) => row.major_id === clean.major_id)) {
      const plan = await loadMajorPlan(clean.major_id).catch(() => undefined);
      if (plan) major_plans[clean.major_id] = plan;
    }
    return matchLabs(
      {
        labs,
        advisor: advisorChunk.advisor,
        majors_catalog: boot.majors_catalog,
        major_plans,
        directions: { total: 0, domain_groups: [], directions: [], version: "9.0" } as unknown as DirectionsCatalogResponse,
        direction_matches: {},
        competitions: [],
        outlets: [],
      },
      clean,
    );
  },

  async listOutlets(params: OutletFilters = {}) {
    const [boot, outlets] = await Promise.all([loadBootstrap(), loadOutlets()]);
    const id =
      (params.strict_major
        ? params.major_id || params.prioritize_major_id
        : params.strict_major === undefined
          ? params.major_id
          : "") ?? "";
    const priorityId = params.prioritize_major_id || (params.strict_major === false ? params.major_id : "") || "";
    const priorityName = boot.majors.find((row) => row.major_id === priorityId)?.major_name ?? priorityId;
    const major = boot.majors_catalog.majors.find((row) => [row.major_id, row.major_name].some((field) => searchKey(field) === searchKey(id)));
    const q = searchKey(params.q ?? "");
    const has = (query: string | undefined, fields: string[]) => !query?.trim() || fields.some((field) => searchKey(field).includes(searchKey(query)));
    return outlets
      .filter(
        (row) =>
          matchesMajor(row.related_majors, major?.major_id ?? id, major?.major_name) &&
          has(params.category, [row.category]) &&
          has(params.industry_sector, [row.industry_sector]) &&
          (!params.skill?.trim() || skillMatches(params.skill, outletSkills(row))) &&
          outletMatchesFilters(row, params) &&
          (!params.ai_risk || row.ai_impact_warning?.risk_level === params.ai_risk) &&
          has(q, [
            row.title,
            row.outlet_id,
            row.role_summary,
            row.category,
            row.industry_sector,
            row.degree_note ?? "",
            row.suzhou_cluster_note ?? "",
            ...(row.daily_workflow ?? []),
            ...(row.career_ladder ?? []),
            ...outletSkills(row),
            ...row.related_majors,
            ...row.jd_core_requirements,
            ...row.recommended_projects,
            ...row.typical_employers,
            ...freshGradSearchFields(row),
          ]),
      )
      .sort(
        (a, b) =>
          (priorityId ? majorFit(b.related_majors, priorityId, priorityName) - majorFit(a.related_majors, priorityId, priorityName) : 0) ||
          Number(searchKey(b.title).includes(q)) - Number(searchKey(a.title).includes(q)),
      );
  },

  async listGraduatePrograms(params: GraduateProgramFilters = {}): Promise<GraduateProgramsResponse> {
    const [boot, catalog] = await Promise.all([loadBootstrap(), loadGraduatePrograms()]);
    const rows = catalog.programs.filter(
      (row) =>
        sameFilter(params.college, row.college) &&
        sameFilter(params.degree_type, row.degree_type) &&
        sameFilter(params.discipline_category, row.discipline_category) &&
        sameFilter(params.math_level, row.math_level) &&
        (sameFilter(params.study_mode, row.study_mode) || row.study_mode.split("与").some((mode) => sameFilter(params.study_mode, mode))) &&
        (params.uses_408 === undefined || params.uses_408 === row.uses_national_408) &&
        contains(params.q, row.program_name, row.program_code, row.program_id, row.college, ...row.preliminary_subjects, ...row.research_directions, ...row.related_undergrad_majors),
    );
    const programs = rankByMajor(boot.majors_catalog, boot.majors, rows, params.major_id ?? "", Boolean(params.strict_major), (row) => row.related_undergrad_majors);
    return { ...catalog, programs, total: programs.length };
  },

  async listCompanies(params: CompanyFilters = {}) {
    const [boot, companies, career_playbooks] = await Promise.all([loadBootstrap(), loadCompanies(), loadPlaybooks()]);
    const majorId = params.major_id ?? "";
    const playbookId = majorId ? career_playbooks.major_to_playbook_map[majorId] ?? "" : "";
    const rank = catalogMajorRank(majorId, boot.majors_catalog.majors, boot.majors.find((row) => row.major_id === majorId)?.major_name);
    const rows = companies.filter(
      (row) =>
        sameFilter(params.city, row.city) &&
        sameFilter(params.industry_sector, row.industry_sector) &&
        sameFilter(params.company_type, row.company_type) &&
        (!params.discipline_cluster || row.discipline_clusters.some((cluster) => sameFilter(params.discipline_cluster, cluster))) &&
        contains(
          params.q,
          row.company_name,
          row.short_name,
          row.company_id,
          row.city,
          row.district_or_park,
          row.industry_sector,
          row.company_type,
          row.company_profile,
          ...row.suited_majors,
          ...row.typical_intern_roles,
          ...row.public_highlights,
        ),
    );
    return rows
      .map((row) => {
        const direct = rank(row.suited_majors);
        const score = direct || (playbookId && row.discipline_clusters.some((cluster) => sameFilter(playbookId, cluster)) ? 1 : 0);
        return { row, score };
      })
      .filter(({ score }) => !params.strict_major || !majorId || score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ row }) => row);
  },

  async getCareerPlaybooks(majorId = ""): Promise<CareerPlaybooksResponse> {
    const catalog = await loadPlaybooks();
    const matched_playbook = catalog.playbooks.find((row) => row.playbook_id === catalog.major_to_playbook_map[majorId]) ?? null;
    return { ...catalog, matched_playbook };
  },

  async getOutletResources(outletId: string) {
    const [boot, outlets, labs, competitions, directionsChunk, yrd_companies, career_playbooks] = await Promise.all([
      loadBootstrap(),
      loadOutlets(),
      loadLabs(),
      loadCompetitions(),
      loadDirectionsChunk(),
      loadCompanies(),
      loadPlaybooks(),
    ]);
    const outlet = outlets.find((row) => row.outlet_id === outletId);
    if (!outlet) throw new Error("未找到该岗位");
    return matchOutletResources(outlet, {
      labs,
      competitions,
      directions: directionsChunk.directions,
      direction_matches: directionsChunk.direction_matches,
      outlets,
      majors_catalog: boot.majors_catalog,
      major_plans: {},
      advisor: (await loadAdvisorChunk()).advisor,
      yrd_companies,
      career_playbooks,
    });
  },

  async listCompetitions(params?: CompetitionFilters) {
    const [boot, competitions, advisorChunk] = await Promise.all([
      loadBootstrap(),
      loadCompetitions(),
      params?.q?.trim() ? loadAdvisorChunk() : Promise.resolve(undefined),
    ]);
    const majorId = params?.major_id ?? "";
    const majorName = boot.majors.find((row) => row.major_id === majorId)?.major_name;
    const q = searchKey(params?.q ?? "");
    return competitions.filter(
      (item) =>
        (!params?.tier || searchKey(item.tier) === searchKey(params.tier)) &&
        (!searchKey(params?.hard_tech_track ?? "") || searchKey(item.hard_tech_track ?? "") === searchKey(params?.hard_tech_track ?? "")) &&
        matchesMajor([...item.related_majors, ...(item.suitable_majors ?? [])], majorId, majorName) &&
        contains(
          q,
          item.name,
          item.organizer,
          ...item.required_skills,
          ...(item.suitable_majors ?? []),
          item.tier_label,
          item.suda_prep_tips,
          item.hard_tech_track ?? "",
          item.tier_reason ?? "",
          item.registration_window ?? "",
          item.school_selection_window ?? "",
          item.preliminary_window ?? "",
          item.final_window ?? "",
          item.frequency ?? "",
          ...(item.aliases ?? []),
          ...(advisorChunk?.advisor.competition_aliases?.[item.comp_id] ?? []),
        ),
    );
  },

  async getWhitelist84() {
    return loadWhitelist();
  },

  async getPolicies() {
    const policies = await loadPolicies();
    const metadata = { ...policies.metadata };
    const extended_metadata = { ...policies.extended_metadata };
    for (const key of ["transfer_minor_honors", "academic_rules_and_portals", "certs_and_academic_integrity",
      "baoyan_rules_and_campus_support"] as const) {
      if (metadata[key]) extended_metadata[key] = metadata[key];
      delete metadata[key];
    }
    return { ...policies, metadata, extended_metadata };
  },

  async listDirections(params?: { domain_group?: string; q?: string }) {
    const [boot, dirChunk, advisorChunk] = await Promise.all([loadBootstrap(), loadDirectionsChunk(), loadAdvisorChunk()]);
    return filterDirections(
      {
        advisor: advisorChunk.advisor,
        directions: dirChunk.directions,
        direction_matches: dirChunk.direction_matches,
        labs: [],
        competitions: [],
        outlets: [],
        major_plans: {},
        majors_catalog: boot.majors_catalog,
      },
      params?.domain_group,
      params?.q,
    );
  },

  async getDirectionDetail(id: string) {
    const [boot, dirChunk, advisorChunk, labs, competitions, outlets] = await Promise.all([
      loadBootstrap(),
      loadDirectionsChunk(),
      loadAdvisorChunk(),
      loadLabs(),
      loadCompetitions(),
      loadOutlets(),
    ]);
    return directionDetail(
      {
        advisor: advisorChunk.advisor,
        directions: dirChunk.directions,
        direction_matches: dirChunk.direction_matches,
        labs,
        competitions,
        outlets,
        major_plans: {},
        majors_catalog: boot.majors_catalog,
      },
      id,
    );
  },

  async getExperiences() {
    return loadExperiences();
  },

  async getCounselorOverview(college = "") {
    const [counselor, experiences] = await Promise.all([loadCounselor(), loadExperiences()]);
    const normalize = (value: string) => searchKey(value).replace(/\s+|\([^)]*\)|（[^）]*）/g, "");
    const colleges = counselor.colleges ?? experiences.college_directory_and_campuses.map((row) => row.college);
    const selected = normalize(college);
    const selectedCollege = colleges.find((name) => normalize(name) === selected) ?? "";
    const major_distribution = selected
      ? counselor.major_distribution.filter((row) => normalize(row.college ?? "") === selected)
      : counselor.major_distribution;
    const total_simulated_students = major_distribution.reduce((sum, row) => sum + row.count, 0);
    // Each college was filtered and ranked by the backend before taking its top 12.
    const { prerequisite_bottlenecks_by_college: byCollege, ...overview } = counselor;
    const prerequisite_bottlenecks = (selected
      ? byCollege?.[selected] ?? []
      : overview.prerequisite_bottlenecks ?? []).slice(0, 12);
    let campus_research_gaps = counselor.campus_research_gaps ?? [];
    if (selected) {
      const labs = await loadLabs().catch(() => []);
      const { skillMatches: wordMatch } = await import("../core/conceptSynonyms");
      const campuses = ["未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"];
      const tracks: Array<[string, string[], string[]]> = [
        ["3DGS", ["3dgs", "3d高斯泼溅", "高斯泼溅", "gaussian splatting"], ["三维重建", "实时渲染", "计算机视觉", "图形学"]],
        ["NeRF", ["nerf", "神经辐射场"], ["3dgs", "3d高斯泼溅", "三维重建", "实时渲染", "计算机视觉"]],
        ["VLA", ["vla", "视觉语言动作"], ["具身智能", "机器人", "多模态"]],
        ["具身智能", ["具身智能", "embodied"], ["机器人", "多模态", "机器视觉", "自动化"]],
        ["单细胞", ["单细胞", "单细胞测序", "single-cell"], ["生物信息", "转录组", "多组学", "细胞"]],
        ["量化", ["量化", "量化金融", "量化交易"], ["金融工程", "金融科技", "随机过程", "风险管理"]],
        ["计算法学", ["计算法学", "数字法学", "人工智能法"], ["法学", "知识产权", "数据合规", "法律"]],
      ];
      const textOf = (lab: (typeof labs)[number]) =>
        [
          lab.lab_name, lab.college, lab.campus || "", lab.advisor_name,
          ...lab.research_directions,
          ...(lab.required_skills?.core_tech ?? []),
          ...(lab.required_skills?.programming_and_tools ?? []),
          ...(lab.required_skills?.nice_to_have ?? []),
          ...(lab.achievements ?? []).slice(0, 2).map((a) => a.slice(0, 80)),
        ].join(" ").toLowerCase();
      const allTexts = new Map(labs.map((l) => [l.lab_id, textOf(l)]));
      const scoped = labs.filter((l) => normalize(l.college) === selected);
      const latestDate = labs.reduce((max, l) => (l.collected_at && l.collected_at > max ? l.collected_at : max), "2026-12-26");
      const computed = [];
      for (const [direction, exactTerms, adjTerms] of tracks) {
        const univDirect = labs.filter((l) => exactTerms.some((t) => wordMatch(t, allTexts.get(l.lab_id) || ""))).length;
        for (const campus of campuses) {
          const here = scoped.filter((l) => l.campus === campus || (l.secondary_campuses ?? []).includes(campus));
          if (!here.length) continue;
          const directIds = new Set(here.filter((l) => exactTerms.some((t) => wordMatch(t, allTexts.get(l.lab_id) || ""))).map((l) => l.lab_id));
          const adjIds = new Set(
            here.filter((l) => !directIds.has(l.lab_id) && adjTerms.some((t) => wordMatch(t, allTexts.get(l.lab_id) || ""))).map((l) => l.lab_id),
          );
          const hasGap = directIds.size === 0;
          computed.push({
            campus,
            direction,
            direct_hit_count: directIds.size,
            adjacent_hit_count: adjIds.size,
            university_direct_hit_count: univDirect,
            has_direct_gap: hasGap,
            gap_status: !hasGap
              ? "校内已有直接命中"
              : adjIds.size
                ? "缺本区直接命中（有邻近过渡组）"
                : "缺本区直接命中（建议跨校区/跨院协同）",
            collected_at: latestDate,
            is_simulated: true,
            college_scope: selectedCollege || "全校公开目录",
          });
        }
      }
      computed.sort(
        (a, b) =>
          Number(!a.has_direct_gap) - Number(!b.has_direct_gap) ||
          a.direct_hit_count - b.direct_hit_count ||
          b.adjacent_hit_count - a.adjacent_hit_count ||
          (a.campus < b.campus ? -1 : a.campus > b.campus ? 1 : 0) ||
          (a.direction < b.direction ? -1 : a.direction > b.direction ? 1 : 0),
      );
      campus_research_gaps = computed;
    }
    return {
      ...overview,
      colleges,
      selected_college: selectedCollege,
      stale_review_items: counselor.stale_review_items ?? [],
      prerequisite_bottlenecks,
      campus_research_gaps,
      governance_spec: counselor.governance_spec ?? {
        data_mode: "public_simulated_aggregate",
        is_simulated: true,
        public_pages_notice: "当前公开/Pages 演示版仅展示脱敏模拟聚合数据与校内公开目录统计，不含任何真实学生个人身份信息、聊天原文或成绩明细。",
        real_deployment_requirements: {
          authentication: "对接苏州大学「数智学工」前须启用服务端统一身份认证（CAS / OIDC）与短期签名会话。",
          role_and_college_isolation: "服务端按辅导员角色及所属学院/年级执行 RBAC 行级权限隔离。",
          k_anonymity_threshold: 5,
          small_sample_suppression: "任意统计分组样本量 k < 5 时自动抑制。",
          prohibited_uploads: ["学生对话原文", "单科成绩明细与挂科名单", "学号/姓名/手机号/私人邮箱"],
          consent_and_opt_in: "真实学情汇总仅在学生知情同意后按脱敏指标聚合入库。",
          export_audit: "所有看板查询与报表导出须写入不可篡改服务端审计日志。",
        },
      },
      major_distribution,
      total_simulated_students,
      top_student_concerns: total_simulated_students ? counselor.top_student_concerns : [],
      workload_alert_stats: total_simulated_students ? counselor.workload_alert_stats : { healthy_pct: 0, watch_pct: 0, overload_pct: 0 },
    };
  },
};
