import opening from "../interviewOpening.json";
import type {
  AdvisorIntake,
  AdvisorInterviewRequest,
  AdvisorInterviewResponse,
  AllMajorsCatalogResponse,
  PolicyTab,
} from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { exclusionPenalty, includesTerm, matchLabs, matchesMajor, searchKey, unique } from "../matching";
import { safeStudentText } from "../privacy";
import { statedGrade, statedMajor, supplementFeatures, understandQuery } from "../staticIntent";
import { catalogReply, diagnosisDetail, enrich } from "../staticReport";
import {
  competitionCitations,
  competitionSchedule,
  directionMatches,
  diverseLabs,
  FRESH_GRAD_CUE,
  freshGradCitations,
  freshGradPrompt,
  freshGradQuery,
  majorTailoredScenarios,
  orderedDirectionsForMajor,
  outletGuidance,
  prioritizeByKeys,
  rankOutlets,
  skillGap,
  viableDirections,
} from "./advisorDirections";
import {
  advisorAliases,
  cleanTree,
  extraDefaults,
  grades,
  groundedActions,
  sanitizeAdvisorOutput,
} from "./advisorPolicy";

type InterviewMajor = Pick<
  AllMajorsCatalogResponse["majors"][number],
  "major_id" | "major_name" | "college" | "duration_years"
>;

function interviewInput<T extends InterviewMajor>(majors: T[], payload: AdvisorInterviewRequest) {
  const original: AdvisorIntake = {
    step_notes: {},
    step: 1,
    primary_goals: [],
    interest_areas: [],
    skill_level: "",
    extra_notes: "",
    ...payload.intake,
  };
  const majorNames = new Set(majors.map((row) => row.major_name));
  const clean = (value: string, preserveAid = false) =>
    safeStudentText(value, majorNames, preserveAid, preserveAid, advisorAliases);
  const answer = clean(payload.user_input ?? "").slice(0, 1200).trim();
  const query = searchKey(answer);
  const selected = original.major_id
    ? majors.find((row) => searchKey(row.major_id) === searchKey(clean(original.major_id!)))
    : undefined;
  const major =
    selected ??
    majors
      .filter(
        (row) =>
          (!original.college || clean(original.college) === row.college) &&
          (Boolean(original.major_name && searchKey(row.major_name) === searchKey(clean(original.major_name))) ||
            (original.step === 1 && [row.major_name, row.major_id].some((name) => includesTerm(searchKey(name), query)))),
      )
      .sort((a, b) => b.major_name.length - a.major_name.length)[0];
  const gradeText = original.step === 1 ? query.match(/(?:大|本科)(?:学)?([一二三四五1-5])|([1-5])年级/) : null;
  const enteredGrade = gradeText ? ("一二三四五12345".indexOf(gradeText[1] || gradeText[2]) % 5) + 1 : original.grade;
  const eligibleGrades = major && major.duration_years >= 5 ? 5 : 4;
  const grade = major && enteredGrade && enteredGrade > eligibleGrades ? null : enteredGrade;
  const textLists = ["known_skills", "prior_achievements", "work_styles", "excluded_preferences", "special_concerns"] as const;
  const cleanLists = Object.fromEntries(
    textLists.map((field) => [field, unique((original[field] ?? []).map((value) => clean(value).slice(0, 100))).slice(0, 24)]),
  ) as Record<(typeof textLists)[number], string[]>;
  const pace = clean(original.academic_pace ?? "").slice(0, 150);
  const hours = clean(original.weekly_hours ?? "").slice(0, 150);
  const freeText = [
    ...Object.values(original.step_notes ?? {}),
    payload.user_input ?? "",
    original.extra_notes,
    original.skill_level,
    original.major_id ?? "",
    original.major_name ?? "",
    original.college ?? "",
    ...original.primary_goals,
    ...original.interest_areas,
    ...textLists.flatMap((field) => original[field] ?? []),
    original.academic_pace ?? "",
    original.weekly_hours ?? "",
  ];
  return {
    original,
    clean,
    answer,
    query,
    major,
    eligibleGrades,
    grade,
    textLists,
    cleanLists,
    pace,
    hours,
    passed: freeText.every((value) => clean(value) === value),
  };
}

