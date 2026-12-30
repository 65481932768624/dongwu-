import type {
  ActionProposal,
  AgentTurnRequest,
  CalendarEvent,
  CompetitionItem,
  LabItem,
  MajorPlan,
  PolicyCard,
  SessionMemoryState,
  TransferDiffResult,
} from "@/types/api";
import { moduleCredits, orderCourses, planVerification } from "../../academicCredits";
import { safeStudentText } from "../../privacy";
import { campusCalendarIcs, shanghaiDate } from "../calendarIcs";
import type { EvidenceItem } from "../groundingCritic";
import { rebalancePlanMinutes, type PlanTaskInput } from "./planMath";
import {
  POLICY_VIEW_BY_TAB,
  validateCompareAdd,
  validateToolShortcut,
  type ShortcutCatalogSets,
} from "./validators";

const GRADE_LABELS = ["大一", "大二", "大三", "大四", "大五"];
const EXACT_ISO_DATE = /\b(20\d{2})-(\d{2})-(\d{2})\b/;
const CREDIT_INTENT_RE = /培养方案|学分|先修|选课|必修|专业课|补修|转专业|毕业要求|挂科|绩点|gpa/i;
const PLAN_INTENT_RE = /计划|安排|每周|时间分配|任务|怎么学|路线|步骤|规划|推进/;

export function competitionToCalendarEvent(comp: CompetitionItem, now = new Date()): CalendarEvent & {
  event_kind: "deadline" | "prep_reminder";
  reference_year: number;
} {
  const today = shanghaiDate(now);
  const timeline = comp.timeline_months ?? {};
  const months = [
    ...(timeline.reg ?? []),
    ...(timeline.prep ?? []),
    ...(timeline.prelim ?? []),
  ].filter((m) => Number.isInteger(m) && m >= 1 && m <= 12);
  let month = months[0] ?? 3;
  const windowText = comp.registration_window || comp.typical_schedule || `${month}月筹备`;
  const exactMatch = windowText.match(EXACT_ISO_DATE);
  let occurrenceDate: string | undefined;
  if (exactMatch) {
    const candMonth = Number(exactMatch[2]);
    if (candMonth >= 1 && candMonth <= 12) {
      occurrenceDate = exactMatch[0];
      month = candMonth;
    }
  }
  const targetYear = occurrenceDate ? Number(occurrenceDate.slice(0, 4)) : today.year + Number(month < today.month);
  const sourceUrl = comp.official_url || comp.source_url || "";
  const isExact = Boolean(occurrenceDate);
  const prefix = isExact ? "报名截止提醒" : `${targetYear}年${month}月筹备提醒（仅有月份，以当年正式通知为准）`;
  const checklist = [
    `竞赛等级：${comp.tier || "T1"}${comp.in_84_whitelist ? "（全国84项白名单）" : ""}`,
    `参考来源：${sourceUrl || "请核对竞赛官网及苏大教务处/学院通知"}`,
    "以当年正式通知为准确认报名截止日期与校内选拔节点。",
  ];
  return {
    event_id: `comp_${comp.comp_id}_${month}`,
    month,
    occurrence_date: occurrenceDate,
    period_label: `${targetYear}年 · ${windowText}`,
    category: "竞赛大创",
    title: `${comp.name}（${isExact ? "截止日" : "筹备提醒"}）`,
    action_summary: `${prefix} · ${comp.suda_prep_tips || comp.prep_strategy || "提前组队并核对往届赛题。"}`.slice(0, 200),
    target_grades: comp.suitable_grades?.length ? comp.suitable_grades : ["全体本科生"],
    urgency: "重点提前筹备",
    prep_lead_days: 14,
    source_url: sourceUrl,
    collected_at: comp.collected_at || "2026-12-26",
    confidence_status: comp.confidence_status || "待核实",
    stale_warning: Boolean(comp.stale_warning),
    checklist_items: checklist,
    event_kind: isExact ? "deadline" : "prep_reminder",
    reference_year: targetYear,
  };
}

