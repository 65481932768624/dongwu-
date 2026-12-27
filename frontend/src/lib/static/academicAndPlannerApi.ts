import type {
  AcademicEvaluateResponse,
  AdvisorChatRequest,
  AdvisorInterviewRequest,
  CourseTreeNode,
  EmailDraftResponse,
  GoalType,
  PlannerResponse,
  TaskItem,
  TransferDiffResult,
} from "@/types/api";
import { moduleCredits, orderCourses } from "../academicCredits";
import { safeStudentText, sanitizeCorrection, type CorrectionPayload } from "../privacy";
import { statedMajor } from "../staticIntent";
import { staticTransferDiff } from "../staticTransfer";
import { chatFromSnapshot } from "./advisorChat";
import { interviewFromSnapshot, openingInterview } from "./advisorInterview";
import {
  buildAdvisorCatalog,
  buildInterviewStepCatalog,
  correctionHistory,
  correctionKey,
  getBootstrapPromise,
  getMonolithSnapshot,
  loadCompetitions,
  loadLabs,
  loadMajorPlan,
  loadTransfer,
  prefetchReportChunks,
} from "./chunks";

function sanitizeText(raw: string): { text: string; clean: boolean } {
  const text = safeStudentText(raw);
  return { text, clean: text === raw };
}

const GOAL_LABELS: Record<GoalType, string> = {
  direct_employment: "直接就业",
  postgrad_exam: "考研深造",
  postgrad_recommend: "保研推免",
  study_abroad: "海外留学",
  civil_service: "考公选调",
  research_lab: "科研进组",
  major_transfer: "转专业准备",
  scholarship: "冲刺奖学金",
  entrepreneurship: "大创与双创",
};

const GRADE_LABELS = ["大一", "大二", "大三", "大四", "大五"];

const GOAL_TEMPLATES: Record<GoalType, [TaskItem["category"], string, string, string, number]> = {
  direct_employment: ["就业实战", "锁定目标细分岗位与大纲", "完成核心项目里程碑与代码沉淀", "刷高频基础题并推进实战模块", 3],
  postgrad_exam: ["课程与绩点", "确认考研初试科目与参考书", "完成一轮专业课章节精读与笔记", "保持数学/英语每日定点训练", 3.5],
  postgrad_recommend: ["课程与绩点", "稳住专业前 15% 绩点并核对推免细则", "整理综测竞赛/科研加分项与四六级", "核心课程每周错题复盘与平时分维护", 3],
  study_abroad: ["课程与绩点", "核对境外升学与交换申请节点", "整理成绩单、语言要求与推荐材料", "完成一组语言练习并跟进申请清单", 3],
  civil_service: ["志愿与双创", "对照选调条件规划入党与学生工作", "梳理行测/申论基础模块与时政积累", "保持每周时政阅读与结构化表达练习", 2.5],
  research_lab: ["科研进组", "筛选 2–3 个苏大目标课题组并补齐前置技能", "精读目标导师 2 篇代表论文并写笔记", "复现一个小型实验或准备礼貌进组自荐信", 3],
  major_transfer: ["课程与绩点", "核对转入学院绩点与笔面试考核大纲", "对照转专业置换表补学核心前置课", "完成目标专业入门编程/学科基础练习", 3],
  scholarship: ["奖学金与综测", "对照国奖/综合奖学金条件拆解绩点与德育目标", "核对志愿汇时长与学院社会实践加分节点", "整理阶段成果与荣誉佐证材料", 2],
  entrepreneurship: ["志愿与双创", "组建跨专业大创团队并联系指导教师", "打磨大创/国创赛项目计划书与最小原型", "推进用户调研或技术原型验证", 2.5],
};

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function calcWeeklyHours(tasks: TaskItem[]): number {
  return (
    Math.round(
      tasks
        .filter((t) => t.horizon === "week" && !t.completed)
        .reduce((acc, t) => acc + t.estimated_hours, 0) * 10,
    ) / 10
  );
}