function interviewResponse(intake: AdvisorIntake, completed: boolean, passed: boolean): AdvisorInterviewResponse {
  return {
    ...extraDefaults(),
    intake,
    completed,
    question: "",
    quick_options: {},
    diagnosis_summary: "",
    reply: "",
    cited_sources: [],
    suggested_actions: [],
    model_used: "offline-deterministic-v2",
    guardrail_passed: passed,
    intent_mode: "general_guidance",
    follow_up_questions: [],
    show_all_directions_picker: false,
    recommended_directions: [],
    recommended_outlets: [],
    recommended_labs: [],
    recommended_competitions: [],
    policy_cards: [],
  };
}

function enrollmentOptions(majors: InterviewMajor[], eligibleGrades: number) {
  return {
    grade: grades.slice(0, eligibleGrades).map((label, i) => ({ value: String(i + 1), label })),
    major_id: majors.map((row) => ({ value: row.major_id, label: row.major_name, college: row.college })),
  };
}

function resolveGoals(goals: string[]) {
  return goals.some((goal) => goal !== "undecided") ? goals.filter((goal) => goal !== "undecided") : goals;
}

function mergeNotes(original: AdvisorIntake, answer: string, clean: (v: string) => string, legacy: boolean) {
  const notes: Record<string, string> = Object.fromEntries(
    Object.entries(original.step_notes ?? {})
      .filter(([k, v]) => /^[1-6]$/.test(k) && v)
      .map(([k, v]) => [k, clean(v).slice(0, 1200)]),
  );
  const previous = unique(Object.values(notes)).join("。");
  let prefix = clean(original.extra_notes).slice(0, 9606);
  if (previous && prefix.endsWith(previous)) prefix = prefix.slice(0, -previous.length).replace(/。$/, "");
  else if (previous.startsWith(prefix)) prefix = "";
  if (answer) notes[String(original.step)] = answer;
  const joined = unique([prefix.slice(0, 2400), ...Object.values(notes)].filter(Boolean)).join("。");
  return { step_notes: notes, extra_notes: legacy ? joined.slice(0, 2400) : joined };
}

function updateProfile(data: AdvisorCatalog, intake: AdvisorIntake, answer: string, legacy: boolean, updates: string[]) {
  const taxonomy = data.intent_taxonomy;
  const rules = data.advisor.supplement_rules;
  const names = new Map(Object.entries(data.advisor.interview.goals).map(([id, [name]]) => [id, name]));
  for (const row of [...(taxonomy?.negative_constraints ?? []), ...rules.additional_constraints]) names.set(row.constraint_id, row.label);
  for (const row of taxonomy?.work_style_preferences ?? []) names.set(row.pref_id, row.label);
  const previous = intake.step_notes?.[String(intake.step)] ?? "";
  const current = answer && previous !== answer ? supplementFeatures(answer, data, intake.step, legacy) : undefined;
  const old = previous && current ? supplementFeatures(previous, data, intake.step, legacy) : undefined;
  const others = old
    ? Object.entries(intake.step_notes ?? {})
        .filter(([k]) => Number(k) !== intake.step)
        .map((entry) => supplementFeatures(entry[1], data, Number(entry[0]), legacy))
    : [];
  const lists = [
    "primary_goals",
    "known_skills",
    "prior_achievements",
    "interest_areas",
    "work_styles",
    "excluded_preferences",
    "special_concerns",
  ] as const;
  for (const field of lists) {
    const before = (intake[field] ?? []).filter((v) => !old?.[field].includes(v) || others.some((row) => row[field].includes(v)));
    let merged = unique([...before, ...(current?.[field] ?? [])]).slice(0, 24);
    if (field === "primary_goals") {
      merged = resolveGoals(merged).filter(
        (v) =>
          !(
            (v === "postgrad_exam" && current?.excluded_preferences.includes("no_postgrad_exam")) ||
            (v === "study_abroad" && current?.excluded_preferences.includes("no_study_abroad"))
          ),
      );
    }
    intake[field] = merged;
    updates.push(...merged.filter((v) => !before.includes(v)).map((v) => rules.labels[field] + "：" + (names.get(v) ?? v)));
  }
  for (const field of ["academic_pace", "weekly_hours", "skill_level"] as const) {
    if (old?.[field] && intake[field] === old[field]) intake[field] = others.slice().reverse().find((row) => row[field])?.[field] ?? "";
    if (current?.[field] && current[field] !== intake[field]) {
      intake[field] = current[field];
      updates.push(rules.labels[field] + "：" + intake[field]);
    }
  }
  const order = ["识别年级", "识别专业", ...Object.values(rules.labels)];
  updates.sort((a, b) => order.indexOf(a.split("：")[0]) - order.indexOf(b.split("：")[0]));
}