export function buildOutreachEmailProposal(
  lab: LabItem,
  evidenceId: string,
  majorName: string,
  grade: number,
  knownSkills: string[],
  completedCourses: string[],
  catalogVersion: string,
): ActionProposal {
  const clean = (v: string) => safeStudentText(v);
  const g = Number.isInteger(grade) && grade >= 1 && grade <= 5 ? grade : 1;
  const gradeLabel = GRADE_LABELS[g - 1] ?? "大一";
  const studentMajor = clean(majorName || "本科");
  const cleanSkills = knownSkills.slice(0, 6).map(clean).filter(Boolean);
  const cleanCourses = completedCourses.slice(0, 6).map(clean).filter(Boolean);
  const directions = lab.research_directions.slice(0, 3);
  const salutation = lab.advisor_name === "未检索到公开信息" ? "课题组老师" : `${lab.advisor_name}老师`;
  const greeting = `${salutation}，您好！`;
  const interest = directions.length
    ? `我对课题组在${directions.join("、")}方向的研究很感兴趣，想了解本科生可以从哪些基础任务开始。`
    : "我想了解课题组目前的研究方向，以及本科生可以参与的基础训练。";
  const prep = [
    cleanCourses.length ? `已修课程包括${cleanCourses.join("、")}` : "",
    cleanSkills.length ? `目前接触过${cleanSkills.join("、")}` : "",
  ].filter(Boolean);
  const background = prep.length ? `${prep.join("；")}。` : "我愿意先按建议补齐相关基础。";
  const subject = clean(`${gradeLabel}${studentMajor}本科生科研学习自荐`);
  const body = clean(
    `${greeting}\n\n我是${studentMajor}专业${gradeLabel}学生。${interest}\n\n${background}` +
      "如果课题组有适合本科生的训练机会，我愿意从文献阅读、基础复现或老师建议的入门任务做起。" +
      "若您方便，想请教近期可以优先准备哪些内容。\n\n感谢您抽空阅读，祝工作顺利！\n\n学生：[姓名]",
  );
  const checklist = [
    "核对课程、技能与项目描述，保留可以说明或展示的内容。",
    "署上真实姓名和方便接收回复的校内联系邮箱，按需附一页简历。",
    ...(lab.public_email === "未检索到公开信息" ? ["请通过学院官网的师资或课题组页面查询公开联系渠道。"] : []),
  ];
  return {
    proposal_id: `act_email_${lab.lab_id}`,
    kind: "outreach_email",
    title: `生成套磁信草稿 · ${lab.advisor_name}老师课题组`,
    summary: `基于目录原文研究方向与公开联系渠道生成脱敏自荐草稿，默认称谓「${salutation}」，仅预览确认不自动发送。`,
    entity_ids: [lab.lab_id],
    evidence_ids: evidenceId ? [evidenceId] : [],
    catalog_version: catalogVersion,
    parameters: {
      lab_id: lab.lab_id,
      student_major: studentMajor,
      student_grade: g,
      student_skills: cleanSkills,
      completed_courses: cleanCourses,
      auto_send: false,
    },
    preview: {
      lab_id: lab.lab_id,
      lab_name: lab.lab_name,
      advisor_name: lab.advisor_name,
      salutation,
      public_email: lab.public_email,
      research_directions: directions,
      subject,
      body,
      checklist,
      confidence_status: lab.confidence_status,
      source_url: lab.source_url,
      collected_at: lab.collected_at,
    },
    requires_confirmation: true,
  };
}

