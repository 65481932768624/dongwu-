import type {
  AcademicEvaluateResponse,
  AdvisorChatRequest,
  CounselorOverviewResponse,
  CourseTreeNode,
  EmailDraftResponse,
  GoalType,
  MajorSummary,
  ModuleGapItem,
  PlannerResponse,
  PoliciesBundle,
  TaskItem,
  TransferDiffResult,
  WhitelistCatalogMeta,
} from "@/types/api";

import { safeStudentText } from "./privacy";
import { chatFromSnapshot, directionDetail, filterDirections, searchKey, type AdvisorCatalog } from "./staticAdvisor";

interface DemoSnapshot extends AdvisorCatalog {
  health: { status: string; llm_mode: string; models: string[] };
  majors: MajorSummary[];
  whitelist_84: WhitelistCatalogMeta;
  policies: PoliciesBundle;
  counselor: CounselorOverviewResponse;
}

let cachedPromise: Promise<DemoSnapshot> | null = null;

async function loadSnapshot(): Promise<DemoSnapshot> {
  if (!cachedPromise) {
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
    cachedPromise = fetch(`${base}/demo-snapshot.json`, { cache: "no-store" }).then(async (res) => {
      if (!res.ok) throw new Error("无法加载静态演示快照数据");
      const parsed = (await res.json()) as DemoSnapshot;
      if (!parsed || !parsed.directions?.directions?.length || !parsed.advisor) {
        throw new Error("静态演示快照版本不完整，请刷新重试");
      }
      return parsed;
    }).catch((error: unknown) => {
      cachedPromise = null;
      throw error;
    });
  }
  return cachedPromise;
}

function sanitizeText(raw: string): { text: string; clean: boolean } {
  const text = safeStudentText(raw);
  return { text, clean: text === raw };
}

function matchesMajor(related: string[], id: string, name = id) {
  const allowed = new Set([searchKey(id), searchKey(name), "全学科", "全专业", "不限"]);
  return !id || related.some((field) => field.trim() && allowed.has(searchKey(field)));
}

function normalizeName(name: string): string {
  return name.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").toLowerCase();
}

const GOAL_LABELS: Record<GoalType, string> = {
  direct_employment: "直接就业",
  postgrad_exam: "考研深造",
  postgrad_recommend: "保研推免",
  civil_service: "考公选调",
  research_lab: "科研进组",
  major_transfer: "转专业准备",
  scholarship: "冲刺奖学金",
  entrepreneurship: "大创与双创",
};

const GRADE_LABELS = ["大一", "大二", "大三", "大四"];

const GOAL_TEMPLATES: Record<GoalType, [TaskItem["category"], string, string, string, number]> = {
  direct_employment: ["就业实战", "锁定目标细分岗位与大纲", "完成核心项目里程碑与代码沉淀", "刷高频基础题并推进实战模块", 3],
  postgrad_exam: ["课程与绩点", "确认考研初试科目与参考书", "完成一轮专业课章节精读与笔记", "保持数学/英语每日定点训练", 3.5],
  postgrad_recommend: ["课程与绩点", "稳住专业前 15% 绩点并核对推免细则", "整理综测竞赛/科研加分项与四六级", "核心课程每周错题复盘与平时分维护", 3],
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
  return Math.round(
    tasks.filter((t) => t.horizon === "week" && !t.completed).reduce((acc, t) => acc + t.estimated_hours, 0) * 10
  ) / 10;
}

function buildOverloadWarning(hours: number, available: number): string | null {
  const cap = Math.min(available, 18);
  if (hours <= cap) return null;
  return `本周安排 ${hours} 小时，已超过建议上限 ${cap} 小时。请优先保留专业核心课与近期截止项，其余竞赛或拓展任务可延后至下周，留出充足休息时间防内卷。`;
}