export function openingInterview(payload: AdvisorInterviewRequest): AdvisorInterviewResponse {
  const { original, clean, major, eligibleGrades, grade, cleanLists, pace, hours, passed } = interviewInput(opening.majors, payload);
  const step = grade && major ? 2 : 1;
  const goals = unique(original.primary_goals.map((goal) => clean(goal)).filter((goal) => Object.hasOwn(opening.goals, goal)));
  const intake: AdvisorIntake = {
    step,
    grade: grade ?? null,
    major_id: major?.major_id ?? null,
    major_name: major?.major_name ?? null,
    college: major?.college ?? null,
    primary_goals: resolveGoals(goals),
    interest_areas: unique(original.interest_areas.map((value) => clean(value).slice(0, 100))).slice(0, 24),
    skill_level: clean(original.skill_level).slice(0, 150),
    ...mergeNotes(original, "", clean, payload.protocol_version === 4),
    ...cleanLists,
    academic_pace: pace,
    weekly_hours: hours,
  };
  const question = step === 2 && major ? "从" + major.major_name + "出发，" + opening.questions[1] : opening.questions[0];
  const reply = clean(question);
  return {
    ...interviewResponse(intake, false, passed && reply === question),
    question: reply,
    reply,
    quick_options:
      step === 1
        ? enrollmentOptions(opening.majors, eligibleGrades)
        : {
            primary_goals: Object.entries(opening.goals).map(([value, label]) => ({ value, label })),
            excluded_preferences: opening.preferences.map(({ value, label }) => ({ value, label })),
          },
  };
}