export function buildCreditChecklistProposal(
  plan: MajorPlan,
  grade: number,
  completedCourseIds: string[],
  catalogVersion: string,
  evidenceIds: string[] = [],
  transferDiff?: TransferDiffResult | null,
): ActionProposal {
  const g = Number.isInteger(grade) && grade >= 1 && grade <= 5 ? grade : 1;
  const currentSemester = Math.min(Math.max(1, g * 2 - 1), Math.max(1, (plan.duration_years || 4) * 2));
  const courseById = new Map(plan.courses.map((c) => [c.course_id, c]));
  const validDone = Array.from(new Set(completedCourseIds.filter((cid) => courseById.has(cid))));
  const doneSet = new Set(validDone);
  const needsCourseInput = validDone.length === 0;

  const ordered = orderCourses(plan.courses);
  const nodes = ordered.map((c) => {
    const missing = c.prerequisites.filter((p) => !doneSet.has(p));
    const status = doneSet.has(c.course_id) ? "completed" : missing.length === 0 ? "unlocked" : "locked_by_prereq";
    return { ...c, status, missing_prereqs: status === "completed" ? [] : missing };
  });

  const completedCourses = plan.courses.filter((c) => doneSet.has(c.course_id));
  const completedCredits = Math.round(completedCourses.reduce((s, c) => s + c.credits, 0) * 100) / 100;
  const totalReq = plan.total_credits_required;
  const remainingCredits = Math.round(Math.max(0, totalReq - completedCredits) * 100) / 100;
  const completionPct = totalReq > 0 ? Math.min(100, Math.round((completedCredits / totalReq) * 1000) / 10) : 0;
  const moduleGaps = moduleCredits(plan, completedCourses);
  const { hasPrereqs, planVerified } = planVerification(plan);

  const pendingCourses = nodes
    .filter((n) => n.recommended_semester <= currentSemester + 1 || n.is_core)
    .slice(0, 18)
    .map((n) => ({
      course_id: n.course_id,
      name: n.name,
      credits: n.credits,
      recommended_semester: n.recommended_semester,
      module: n.module,
      is_core: n.is_core,
      prerequisites: [...n.prerequisites],
      checked: n.status === "completed",
    }));
  const unlockedCourses = nodes
    .filter((n) => n.status === "unlocked" && n.recommended_semester <= currentSemester + 1)
    .slice(0, 10)
    .map((n) => ({
      course_id: n.course_id,
      name: n.name,
      credits: n.credits,
      recommended_semester: n.recommended_semester,
      module: n.module,
    }));
  const blockedCourses = nodes
    .filter((n) => n.status === "locked_by_prereq")
    .slice(0, 12)
    .map((n) => ({
      course_id: n.course_id,
      name: n.name,
      credits: n.credits,
      recommended_semester: n.recommended_semester,
      missing_prereqs: [...n.missing_prereqs],
      missing_prereq_names: n.missing_prereqs.map((pid) => courseById.get(pid)?.name ?? pid),
    }));

  let notice = needsCourseInput
    ? "年级与专业不足以证明已完成修读。请先勾选已修课程，系统将确定性核算已修学分、缺口学分与先修解锁课程。"
    : `已按你勾选的 ${validDone.length} 门课程确定性核算：已修 ${completedCredits} / ${totalReq} 学分，尚缺 ${remainingCredits} 学分。`;
  if (plan.stale_warning) {
    notice += "（采集时间较早，请核对最新正式版本。）";
  } else if (plan.has_detailed_dag && hasPrereqs && plan.confidence_status === "待核实") {
    notice += "（含先修图谱，来源待核实，请核对本入学年份正式培养方案。）";
  } else if (!plan.has_detailed_dag || !hasPrereqs) {
    notice += "（当前为目录参考培养方案，状态：待核对，请核对本入学年份正式培养方案。）";
  }

  return {
    proposal_id: `act_credits_${plan.major_id}`,
    kind: "credit_checklist",
    title: `培养方案学分与先修缺口核对表 · ${plan.major_name}`,
    summary: notice.slice(0, 280),
    entity_ids: transferDiff ? [plan.major_id, transferDiff.target_major_id] : [plan.major_id],
    evidence_ids: evidenceIds.slice(0, 6),
    catalog_version: catalogVersion,
    parameters: {
      major_id: plan.major_id,
      current_semester: currentSemester,
      completed_course_ids: validDone,
      target_transfer_major_id: transferDiff?.target_major_id ?? null,
    },
    preview: {
      major_id: plan.major_id,
      major_name: plan.major_name,
      college: plan.college,
      current_semester: currentSemester,
      needs_course_input: needsCourseInput,
      completed_course_ids: validDone,
      total_credits_required: totalReq,
      completed_credits: completedCredits,
      remaining_credits: remainingCredits,
      completion_pct: completionPct,
      has_detailed_dag: plan.has_detailed_dag,
      has_prerequisites: hasPrereqs,
      confidence_status: plan.confidence_status,
      stale_warning: plan.stale_warning,
      plan_verified: planVerified,
      ...(transferDiff && { transfer_diff: transferDiff }),
      module_gaps: moduleGaps,
      pending_check_courses: pendingCourses,
      unlocked_courses: unlockedCourses,
      blocked_courses: blockedCourses,
      notice,
      source_url: plan.source_url,
      collected_at: plan.collected_at,
    },
    requires_confirmation: true,
  };
}