function buildOverloadWarning(hours: number, available: number): string | null {
  const cap = Math.min(available, 18);
  if (hours <= cap) return null;
  return `本周安排 ${hours} 小时，已超过建议上限 ${cap} 小时。请优先保留专业核心课与近期截止项，其余竞赛或拓展任务可延后至下周，留出充足休息时间防内卷。`;
}

export const staticWorkflowApi = {
  async evaluateAcademic(payload: {
    major_id: string;
    current_semester: number;
    completed_course_ids: string[];
    target_transfer_major_id?: string | null;
  }): Promise<AcademicEvaluateResponse> {
    const plan = await loadMajorPlan(payload.major_id);
    const doneSet = new Set(plan.courses.filter((course) => payload.completed_course_ids.includes(course.course_id)).map((course) => course.course_id));

    const courseNodes: CourseTreeNode[] = orderCourses(plan.courses).map((c) => {
      const missing = c.prerequisites.filter((p) => !doneSet.has(p));
      const status = doneSet.has(c.course_id) ? "completed" : missing.length === 0 ? "unlocked" : "locked_by_prereq";
      return {
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
        course_type: c.course_type ?? "",
        prerequisites: c.prerequisites,
        is_core: c.is_core,
        skills_gained: c.skills_gained,
        status,
        missing_prereqs: status === "completed" ? [] : missing,
      };
    });

    const completedCourses = plan.courses.filter((c) => doneSet.has(c.course_id));
    const completedCredits = Math.round(completedCourses.reduce((s, c) => s + c.credits, 0) * 100) / 100;
    const totalReq = plan.total_credits_required;
    const completionPct = totalReq > 0 ? Math.min(100, Math.round((completedCredits / totalReq) * 1000) / 10) : 0;

    const moduleGaps = moduleCredits(plan, completedCourses);
    const unlockedNext = courseNodes.filter((c) => c.status === "unlocked" && c.recommended_semester <= payload.current_semester + 1);
    const acquiredSkills = Array.from(new Set(completedCourses.flatMap((c) => c.skills_gained)));

    let transferDiff: TransferDiffResult | null = null;
    if (payload.target_transfer_major_id) {
      const [target, candidates] = await Promise.all([loadMajorPlan(payload.target_transfer_major_id), loadTransfer()]);
      transferDiff = staticTransferDiff(plan, target, doneSet, candidates[plan.major_id]?.[target.major_id] ?? []);
    }

    return {
      major_id: plan.major_id,
      has_detailed_dag: plan.has_detailed_dag,
      has_credit_table: Boolean(plan.modules.length && plan.courses.length),
      major_core_skills: plan.major_core_skills ?? [],
      curriculum_highlights: plan.curriculum_highlights ?? [],
      major_name: plan.major_name,
      college: plan.college,
      current_semester: payload.current_semester,
      total_credits_required: totalReq,
      completed_credits: completedCredits,
      completion_pct: completionPct,
      course_nodes: courseNodes,
      module_gaps: moduleGaps,
      unlocked_next_courses: unlockedNext,
      acquired_skills: acquiredSkills,
      transfer_diff: transferDiff,
      provenance: {
        source_url: plan.source_url,
        collected_at: plan.collected_at,
        confidence_status: plan.confidence_status,
        stale_warning: plan.stale_warning,
      },
    };
  },

  async draftLabEmail(payload: {
    lab_id: string;
    student_major: string;
    student_grade: number;
    student_skills: string[];
    completed_courses: string[];
    student_note?: string;
  }): Promise<EmailDraftResponse> {
    const lab = (await loadLabs()).find((l) => l.lab_id === payload.lab_id);
    if (!lab) throw new Error("未找到指定课题组");
    const clean = (value: string) => safeStudentText(value);
    const grade = GRADE_LABELS[payload.student_grade - 1] ?? "本科";
    const preparation = [
      payload.completed_courses.length ? "已修课程包括" + payload.completed_courses.slice(0, 6).map(clean).join("、") : "",
      payload.student_skills.length ? "目前接触过" + payload.student_skills.slice(0, 6).map(clean).join("、") : "",
    ].filter(Boolean);
    const studentMajor = clean(payload.student_major);
    const directions = lab.research_directions.slice(0, 3).join("、");
    const greeting = lab.advisor_name === "未检索到公开信息" ? "课题组老师，您好！" : lab.advisor_name + "老师，您好！";
    const interest = directions
      ? `我对课题组在${directions}方向的研究很感兴趣，想了解本科生可以从哪些基础任务开始。`
      : "我想了解课题组目前的研究方向，以及本科生可以参与的基础训练。";
    const background = preparation.length ? preparation.join("；") + "。" : "我愿意先按建议补齐相关基础。";
    const subject = `${grade}${studentMajor}本科生科研学习自荐`;
    const body =
      `${greeting}\n\n我是${studentMajor}专业${grade}学生。${interest}\n\n${background}` +
      "如果课题组有适合本科生的训练机会，我愿意从文献阅读、基础复现或老师建议的入门任务做起。" +
      "若您方便，想请教近期可以优先准备哪些内容。\n\n感谢您抽空阅读，祝工作顺利！\n\n学生：[姓名]";
    const checklist = [
      "核对课程、技能与项目描述，保留可以说明或展示的内容。",
      "署上真实姓名和方便接收回复的校内联系邮箱，按需附一页简历。",
    ];
    if (payload.student_note) checklist.push("从自己的备注中挑选一项与研究方向相关的经历，补充可核验的细节。");
    if (lab.public_email === "未检索到公开信息") checklist.push("请通过学院官网的师资或课题组页面查询公开联系渠道。");
    return {
      lab_id: lab.lab_id,
      advisor_name: lab.advisor_name,
      public_email: lab.public_email,
      subject: clean(subject),
      body: clean(body),
      checklist: checklist.map(clean),
      guardrail_passed: [
        payload.student_major,
        payload.student_note ?? "",
        ...payload.completed_courses,
        ...payload.student_skills,
        subject,
        body,
        ...checklist,
      ].every((value) => clean(value) === value),
    };
  },

  async generatePlan(payload: {
    major_id: string;
    grade: number;
    goals: GoalType[];
    current_skills: string[];
    weekly_available_hours: number;
    target_lab_id?: string | null;
    target_comp_ids?: string[];
    target_outlet_id?: string | null;
    custom_note?: string;
    model_name?: string;
  }): Promise<PlannerResponse> {
    const [major, competitions] = await Promise.all([loadMajorPlan(payload.major_id), loadCompetitions()]);
    const gradeLabel = GRADE_LABELS[(payload.grade || 1) - 1] || "大一";
    const goals: GoalType[] = payload.goals.length ? payload.goals : ["postgrad_recommend", "research_lab"];
    const tasks: TaskItem[] = [
      {
        task_id: makeId("t"),
        horizon: "semester",
        title: `核对${major.major_name}培养方案与本学期核心学分目标`,
        category: "课程与绩点",
        estimated_hours: 3,
        deadline_hint: "本学期第 2 周前",
        detail: "确认先修依赖链，避免选课断层影响后续高阶课与推免绩点。",
        completed: false,
      },
      {
        task_id: makeId("t"),
        horizon: "week",
        title: "每周核心课复盘与平时作业保底",
        category: "课程与绩点",
        estimated_hours: 3,
        deadline_hint: "每周日晚",
        detail: "优先稳住专业核心课与数学/英语基础课绩点。",
        completed: false,
      },
    ];

    for (const g of goals.slice(0, 4)) {
      const [cat, semTitle, monTitle, wkTitle, hrs] = GOAL_TEMPLATES[g];
      tasks.push(
        { task_id: makeId("t"), horizon: "semester", title: semTitle, category: cat, estimated_hours: hrs, deadline_hint: "本学期内", detail: `围绕「${GOAL_LABELS[g]}」推进阶段性成果。`, completed: false },
        { task_id: makeId("t"), horizon: "month", title: monTitle, category: cat, estimated_hours: hrs, deadline_hint: "本月内", detail: `围绕「${GOAL_LABELS[g]}」完成月度检查点。`, completed: false },
        { task_id: makeId("t"), horizon: "week", title: wkTitle, category: cat, estimated_hours: hrs, deadline_hint: "本周内", detail: `围绕「${GOAL_LABELS[g]}」落实本周行动。`, completed: false },
      );
    }

    if (payload.target_comp_ids?.length) {
      const compNames = payload.target_comp_ids
        .map((id) => competitions.find((c) => c.comp_id === id)?.name)
        .filter(Boolean)
        .join("、");
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: `推进竞赛准备：${compNames || "白名单核心赛"}`,
        category: "竞赛冲刺",
        estimated_hours: 3,
        deadline_hint: "本周内",
        detail: "核对报名时间节点、组队分工并完成首个模拟题/原型小里程碑。",
        completed: false,
      });
    }

    const noteInfo = sanitizeText(payload.custom_note || "");
    const wkHours = calcWeeklyHours(tasks);
    return {
      plan_id: makeId("plan"),
      summary: `${major.major_name} · ${gradeLabel} · ${goals.map((g) => GOAL_LABELS[g]).join(" / ")}`,
      weekly_planned_hours: wkHours,
      overload_warning: buildOverloadWarning(wkHours, payload.weekly_available_hours),
      tasks,
      advisor_reply: `已为你生成「${major.major_name} ${gradeLabel}」学期/月/周三层行动计划（离线演示引擎）。你可以直接点击下方快捷指令或输入自然语言动态调整节奏。`,
      model_used: payload.model_name || "offline-deterministic-v2",
      guardrail_passed: noteInfo.clean,
    };
  },

  async adjustPlan(payload: {
    plan_id: string;
    current_tasks: TaskItem[];
    instruction: string;
    weekly_available_hours: number;
    model_name?: string;
  }): Promise<PlannerResponse> {
    const cleaned = sanitizeText(payload.instruction);
    const instr = cleaned.text;
    const tasks = payload.current_tasks.map((t) => ({ ...t }));
    const notes: string[] = [];

    if (/往后|推迟|延后|挪/.test(instr) && /竞赛|比赛/.test(instr)) {
      let moved = 0;
      for (const t of tasks) {
        if (t.category === "竞赛冲刺" && t.horizon === "week") {
          t.horizon = "month";
          t.deadline_hint = "延后至期中/考试后重新确认";
          moved++;
        }
      }
      notes.push(moved ? `已将 ${moved} 项本周竞赛任务顺延至月度计划` : "已为当前竞赛安排预留顺延缓冲窗口");
    }
    if (/入党/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: "撰写并提交入党申请书（大一关键节点）",
        category: "志愿与双创",
        estimated_hours: 1.5,
        deadline_hint: "本周内提交学院团支部/党支部",
        detail: "对照江苏选调与校内推优要求，尽早递交入党申请书并跟进团推优。",
        completed: false,
      });
      notes.push("已新增「入党申请准备」本周任务");
    }
    if (/志愿/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: "核对志愿汇时长并报名校内志愿活动",
        category: "志愿与双创",
        estimated_hours: 1.5,
        deadline_hint: "本周末前",
        detail: "结合苏大综测德育分与星级志愿者参考线，合理规划志愿时长（避免盲目堆砌）。",
        completed: false,
      });
      notes.push("已新增「志愿服务与时长记录」本周任务");
    }
    if (/减负|防内卷|不超过\s*(\d+)/.test(instr)) {
      const m = instr.match(/不超过\s*(\d+)/);
      const targetCap = m ? Number(m[1]) : Math.min(payload.weekly_available_hours, 10);
      for (const t of tasks) {
        if (t.horizon === "week" && calcWeeklyHours(tasks) > targetCap && t.category !== "课程与绩点") {
          t.horizon = "month";
          t.deadline_hint = "减负移至本月弹性完成";
        }
      }
      notes.push(`已按防内卷目标将本周课外负荷压缩至 ${targetCap} 小时以内`);
    }
    if (/英语|四级|六级|论文/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: /论文/.test(instr) ? "精读 1 篇目标导师近两年代表论文" : "英语四六级模拟题词汇与听力训练",
        category: /论文/.test(instr) ? "科研进组" : "课程与绩点",
        estimated_hours: 2,
        deadline_hint: "本周内",
        detail: "结合保研外语门槛或进组科研起步要求稳步积累。",
        completed: false,
      });
      notes.push("已按你的指令补充专项周任务");
    }

    if (!notes.length) {
      notes.push(`已记录你的调整意图「${instr}」，并重新核算本周负荷。`);
    }

    const wkHours = calcWeeklyHours(tasks);
    return {
      plan_id: payload.plan_id,
      summary: "已按自然语言指令动态更新三层行动计划",
      weekly_planned_hours: wkHours,
      overload_warning: buildOverloadWarning(wkHours, payload.weekly_available_hours),
      tasks,
      advisor_reply: notes.join("；") + "。",
      model_used: payload.model_name || "offline-deterministic-v2",
      guardrail_passed: cleaned.clean,
    };
  },

  async advisorChat(payload: AdvisorChatRequest) {
    const data = await buildAdvisorCatalog(payload.major_id);
    const stated =
      statedMajor(payload.message, data) ??
      statedMajor(payload.history?.filter((row) => row.role === "user").reverse().map((row) => row.content).join("\n") ?? "", data) ??
      (!data.major_plans[payload.major_id] && statedMajor(payload.profile_context ?? "", data, true));
    if (stated && !data.major_plans[stated.major_id]) data.major_plans[stated.major_id] = await loadMajorPlan(stated.major_id);
    return chatFromSnapshot(data, payload);
  },

  async advisorInterview(payload: AdvisorInterviewRequest = {}) {
    const monolith = getMonolithSnapshot();
    const majorId = payload.intake?.major_id ?? undefined;
    const hasInput = Boolean(payload.user_input?.trim());
    if (!monolith && !hasInput && !payload.generate_now && (!payload.intake || payload.intake.step === 1)) {
      return openingInterview(payload);
    }
    const isFinal = Boolean(
      payload.generate_now || payload.intake?.step === 6 || (payload.protocol_version === 4 && payload.intake?.step === 4),
    );
    if (!monolith && !isFinal) {
      const light = await buildInterviewStepCatalog();
      const stepReply = interviewFromSnapshot(light, payload);
      if (!stepReply.completed) {
        prefetchReportChunks();
        return stepReply;
      }
    }
    const data = await buildAdvisorCatalog(majorId);
    if (isFinal) {
      const stated = statedMajor(payload.user_input ?? "", data, true) ?? statedMajor(payload.intake?.major_name ?? "", data, true);
      if (stated && !data.major_plans[stated.major_id]) data.major_plans[stated.major_id] = await loadMajorPlan(stated.major_id);
    }
    return interviewFromSnapshot(data, payload);
  },

  async submitCorrection(payload: CorrectionPayload) {
    const boot = await getBootstrapPromise()?.catch(() => undefined);
    const majorNames = new Set(boot?.majors_catalog.majors.map((row) => row.major_name));
    const { fields, passed, invalidUrl } = sanitizeCorrection(payload, majorNames);
    if (invalidUrl || !fields.target_id || !fields.issue_description) {
      return { ticket_id: "", status: "invalid", message: "请检查条目、描述与 HTTP 或 HTTPS 来源链接。", guardrail_passed: false };
    }
    const ticket = makeId("demo_corr");
    try {
      const storage = window.localStorage;
      const next = correctionHistory(storage, majorNames).slice(-19);
      next.push({ ticket_id: ticket, ...fields, saved_at: new Date().toISOString() });
      storage.setItem(correctionKey, JSON.stringify(next));
    } catch {
      return { ticket_id: "", status: "storage_failed", message: "浏览器未能保存反馈。请保留输入，启用本地存储后重试。", guardrail_passed: passed };
    }
    return {
      ticket_id: ticket,
      status: "recorded",
      message: "静态演示版已将反馈保存到本机浏览器。",
      guardrail_passed: passed,
    };
  },
};