export function interviewFromSnapshot(data: AdvisorCatalog, payload: AdvisorInterviewRequest): AdvisorInterviewResponse {
  const { goals: goalOptions, questions, levels, interests: interestOptions, policy_terms, policy_cards, stage_advice } =
    data.advisor.interview;
  const majors = data.majors_catalog.majors;
  const { original, clean, answer, textLists, cleanLists, pace, hours, passed } = interviewInput(majors, payload);
  const legacy =
    payload.protocol_version === 4 ||
    (payload.protocol_version === undefined &&
      original.step === 4 &&
      ![...textLists, "academic_pace", "weekly_hours"].some((field) => Object.hasOwn(original, field)));
  let step = original.step;
  if (step === 1 && !answer && !payload.generate_now) return openingInterview(payload);
  const updates: string[] = [];
  let grade = original.grade ?? null;
  let major =
    majors.find((row) => searchKey(row.major_id) === searchKey(original.major_id ?? "")) ??
    statedMajor(clean(original.major_name ?? ""), data, true, original.college ?? "");
  const saved = mergeNotes(original, "", clean, legacy);
  if (answer && answer !== saved.step_notes[step]) {
    const entered = step === 1 || !grade ? statedGrade(answer, data.advisor.supplement_rules) : undefined;
    if (entered && grade !== entered) {
      grade = entered;
      updates.push("识别年级：" + grades[grade - 1]);
    }
    const stated = step === 1 || !major ? statedMajor(answer, data, true) : undefined;
    if (stated && major !== stated) {
      major = stated;
      updates.push("识别专业：" + major.major_name);
    }
  }
  const eligibleGrades = major && major.duration_years >= 5 ? 5 : 4;
  if (grade && grade > eligibleGrades && major) {
    grade = null;
    if (updates[0]?.startsWith("识别年级")) updates.shift();
  }
  const intake: AdvisorIntake = {
    step,
    grade,
    major_id: major?.major_id ?? null,
    major_name: major?.major_name ?? null,
    college: major?.college ?? null,
    primary_goals: original.primary_goals.map((v) => clean(v)).filter((goal) => Object.hasOwn(goalOptions, goal)),
    interest_areas: unique(original.interest_areas.map((value) => clean(value).slice(0, 100))).slice(0, 24),
    skill_level: clean(original.skill_level).slice(0, 150),
    ...saved,
    ...cleanLists,
    academic_pace: pace,
    weekly_hours: hours,
  };
  updateProfile(data, intake, answer, legacy, updates);
  const { primary_goals: goals, skill_level: level } = intake;
  const completed = Boolean(grade && major && (payload.generate_now || step === 6 || (step === 4 && legacy)));
  if (!grade || !major) step = 1;
  else if (
    !completed &&
    (step === 1 ||
      (step === 2 && goals.length) ||
      (step === 3 && (intake.known_skills?.length || intake.interest_areas.length || level || answer || intake.prior_achievements?.length)) ||
      step === 4 ||
      step === 5)
  ) {
    step += 1;
  }
  const accepted = completed || step > original.step;
  if (answer && accepted && (!updates.length || !completed) && answer !== saved.step_notes[original.step]) updates.push("补充要点：" + answer.slice(0, 64));
  Object.assign(intake, mergeNotes(original, accepted ? answer : "", clean, legacy), { step });
  const safe = cleanTree(intake, (value) => clean(value));
  const checked = updates.map((value) => clean(value));
  const outputPassed = JSON.stringify(safe) === JSON.stringify(intake) && updates.every((value, i) => value === checked[i]);
  Object.assign(intake, safe);
  const known = (intake.known_skills ?? []).filter((value) => !intake.prior_achievements?.includes(value));
  const { interest_areas: interests, extra_notes: notes, prior_achievements: achievements = [] } = intake;
  const directionsByMajor = orderedDirectionsForMajor(data, major);
  const taxonomy = data.intent_taxonomy;
  const response = interviewResponse(intake, completed, passed && outputPassed);
  response.extracted_updates = checked;
  const goalNames = goals.map((goal) => goalOptions[goal][0]).join("、");
  const options = (values: string[]) => values.map((label) => ({ value: label, label }));
  if (!completed || !grade || !major) {
    response.question = questions[step - 1];
    if (step === 2 && major) response.question = "从" + major.major_name + "出发，" + response.question;
    if (step === 3 && goals.length) response.question = "围绕" + goalNames + "，" + response.question;
    if (checked.length && accepted) {
      response.question =
        "已记下" +
        checked.slice(0, 3).map((v) => "「" + v.slice(v.indexOf("：") + 1) + "」").join("、") +
        "。" +
        response.question;
    }
    const safeQuestion = clean(response.question);
    response.guardrail_passed &&= safeQuestion === response.question;
    response.question = safeQuestion;
    response.reply = response.question;
    const interview = data.advisor.interview;
    const skillPool = taxonomy?.known_skills_by_discipline;
    const bucket = interview.skill_buckets_by_major?.[major?.major_id ?? ""] ?? "";
    const orderedGoals = prioritizeByKeys(
      Object.entries(goalOptions).map(([value, [label]]) => ({ value, label })),
      interview.bucket_goal_priority?.[bucket],
      (row) => row.value,
    );
    const orderedExclusions = prioritizeByKeys(
      (taxonomy?.negative_constraints ?? []).map((row) => ({ value: row.constraint_id, label: row.label })),
      interview.bucket_exclusion_priority?.[bucket],
      (row) => row.value,
    );
    const orderedStyles = prioritizeByKeys(
      (taxonomy?.work_style_preferences ?? []).map((row) => ({ value: row.pref_id, label: row.label })),
      interview.bucket_work_style_priority?.[bucket],
      (row) => row.value,
    );
    const majorSkills = (major && interview.major_skill_bank?.[major.major_id]) || skillPool?.groups[bucket] || [];
    const baseScenarios = (taxonomy?.interview_scenarios ?? []).map((row) => ({
      value: row.prompt,
      label: row.label,
      scenario_id: row.scenario_id,
    }));
    response.quick_options = [
      enrollmentOptions(majors, eligibleGrades),
      { primary_goals: orderedGoals, excluded_preferences: orderedExclusions },
      {
        known_skills: options(majorSkills),
        prior_achievements: options(skillPool?.common_foundations_and_achievements ?? []),
        interest_areas: options(interestOptions),
        skill_level: options(levels),
      },
      {
        work_styles: orderedStyles,
        interest_areas: directionsByMajor.map((row) => ({ value: row.direction_id, label: row.name })),
        extra_notes: options(interview.special_concerns ?? []),
      },
      {
        academic_pace: options(interview.academic_paces ?? []),
        weekly_hours: options(interview.weekly_hours ?? []),
        special_concerns: options(interview.special_concerns ?? []),
      },
      { interview_scenarios: [...majorTailoredScenarios(major, bucket, directionsByMajor), ...baseScenarios] },
    ][step - 1];
    return response;
  }

  const focus = searchKey(
    [...interests, ...(intake.special_concerns ?? []), notes, ...known, ...goals.map((g) => goalOptions[g][0])].join(" "),
  );
  const signals = understandQuery(focus, data, major.major_id, intake.excluded_preferences);
  const styles = (taxonomy?.work_style_preferences ?? []).filter(
    (row) => intake.work_styles?.includes(row.pref_id) || intake.work_styles?.includes(row.label),
  );
  const candidates = viableDirections(data, directionsByMajor, signals);
  const matches = directionMatches(focus, data, signals, directionsByMajor, styles.flatMap((row) => row.direction_ids));
  const directions = matches.length ? matches : candidates.slice(0, 3);
  const outlets = rankOutlets(
    data,
    major.major_id,
    signals.positive,
    directions,
    true,
    signals.excludedKeywords,
    styles.flatMap((row) => row.outlet_categories),
    signals.careerFilters,
    signals.interviewPrep,
    signals.excludedCareerFilters,
    signals.excludedTags,
  );
  const relevantCompetitions = new Set(directions.flatMap((row) => data.direction_matches[row.direction_id].competitions));
  const competitionIntent = Boolean(signals.competitions.length || signals.tracks.size);
  const undecided = goals.includes("undecided") || (!goals.length && new RegExp(data.advisor.undecided_pattern).test(focus));
  const inferLabs = undecided || !(known.length || interests.length || styles.length);
  const dirLabGroups = directions.map((row) => data.direction_matches[row.direction_id]?.labs ?? []);
  const preferredLabIds: string[] = [];
  const seenLabIds = new Set<string>();
  const maxLen = Math.max(0, ...dirLabGroups.map((g) => g.length));
  for (let i = 0; i < maxLen; i++) {
    for (const group of dirLabGroups) {
      const lid = group[i];
      if (lid && !seenLabIds.has(lid)) {
        seenLabIds.add(lid);
        preferredLabIds.push(lid);
      }
    }
  }
  const labInterests = [
    ...interests,
    ...directions.map((row) => row.name),
    ...directions.flatMap((row) => row.related_lab_keywords.slice(0, 4)),
    ...directions.flatMap((row) => row.recommended_skills.slice(0, 4)),
  ];
  const labs = diverseLabs(
    matchLabs(
      data,
      {
        major_id: major.major_id,
        known_skills: known,
        mode: inferLabs ? "undecided_major_infer" : "skill_match",
        interests: labInterests,
      },
      signals.excludedKeywords,
      inferLabs ? [] : preferredLabIds,
    ),
    4,
    inferLabs ? 1 : 2,
  );
  const competitions = competitionIntent
    ? signals.competitions
    : [...data.competitions]
        .sort(
          (a, b) =>
            exclusionPenalty(signals.excludedKeywords, a.name, ...a.required_skills) -
              exclusionPenalty(signals.excludedKeywords, b.name, ...b.required_skills) ||
            Number(relevantCompetitions.has(b.comp_id)) - Number(relevantCompetitions.has(a.comp_id)) ||
            Number(matchesMajor(b.suitable_majors?.length ? b.suitable_majors : b.related_majors, major.major_id, major.major_name)) -
              Number(matchesMajor(a.suitable_majors?.length ? a.suitable_majors : a.related_majors, major.major_id, major.major_name)) ||
            Number(b.suitable_grades.includes(grades[grade - 1])) - Number(a.suitable_grades.includes(grades[grade - 1])) ||
            Number(b.tier === (grade === 1 ? "T3" : "T1")) - Number(a.tier === (grade === 1 ? "T3" : "T1")),
        )
        .slice(0, 4);
  const topics = new Set([
    "credits",
    ...goals,
    ...Object.keys(policy_terms).filter((topic) => policy_terms[topic].some((term) => includesTerm(searchKey(term), focus))),
  ]);
  const tabTopics: Partial<Record<PolicyTab, string>> = {
    financial_aid: "financial_aid",
    military_service: "military_service",
    scholarships: "scholarship",
    party_youth_league: "party",
    study_abroad: "study_abroad",
    postgrad_recommendation: "postgrad_recommend",
    entrepreneurship: "entrepreneurship",
  };
  signals.tabs.forEach((tab) => {
    if (tabTopics[tab]) topics.add(tabTopics[tab]!);
  });
  for (const goal of ["civil_service", "postgrad_exam"]) {
    if (goalOptions[goal].some((term) => includesTerm(searchKey(term), signals.positive))) topics.add(goal);
  }
  if (topics.has("civil_service")) topics.add("xuandiao");
  const lead = directions[0];
  let summary =
    "你现在是" +
    grades[grade - 1] +
    major.major_name +
    "，当前主线是" +
    (goalNames || "探索毕业方向") +
    "。" +
    stage_advice[grade - 1];
  if (lead) {
    summary += "先沿「" + lead.name + "」做一次小实践。";
    const foundation = lead.what_to_learn.campus_foundations.slice(0, 2).join("、");
    if (foundation) summary += "课内可优先补齐" + foundation + "。";
    if (level) {
      summary +=
        level === "零基础"
          ? "从一个可复现的练习起步，记录遇到的问题。"
          : "选已有作品做一轮改进，把过程和结果整理成可分享的材料。";
    }
  }
  if (undecided) summary += "可以从全景方向盘选两项尝试，再根据体验收窄方向。";
  const catalog = catalogReply(data, major.major_id, signals, true, goals);
  const cards = [...catalog.policy_cards, ...policy_cards.filter(({ topic }) => topics.has(topic)).map(({ topic, ...card }) => card)];
  const extra = enrich(data, catalog, {
    grade,
    major: major.major_name,
    note: notes,
    context: focus,
    hours: intake.weekly_hours ?? "",
    pace: intake.academic_pace ?? "",
    level,
    known,
    signals,
    directions,
    outlets,
    competitions,
    policies: cards,
    report: true,
  });
  summary += "\n" + diagnosisDetail(extra, known, intake.academic_pace ?? "");
  if (competitionIntent && competitions.length) summary += "\n" + competitions.map(competitionSchedule).join("\n");
  if (FRESH_GRAD_CUE.test(signals.positive)) {
    if (outlets.length) {
      summary += "\n" + outletGuidance(outlets[0], {}, false, true);
      response.cited_sources.push(...freshGradCitations(outlets[0]));
    }
    const { languages, roles } = freshGradQuery(signals.positive);
    if (!outlets.length || (!languages.length && !roles.length && !signals.positive.includes(searchKey(outlets[0].title)))) {
      summary += "\n" + freshGradPrompt;
    }
  }
  summary += cards.flatMap((card) => (card.official_policy_text ? ["\n" + card.title + "：" + card.official_policy_text] : [])).join("");
  const result = sanitizeAdvisorOutput<AdvisorInterviewResponse>(
    {
      ...response,
      ...extra,
      diagnosis_summary: "",
      reply: summary,
      top_three_actions: groundedActions({
        ...response,
        recommended_directions: directions,
        recommended_labs: labs,
        recommended_outlets: outlets,
        recommended_competitions: competitionIntent ? competitions : [],
        policy_cards: cards,
      }),
      show_all_directions_picker: undecided,
      intent_mode: undecided ? "undecided_explore_all" : "targeted_recommendation",
      understood_signals: signals.signals,
      excluded_notes: signals.notes,
      skill_gap_summary: skillGap(known, achievements, labs, grade, data),
      recommended_directions: undecided
        ? unique(
            [...directions, ...candidates]
              .filter((row) => !signals.excludedIds.includes(row.direction_id))
              .map((row) => row.domain_group),
          ).flatMap((group) =>
            [...directions, ...candidates]
              .filter((row) => row.domain_group === group && !signals.excludedIds.includes(row.direction_id))
              .slice(0, 1),
          )
        : directions,
      recommended_outlets: outlets,
      recommended_labs: labs,
      recommended_competitions: competitions,
      policy_cards: cards,
      cited_sources: [...competitionCitations(competitions), ...response.cited_sources, ...catalog.cited_sources],
      follow_up_questions: [
        ...(outlets.length ? ["我想了解「" + outlets[0].title + "」，应该先补哪项技能？"] : []),
        "我的" + major.major_name + "培养方案中，哪些课可以作为下一步的基础？",
        "怎样把推荐的竞赛或课题组安排到这个学期？",
      ],
    },
    clean,
  );
  return { ...result, diagnosis_summary: result.reply };
}