export function buildWeeklyPlanProposal(
  memory: SessionMemoryState,
  evidence: EvidenceItem[],
  majorName: string,
  catalogVersion: string,
  requestedCount?: number,
): ActionProposal {
  const hours = memory.weekly_hours_num;
  const totalMinutes = typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= 84 ? hours * 60 : null;
  const grade = memory.grade && memory.grade >= 1 && memory.grade <= 5 ? memory.grade : 1;
  const gradeLabel = GRADE_LABELS[grade - 1] ?? "大一";
  const count = requestedCount && requestedCount >= 1 && requestedCount <= 5 ? requestedCount : 3;

  const seed: PlanTaskInput[] = [];
  for (let i = 0; i < Math.min(evidence.length, count); i++) {
    const e = evidence[i];
    if (e.entity_type === "lab") {
      seed.push({
        task_id: `wk_${i + 1}`,
        title: `精读「${e.title}」代表方向资料并复现基础实验`,
        category: "科研进组",
        minutes: null,
        deliverable: "1 份复现笔记或入门问题清单",
        evidence_id: e.eid,
        weight: i === 0 ? 4 : 3,
      });
    } else if (e.entity_type === "competition") {
      seed.push({
        task_id: `wk_${i + 1}`,
        title: `梳理「${e.title}」往届赛题与分工清单`,
        category: "竞赛冲刺",
        minutes: null,
        deliverable: "赛题拆解与队友招募表",
        evidence_id: e.eid,
        weight: 3,
      });
    } else if (e.entity_type === "outlet" || e.entity_type === "company") {
      seed.push({
        task_id: `wk_${i + 1}`,
        title: `对照「${e.title}」核心技能完成最小作品模块`,
        category: "就业实战",
        minutes: null,
        deliverable: "1 个可演示代码/作品提交",
        evidence_id: e.eid,
        weight: 3,
      });
    } else if (e.entity_type === "grad") {
      seed.push({
        task_id: `wk_${i + 1}`,
        title: `核对「${e.title}」初试科目并完成一轮章节整理`,
        category: "课程与绩点",
        minutes: null,
        deliverable: "科目对照表与首章错题本",
        evidence_id: e.eid,
        weight: 3,
      });
    } else {
      seed.push({
        task_id: `wk_${i + 1}`,
        title: `核对「${e.title}」关键要求并落实本周动作`,
        category: "课程与绩点",
        minutes: null,
        deliverable: "1 份核对清单",
        evidence_id: e.eid,
        weight: 2,
      });
    }
  }
  const templates: Array<[string, string, string, number]> = [
    ["核对本学期专业核心课与先修依赖，稳住平时作业与绩点", "课程与绩点", "本周核心课错题复盘", 3],
    ["围绕目标方向完成一个最小可验证练习并沉淀记录", "科研进组", "1 份可展示的小练习", 3],
    ["周末复盘本周投入与产出，动态调整下周优先级", "课程与绩点", "1 页周复盘记录", 2],
    ["对照目标岗位或课题组缺口技能补齐前置基础", "就业实战", "技能缺口打卡表", 2],
    ["核对校历与学院通知节点，避免错过报名或选课截止", "奖学金与综测", "红线日程确认", 2],
  ];
  while (seed.length < count) {
    const [title, category, deliverable, weight] = templates[seed.length % templates.length];
    seed.push({
      task_id: `wk_${seed.length + 1}`,
      title,
      category,
      minutes: null,
      deliverable,
      evidence_id: evidence[0]?.eid ?? "",
      weight,
    });
  }
  const allocated = rebalancePlanMinutes(seed.slice(0, count), totalMinutes);
  const summary =
    totalMinutes !== null
      ? `按每周 ${hours} 小时（严格合计 ${totalMinutes} 分钟）确定性拆解 ${allocated.length} 项任务，调整单项自动重算守恒。`
      : `已生成 ${allocated.length} 项本周任务草案（未提供每周时长预算，时长留空待你设定后自动核算）。`;

  return {
    proposal_id: `act_plan_${memory.major_id || "general"}_${totalMinutes ?? "open"}`,
    kind: "weekly_plan",
    title: `每周学习与行动计划 · ${majorName || "苏大本科"} ${gradeLabel}`,
    summary,
    entity_ids: evidence.length ? evidence.slice(0, 4).map((e) => e.entity_id) : memory.major_id ? [memory.major_id] : [],
    evidence_ids: evidence.slice(0, 4).map((e) => e.eid),
    catalog_version: catalogVersion,
    parameters: {
      major_id: memory.major_id,
      grade,
      weekly_hours: hours ?? null,
      total_minutes: totalMinutes,
      overwrite_existing_requires_confirm: true,
    },
    preview: {
      weekly_hours: hours ?? null,
      total_minutes: totalMinutes,
      allocated_minutes: totalMinutes !== null ? allocated.reduce((s, t) => s + (t.minutes ?? 0), 0) : null,
      budget_unassigned: totalMinutes === null,
      tasks: allocated,
    },
    requires_confirmation: true,
  };
}

