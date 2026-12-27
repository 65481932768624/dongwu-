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
    return loadPolicies();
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
    const normalize = (value: string) => searchKey(value).replace(/\s+|\([^)]*\)/g, "");
    const colleges = counselor.colleges ?? experiences.college_directory_and_campuses.map((row) => row.college);
    const selected = normalize(college);
    const major_distribution = selected
      ? counselor.major_distribution.filter((row) => normalize(row.college ?? "") === selected)
      : counselor.major_distribution;
    const total_simulated_students = major_distribution.reduce((sum, row) => sum + row.count, 0);
    return {
      ...counselor,
      colleges,
      selected_college: colleges.find((name) => normalize(name) === selected) ?? "",
      stale_review_items: counselor.stale_review_items ?? [],
      major_distribution,
      total_simulated_students,
      top_student_concerns: total_simulated_students ? counselor.top_student_concerns : [],
      workload_alert_stats: total_simulated_students ? counselor.workload_alert_stats : { healthy_pct: 0, watch_pct: 0, overload_pct: 0 },
    };
  },
};