export const staticDemoApi = {
  async health() {
    return (await loadSnapshot()).health;
  },

  async listMajors() {
    return (await loadSnapshot()).majors;
  },

  async getMajorPlan(majorId: string) {
    const snap = await loadSnapshot();
    const plan = snap.major_plans[majorId];
    if (!plan) throw new Error("未找到该专业培养方案");
    return plan;
  },

  async evaluateAcademic(payload: {
    major_id: string;
    current_semester: number;
    completed_course_ids: string[];
    target_transfer_major_id?: string | null;
  }): Promise<AcademicEvaluateResponse> {
    const snap = await loadSnapshot();
    const plan = snap.major_plans[payload.major_id];
    if (!plan) throw new Error("未找到该专业培养方案");
    const doneSet = new Set(payload.completed_course_ids);
    const idToName = new Map(plan.courses.map((c) => [c.course_id, c.name]));

    const courseNodes: CourseTreeNode[] = plan.courses.map((c) => {
      const missing = c.prerequisites.filter((p) => !doneSet.has(p));
      const status = doneSet.has(c.course_id)
        ? "completed"
        : missing.length === 0
          ? "unlocked"
          : "locked_by_prereq";
      return {
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
        prerequisites: c.prerequisites,
        is_core: c.is_core,
        skills_gained: c.skills_gained,
        status,
        missing_prereqs: missing.map((p) => idToName.get(p) || p),
      };
    });

    const completedCourses = plan.courses.filter((c) => doneSet.has(c.course_id));
    const completedCredits = Math.round(completedCourses.reduce((s, c) => s + c.credits, 0) * 10) / 10;
    const totalReq = plan.total_credits_required || 160;
    const completionPct = Math.min(100, Math.round((completedCredits / totalReq) * 1000) / 10);

    const moduleGaps: ModuleGapItem[] = plan.modules.map((m) => {
      const mDone = completedCourses
        .filter((c) => c.module === m.module_name || m.module_name.includes(c.module) || c.module.includes(m.module_name))
        .reduce((s, c) => s + c.credits, 0);
      const req = m.required_credits || 0;
      const rem = Math.max(0, Math.round((req - mDone) * 10) / 10);
      return {
        module_name: m.module_name,
        required_credits: req,
        completed_credits: Math.round(mDone * 10) / 10,
        remaining_credits: rem,
        completion_pct: req > 0 ? Math.min(100, Math.round((mDone / req) * 1000) / 10) : 100,
      };
    });

    const unlockedNext = courseNodes
      .filter((c) => c.status === "unlocked" && c.recommended_semester <= payload.current_semester + 1)
      .slice(0, 12);
    const acquiredSkills = Array.from(new Set(completedCourses.flatMap((c) => c.skills_gained)));

    let transferDiff: TransferDiffResult | null = null;
    if (payload.target_transfer_major_id && snap.major_plans[payload.target_transfer_major_id]) {
      const target = snap.major_plans[payload.target_transfer_major_id];
      const doneNorms = new Set(completedCourses.map((c) => normalizeName(c.name)));
      const recognized: string[] = [];
      let recCredits = 0;
      const makeup: string[] = [];
      let makeCredits = 0;
      for (const tc of target.courses) {
        const tn = normalizeName(tc.name);
        const matched =
          doneNorms.has(tn) ||
          Array.from(doneNorms).some((dn) => dn.length >= 3 && (dn.includes(tn) || tn.includes(dn)));
        if (matched) {
          recognized.push(tc.name);
          recCredits += tc.credits;
        } else if (tc.is_core && tc.recommended_semester <= payload.current_semester + 1) {
          makeup.push(tc.name);
          makeCredits += tc.credits;
        }
      }
      transferDiff = {
        target_major_id: target.major_id,
        target_major_name: target.major_name,
        gpa_requirement: target.transfer_rules?.gpa_requirement || "全部应修课程绩点达 1.0 及以上，具体以当年学院接收细则为准",
        assessment_method: target.transfer_rules?.assessment_method || "笔试 + 面试综合考核（以目标学院最新通知为准）",
        recognized_courses: recognized,
        recognized_credits: Math.round(recCredits * 10) / 10,
        required_makeup_courses: makeup.slice(0, 10),
        makeup_credits: Math.round(makeCredits * 10) / 10,
        tips: target.transfer_rules?.tips || ["转入前务必核对苏州大学教务处当年转专业实施办法与目标学院笔面试要求。"],
      };
    }

    return {
      major_id: plan.major_id,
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

  async listLabs(params?: { college?: string; major_id?: string; skill?: string; q?: string }) {
    const data = await loadSnapshot();
    const majorId = params?.major_id ?? "";
    const major = data.major_plans[majorId];
    const skill = searchKey(params?.skill ?? "");
    const skillTerms = data.advisor.lab_skill_aliases[skill] ?? [skill];
    const q = searchKey(params?.q ?? "");
    const college = searchKey(params?.college ?? "");
    return data.labs.filter((lab) =>
      searchKey(lab.college).includes(college) &&
      (matchesMajor(lab.related_majors, majorId, major?.major_name)
        || (major && !lab.related_majors.length && searchKey(major.college).includes(searchKey(lab.college)))) &&
      skillTerms.some((term) => [...lab.required_skills.core_tech, ...lab.required_skills.nice_to_have, ...lab.research_directions]
        .some((field) => searchKey(field).includes(term)) || !term) &&
      [lab.lab_name, lab.advisor_name, lab.college, lab.advisor_title, ...lab.research_directions, ...lab.achievements]
        .some((field) => searchKey(field).includes(q)));
  },

  async draftLabEmail(payload: {
    lab_id: string;
    student_major: string;
    student_grade: number;
    student_skills: string[];
    completed_courses: string[];
    student_note?: string;
  }): Promise<EmailDraftResponse> {
    const lab = (await loadSnapshot()).labs.find((l) => l.lab_id === payload.lab_id);
    if (!lab) throw new Error("未找到指定课题组");
    const gradeLabel = GRADE_LABELS[(payload.student_grade || 1) - 1] || "本科";
    const coursesStr = payload.completed_courses.slice(0, 6).join("、") || "基础通识与专业入门课程";
    const skillsStr = payload.student_skills.slice(0, 6).join("、") || lab.required_skills.core_tech.slice(0, 3).join("、");
    const noteResult = payload.student_note ? sanitizeText(payload.student_note) : { text: "", clean: true };
    const noteClean = noteResult.text;
    const dir = lab.research_directions[0] || "相关前沿研究方向";

    return {
      lab_id: lab.lab_id,
      advisor_name: lab.advisor_name,
      public_email: lab.public_email,
      subject: `【本科生科研学习请教】${payload.student_major}${gradeLabel}学生申请了解${lab.lab_name}`,
      body:
        `尊敬的${lab.advisor_name}老师：\n\n` +
        `您好！我是苏州大学${payload.student_major}专业的${gradeLabel}本科生。近期通过学院官网了解到您领衔的${lab.lab_name}在「${dir}」方向的研究成果，非常希望能有机会参与课题组的日常学习或本科生科研训练。\n\n` +
        `目前我已修读：${coursesStr}；已初步接触或正在强化：${skillsStr}。` +
        (noteClean ? `\n补充说明：${noteClean}` : "") +
        `\n\n如蒙您百忙之中回复指导，或告知我现阶段应优先阅读的文献/补齐的前置基础，我将万分感激！随信可附个人成绩单与课程项目简介。\n\n` +
        `此致\n敬礼！\n苏州大学${payload.student_major}专业本科生`,
      checklist: [
        lab.public_email === "未检索到公开信息"
          ? "该导师公开邮箱未检索到，请先前往学院官网师资主页核对办公邮箱后再发送。"
          : `已填入学院官网公开办公邮箱（${lab.public_email}），发送前请再次核对官网最新信息。`,
        "务必使用个人 @stu.suda.edu.cn 校园邮箱发送，附件命名规范为「年级-专业-姓名-成绩单与项目简介.pdf」。",
        "建议精读导师近两年 1–2 篇代表论文后再发出，信中用 2 句话写清你的具体兴趣点。",
      ],
      guardrail_passed: noteResult.clean,
    };
  },

  async listOutlets(params?: { major_id?: string; category?: string; q?: string }) {
    const outlets = (await loadSnapshot()).outlets;
    const filtered = outlets.filter((o) => {
      if (params?.major_id && !o.related_majors.includes(params.major_id)) return false;
      if (params?.category && o.category !== params.category) return false;
      if (params?.q) {
        const q = params.q.toLowerCase();
        const hay = [o.title, o.category, o.role_summary, ...o.must_have_skills, ...o.jd_core_requirements]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (params?.q) {
      const q = params.q.toLowerCase();
      filtered.sort((a, b) => Number(b.title.toLowerCase().includes(q)) - Number(a.title.toLowerCase().includes(q)));
    }
    return filtered;
  },

  async listCompetitions(params?: { tier?: string; major_id?: string; q?: string }) {
    const data = await loadSnapshot();
    const majorId = params?.major_id ?? "";
    const q = searchKey(params?.q ?? "");
    return data.competitions.filter((item) => (!params?.tier || searchKey(item.tier) === searchKey(params.tier)) &&
      matchesMajor(item.related_majors, majorId, data.major_plans[majorId]?.major_name) &&
      [item.name, item.tier_label, item.organizer, ...item.required_skills, item.suda_prep_tips]
        .some((field) => searchKey(field).includes(q)));
  },

  async getWhitelist84() {
    return (await loadSnapshot()).whitelist_84;
  },

  async getPolicies() {
    return (await loadSnapshot()).policies;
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
    const snap = await loadSnapshot();
    const major = snap.major_plans[payload.major_id] || Object.values(snap.major_plans)[0];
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
        { task_id: makeId("t"), horizon: "week", title: wkTitle, category: cat, estimated_hours: hrs, deadline_hint: "本周内", detail: `围绕「${GOAL_LABELS[g]}」落实本周行动。`, completed: false }
      );
    }

    if (payload.target_comp_ids?.length) {
      const compNames = payload.target_comp_ids
        .map((id) => snap.competitions.find((c) => c.comp_id === id)?.name)
        .filter(Boolean)
        .join("、");
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: `推进竞赛准备：${compNames || "白名单核心赛"}`,
        category: "竞赛冲刺",
        estimated_hours: 3,
        deadline_hint: "本周内",
        detail: "核对报名时间节点、组队分工并完成首个真题/原型小里程碑。",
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
        title: /论文/.test(instr) ? "精读 1 篇目标导师近两年代表论文" : "英语四六级真题词汇与听力训练",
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

  async listDirections(params?: { domain_group?: string; q?: string }) {
    return filterDirections(await loadSnapshot(), params?.domain_group, params?.q);
  },

  async getDirectionDetail(id: string) {
    return directionDetail(await loadSnapshot(), id);
  },

  async advisorChat(payload: AdvisorChatRequest) {
    return chatFromSnapshot(await loadSnapshot(), payload);
  },

  async submitCorrection(payload: {
    target_type: string;
    target_id: string;
    issue_description: string;
    suggested_source_url?: string;
  }) {
    const cleaned = sanitizeText(payload.issue_description);
    const ticket = makeId("demo_corr");
    if (typeof window !== "undefined") {
      try {
        const key = "soopath_static_corrections";
        const prev = JSON.parse(window.localStorage.getItem(key) || "[]");
        const next = Array.isArray(prev) ? prev.slice(-19) : [];
        next.push({ ticket_id: ticket, ...payload, issue_description: cleaned.text, saved_at: new Date().toISOString() });
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors in demo mode
      }
    }
    return {
      ticket_id: ticket,
      status: "recorded",
      message: "当前为静态演示版，反馈已暂存至本机浏览器（未发送至远端服务器）；本地运行后端后将自动落盘记录。",
      guardrail_passed: cleaned.clean,
    };
  },

  async getCounselorOverview() {
    return (await loadSnapshot()).counselor;
  },
};