export function buildTurnActionProposals(params: {
  req: AgentTurnRequest;
  memory: SessionMemoryState;
  evidence: EvidenceItem[];
  labs: LabItem[];
  competitions: CompetitionItem[];
  calendarEvents: CalendarEvent[];
  policyCards: PolicyCard[];
  majorPlan?: MajorPlan;
  catalogMajorName?: string;
  transferDiff?: TransferDiffResult | null;
  catalogSets: ShortcutCatalogSets;
  catalogVersion: string;
  requestedCount?: number;
  now?: Date;
}): ActionProposal[] {
  const {
    req,
    memory,
    evidence,
    labs,
    competitions,
    calendarEvents,
    policyCards,
    majorPlan,
    catalogSets,
    catalogVersion,
    requestedCount,
    now = new Date(),
  } = params;
  const proposals: ActionProposal[] = [];
  const completedIds = req.completed_course_ids ?? [];
  const courseNameMap = new Map((majorPlan?.courses ?? []).map((c) => [c.course_id, c.name]));
  const completedNames = completedIds.map((cid) => courseNameMap.get(cid)).filter((v): v is string => Boolean(v));
  const majorName = majorPlan?.major_name || params.catalogMajorName || "本科";
  const grade = memory.grade ?? req.grade ?? 1;

  // 1. Labs -> Compare Add + Outreach Email
  const labEvidence = evidence.filter((e) => e.entity_type === "lab");
  const labById = new Map(labs.map((l) => [l.lab_id, l]));
  const validLabIds = validateCompareAdd(
    labEvidence.map((e) => e.entity_id),
    new Set([...Array.from(catalogSets.labs), ...Array.from(labById.keys())]),
  );
  if (validLabIds.length) {
    const compareItems = validLabIds
      .slice(0, 3)
      .map((id) => {
        const lab = labById.get(id);
        const ev = labEvidence.find((e) => e.entity_id === id);
        if (!lab) return null;
        return {
          id: lab.lab_id,
          label: lab.lab_name,
          advisor_name: lab.advisor_name,
          college: lab.college,
          campus: lab.campus || "",
          match_level: ev?.match_level ?? "exact",
          research_directions: lab.research_directions.slice(0, 3),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const compareEids = compareItems
      .map((it) => labEvidence.find((e) => e.entity_id === it.id)?.eid)
      .filter((v): v is string => Boolean(v));
    if (compareItems.length) {
      proposals.push({
        proposal_id: `act_compare_${compareItems[0].id}`,
        kind: "compare_add",
        title: "加入课题组对比托盘",
        summary: `可将本轮已核验的 ${compareItems.length} 个课题组幂等加入对比托盘（已存在不误取消，满 2 项时提示替换）。`,
        entity_ids: compareItems.map((x) => x.id),
        evidence_ids: compareEids,
        catalog_version: catalogVersion,
        parameters: {
          item_type: "lab",
          items: compareItems,
          idempotent: true,
          max_compare_items: 2,
          on_full: "prompt_replace",
        },
        preview: { items: compareItems },
        requires_confirmation: false,
      });
      const topEv = labEvidence.find((e) => e.match_level === "exact" && labById.has(e.entity_id)) ?? labEvidence.find((e) => labById.has(e.entity_id));
      const topLab = topEv ? labById.get(topEv.entity_id) : undefined;
      if (topLab && topEv) {
        proposals.push(
          buildOutreachEmailProposal(topLab, topEv.eid, majorName, grade, memory.known_skills, completedNames, catalogVersion),
        );
      }
    }
  }

  // 2. Credit & Prereq Checklist
  const hasMajorEv = evidence.some((e) => e.entity_type === "major");
  const wantsCredits = Boolean(hasMajorEv || completedIds.length || CREDIT_INTENT_RE.test(req.message) || (req.guide_mode && majorPlan));
  if (majorPlan && wantsCredits) {
    const creditEids = evidence.filter((e) => ["major", "policy", "calendar"].includes(e.entity_type)).map((e) => e.eid);
    proposals.push(buildCreditChecklistProposal(majorPlan, grade, completedIds, catalogVersion, creditEids, params.transferDiff));
  }

  // 3. Weekly Plan
  const wantsPlan = Boolean(
    requestedCount || memory.weekly_hours_num != null || PLAN_INTENT_RE.test(req.message) || (req.guide_mode && evidence.length),
  );
  if (wantsPlan && (evidence.length || majorPlan)) {
    proposals.push(buildWeeklyPlanProposal(memory, evidence, majorName, catalogVersion, requestedCount));
  }

  // 4. Competition / Calendar ICS
  const compEvidence = evidence.filter((e) => e.entity_type === "competition");
  const calEvidence = evidence.filter((e) => e.entity_type === "calendar");
  const compById = new Map(competitions.map((c) => [c.comp_id, c]));
  const calById = new Map(calendarEvents.map((c) => [c.event_id, c]));
  if (compEvidence.length || calEvidence.length) {
    const icsEvents: Array<CalendarEvent & { event_kind?: string }> = [];
    const icsEids: string[] = [];
    const icsEntities: string[] = [];
    for (const e of calEvidence.slice(0, 4)) {
      const ev = calById.get(e.entity_id);
      if (ev) {
        icsEvents.push({ ...ev, event_kind: ev.occurrence_date ? "deadline" : "prep_reminder" });
        icsEids.push(e.eid);
        icsEntities.push(e.entity_id);
      }
    }
    for (const e of compEvidence.slice(0, 4)) {
      const comp = compById.get(e.entity_id);
      if (comp) {
        icsEvents.push(competitionToCalendarEvent(comp, now));
        icsEids.push(e.eid);
        icsEntities.push(e.entity_id);
      }
    }
    const icsText = campusCalendarIcs(icsEvents, now);
    if (icsText) {
      const hasApprox = icsEvents.some((ev) => !ev.occurrence_date);
      proposals.push({
        proposal_id: `act_ics_${icsEntities[0]}`,
        kind: "competition_ics",
        title: "导出竞赛与学业日程提醒 (.ics)",
        summary: hasApprox
          ? `已生成 ${icsEvents.length} 条 RFC 5545 日程提醒（含仅有月份的筹备提醒，具体日期以当年正式通知为准）。`
          : `已生成 ${icsEvents.length} 条精确截止日程 (.ics)，请以当年正式通知核对。`,
        entity_ids: icsEntities,
        evidence_ids: icsEids,
        catalog_version: catalogVersion,
        parameters: { filename: "东吴学途_竞赛与日程提醒.ics", event_count: icsEvents.length },
        preview: {
          events: icsEvents.map((ev) => ({
            event_id: ev.event_id,
            title: ev.title,
            month: ev.month,
            occurrence_date: ev.occurrence_date ?? null,
            event_kind: ev.event_kind ?? (ev.occurrence_date ? "deadline" : "prep_reminder"),
            period_label: ev.period_label,
            source_url: ev.source_url,
          })),
          ics_content: icsText,
          filename: "东吴学途_竞赛与日程提醒.ics",
          date_accuracy_note: "精确日期标为截止事件，仅有月份的事项按该月 1 日生成筹备提醒；均请以当年正式通知为准。",
        },
        requires_confirmation: true,
      });
    }
  }

  // 5. Strict Whitelist Tool Shortcuts
  const mergedCatalog: ShortcutCatalogSets = {
    majors: new Set([...Array.from(catalogSets.majors), ...(majorPlan ? [majorPlan.major_id] : [])]),
    labs: new Set([...Array.from(catalogSets.labs), ...Array.from(labById.keys())]),
    competitions: new Set([...Array.from(catalogSets.competitions), ...Array.from(compById.keys())]),
    directions: new Set([...Array.from(catalogSets.directions), ...evidence.filter((e) => e.entity_type === "direction").map((e) => e.entity_id)]),
    outlets: new Set([...Array.from(catalogSets.outlets), ...evidence.filter((e) => e.entity_type === "outlet").map((e) => e.entity_id)]),
    companies: new Set([...Array.from(catalogSets.companies), ...evidence.filter((e) => e.entity_type === "company").map((e) => e.entity_id)]),
    playbooks: new Set([...Array.from(catalogSets.playbooks), ...evidence.filter((e) => e.entity_type === "playbook").map((e) => e.entity_id)]),
    calendarEvents: new Set([...Array.from(catalogSets.calendarEvents ?? []), ...Array.from(calById.keys())]),
  };
  const shortcuts: Array<{ view: string; entity_id: string; label: string; section_id?: string }> = [];
  const shortcutEids: string[] = [];
  const shortcutEntities: string[] = [];
  const pushShortcut = (view: string, entityId: string, label: string, eid = "", sectionId = "") => {
    const validated = validateToolShortcut(view, entityId, mergedCatalog, { label, sectionId });
    if (!validated) return;
    if (shortcuts.some((s) => s.view === validated.view && s.entity_id === validated.entity_id)) return;
    shortcuts.push(validated);
    if (validated.entity_id) shortcutEntities.push(validated.entity_id);
    if (eid && !shortcutEids.includes(eid)) shortcutEids.push(eid);
  };

  if (validLabIds.length && labEvidence[0]) {
    pushShortcut("labs", validLabIds[0], `查看课题组详情 · ${labEvidence[0].title.slice(0, 18)}`, labEvidence[0].eid);
  }
  if (majorPlan && wantsCredits) {
    pushShortcut("courses", majorPlan.major_id, `打开培养方案 · ${majorPlan.major_name}`);
    pushShortcut("gpa", majorPlan.major_id, "打开 GPA 与学分测算工作室");
  }
  let policyCursor = 0;
  for (const e of evidence) {
    if (e.entity_type === "competition") pushShortcut("competitions", e.entity_id, `查看竞赛详情 · ${e.title.slice(0, 16)}`, e.eid);
    else if (e.entity_type === "policy") {
      const card = policyCards[policyCursor++];
      const tab = card?.policy_tab || "";
      const pview = card?.policy_view || POLICY_VIEW_BY_TAB[tab] || "";
      if (pview && tab) pushShortcut(pview, tab, `直达政策专题 · ${e.title.slice(0, 16)}`, e.eid, card?.policy_section_id || "");
    } else if (e.entity_type === "direction") pushShortcut("directions", e.entity_id, `查看方向百科 · ${e.title.slice(0, 16)}`, e.eid);
    else if (e.entity_type === "outlet") pushShortcut("outlets", e.entity_id, `查看岗位画像 · ${e.title.slice(0, 16)}`, e.eid);
    else if (e.entity_type === "company") pushShortcut("companies", e.entity_id, `查看企业详情 · ${e.title.slice(0, 16)}`, e.eid);
    if (shortcuts.length >= 4) break;
  }

  if (shortcuts.length) {
    proposals.push({
      proposal_id: `act_shortcut_${shortcuts[0].view}_${shortcuts[0].entity_id || "hub"}`,
      kind: "tool_shortcut",
      title: "站内工具直达",
      summary: `已核验 ${shortcuts.length} 个站内白名单跳转入口（仅允许安全视图枚举与目录实体 ID）。`,
      entity_ids: shortcutEntities.slice(0, 8),
      evidence_ids: shortcutEids.slice(0, 6),
      catalog_version: catalogVersion,
      parameters: { shortcuts },
      preview: { shortcuts },
      requires_confirmation: false,
    });
  }

  return proposals.slice(0, 6);
}
