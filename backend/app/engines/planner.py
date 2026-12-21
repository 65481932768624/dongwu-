import re
from uuid import uuid4

from ..data_loader import DataSnapshot
from ..schemas import PlannerAdjustRequest, PlannerGenerateRequest, PlannerResponse, TaskItem
from .recommender import GOAL_LABELS, GRADE_LABELS, outlet_required_skills, skill_matches

COURSEWORK = "课程与绩点"
RESEARCH = "科研进组"
COMPETITION = "竞赛冲刺"
EMPLOYMENT = "就业实战"
SCHOLARSHIP = "奖学金与综测"
ENTREPRENEURSHIP = "志愿与双创"

GOAL_TASKS = {
    "postgrad_recommend": (COURSEWORK, "核对学院推免细则与学分绩点目标", "建立课程成绩和证明材料清单", "复盘重点课程与错题", 4),
    "postgrad_exam": (COURSEWORK, "确定考研院校范围与考试科目", "完成一组基础真题并诊断薄弱章节", "复习考研英语与专业课基础", 5),
    "civil_service": (EMPLOYMENT, "梳理国考、省考与选调报考条件", "选两个公开岗位对照专业及资格条件", "完成一组行测试题并复盘", 3),
    "research_lab": (RESEARCH, "确定研究方向和可展示的入门成果", "阅读组内公开资料并完成一份复现笔记", "做一次文献阅读或基础实验", 3),
    "direct_employment": (EMPLOYMENT, "完成与岗位方向对应的项目或实习准备", "根据公开岗位要求打磨一份项目作品", "完善简历并练习项目讲解", 4),
    "scholarship": (SCHOLARSHIP, "核对奖学金与综测细则、建立佐证目录", "补齐课程成绩、活动与志愿佐证", "整理本周活动证明并核对申报节点", 2),
    "entrepreneurship": (ENTREPRENEURSHIP, "围绕真实需求完成双创项目验证", "做一次用户访谈并拆分团队分工", "打磨一个大创原型或参加合适的志愿活动", 3),
    "major_transfer": (COURSEWORK, "核对目标专业转入要求与补修影响", "对照两个培养方案整理课程置换材料", "练习目标专业的一项基础考核内容", 3),
    "study_abroad": (COURSEWORK, "核对境外升学与交换申请节点", "整理成绩单、语言要求与推荐材料", "完成一组语言练习并跟进申请清单", 3),
}
HORIZON_DEADLINES = {"semester": "本学期结束前", "month": "未来四周内", "week": "本周内"}
POSTPONE = re.compile(r"往后[推挪移]|推迟|后移|延后|延迟|挪到|移到|延期|缓一缓|延至|挪后")
DURATION = r"[一二两三四五六七八九十\d]+\s*(?:天|周|星期|个月)"
ADDITIONS = (
    (r"入党", COURSEWORK, "入党申请准备", "向学院党团组织核对申请条件和流程，列出大一可准备的材料。"),
    (r"志愿时长|志愿服务", ENTREPRENEURSHIP, "志愿服务与时长记录", "查询近期志愿岗位，核对报名和时长认定方式。"),
    (r"四六级|四级|六级|CET[- ]?[46]|英语", COURSEWORK, "英语四六级练习", "做一组听力或阅读练习，并归纳易错题。"),
    (r"论文阅读|读论文|看论文|文献阅读|科研文献|读文献|阅读(?:一篇)?论文", RESEARCH,
     "论文阅读与笔记", "阅读一篇与目标方向相关的论文，记录问题、方法和可复现线索。"),
    (r"大创|创业", ENTREPRENEURSHIP, "大创与创业项目准备", "核对大创申报通知，写下项目问题、初步设想和分工。"),
    (r"奖学金|综测", SCHOLARSHIP, "奖学金与综测材料整理", "核对学院评审细则，归档课程成绩与活动佐证。"),
)


class UnknownPlanTarget(ValueError):
    pass


def new_task(horizon, category, title: str, hours: float, detail: str = "") -> TaskItem:
    return TaskItem(task_id=uuid4().hex, horizon=horizon, title=title, category=category, estimated_hours=hours,
                    deadline_hint=HORIZON_DEADLINES[horizon], detail=detail)


def weekly_hours(tasks: list[TaskItem]) -> float:
    return round(sum(task.estimated_hours for task in tasks if task.horizon == "week" and not task.completed), 2)


def make_response(plan_id: str, summary: str, tasks: list[TaskItem], available: float, reply: str) -> PlannerResponse:
    hours = weekly_hours(tasks)
    cap = min(available, 18)
    warning = None
    if hours > cap:
        optional = next((task.title for task in tasks if task.horizon == "week" and not task.completed
                         and task.category in (COMPETITION, ENTREPRENEURSHIP, EMPLOYMENT)), "一项可延后的准备任务")
        warning = (f"本周安排 {hours:g} 小时，建议控制在 {cap:g} 小时内。先保留课程和临近截止事项，"
                   f"把「{optional}」移到后续周，留出约 {hours - cap:g} 小时用于休息和临时安排。")
    return PlannerResponse(plan_id=plan_id, summary=summary, weekly_planned_hours=hours,
                           overload_warning=warning, tasks=tasks, advisor_reply=reply)


def generate_plan(request: PlannerGenerateRequest, data: DataSnapshot) -> PlannerResponse:
    major = data.majors[request.major_id]
    grade = GRADE_LABELS[request.grade - 1]
    goals = list(dict.fromkeys(request.goals))
    coursework = [course.name for course in major.courses if course.is_core
                  and 2 * request.grade - 1 <= course.recommended_semester <= 2 * request.grade]
    focus = "、".join(coursework[:3]) or "本学期在修课程"
    grade_detail = ("优先打牢基础，先完成一个可展示的小成果。", "结合专业核心课选择一个持续投入的方向。",
                    "倒排申请、考试或实习节点，预留材料准备时间。", "优先保障毕业要求，核对申请与交付截止时间。",
                    "核对毕业与实践学分，把毕业审核及升学就业材料排入日程。")
    tasks = [new_task("semester", COURSEWORK, "核对培养方案和学期学分目标", 3, grade_detail[request.grade - 1]),
             new_task("month", COURSEWORK, "完成一次核心课学习复盘", 3, f"围绕{focus}整理学习笔记。"),
             new_task("week", COURSEWORK, "预留在修课程复习时间", 3, f"从{focus}中选最需巩固的一门。")]
    lab = next((item for item in data.labs if item.lab_id == request.target_lab_id), None)
    outlet = next((item for item in data.outlets if item.outlet_id == request.target_outlet_id), None)
    selected_comps = [item for item in data.competitions if item.comp_id in request.target_comp_ids]
    if request.target_lab_id is not None and lab is None:
        raise UnknownPlanTarget("未找到计划指定的课题组。")
    if request.target_outlet_id is not None and outlet is None:
        raise UnknownPlanTarget("未找到计划指定的就业方向。")
    if set(request.target_comp_ids) - {item.comp_id for item in selected_comps}:
        raise UnknownPlanTarget("未找到计划指定的部分或全部赛事。")
    if lab and "research_lab" not in goals:
        goals.append("research_lab")
    if outlet and "direct_employment" not in goals:
        goals.append("direct_employment")
    for goal in goals:
        category, semester, month, week, hours = GOAL_TASKS[goal]
        detail = grade_detail[request.grade - 1]
        if goal == "research_lab" and lab:
            gap = [skill for skill in lab.required_skills.core_tech if not skill_matches(skill, request.current_skills)]
            detail = f"参考{lab.lab_name}公开资料。" + (f"优先补齐{gap[0]}。" if gap else "整理已有训练成果。")
        if goal == "direct_employment" and outlet:
            gap = [skill for skill in outlet_required_skills(outlet) if not skill_matches(skill, request.current_skills)]
            detail = f"对照「{outlet.title}」的岗位要求。" + (f"先练习{gap[0]}。" if gap else "用项目展示已有技能。")
        tasks.extend((new_task("semester", category, semester, hours, detail),
                      new_task("month", category, month, hours, detail),
                      new_task("week", category, week, hours, detail)))
    if selected_comps or {"postgrad_recommend", "entrepreneurship", "direct_employment"} & set(goals):
        names = "、".join(item.name for item in selected_comps) or "一项与专业和年级适配的竞赛"
        tasks.extend((new_task("semester", COMPETITION, "确定竞赛主线并预留校赛时间", 3, names),
                      new_task("month", COMPETITION, "确认队友分工和第一版作品", 3, names),
                      new_task("week", COMPETITION, "核对竞赛通知并完成首个小里程碑", 3, names)))
    reply = f"先在本周完成一项{focus}相关的学习复盘，再为主要目标选一个可验收的小成果。"
    if request.custom_note:
        tasks, changes = apply_instruction(tasks, request.custom_note, request.weekly_available_hours)
        if changes:
            reply = "；".join(changes) + "。"
    goal_summary = "、".join(GOAL_LABELS[goal] for goal in goals) or "专业基础"
    tasks.sort(key=lambda task: ("semester", "month", "week").index(task.horizon))
    return make_response(uuid4().hex, f"{major.major_name} · {grade} · {goal_summary}",
                         tasks, request.weekly_available_hours, reply)


def apply_instruction(current: list[TaskItem], instruction: str, available: float) -> tuple[list[TaskItem], list[str]]:
    tasks = [task.model_copy() for task in current]
    changes = []
    starting_hours = weekly_hours(tasks)
    exam = bool(re.search(r"期[末中]", instruction))
    postpone = POSTPONE.search(instruction)
    if "竞赛" in instruction and postpone:
        clause = re.split(r"[，。；!?！？;,\n]", instruction[postpone.end():], maxsplit=1)[0].strip()
        semester = "下学期" in clause
        timing = re.search(rf"下周|下个?月|{DURATION}后|\d{{1,2}}月(?:\d{{1,2}}[日号])?", clause)
        duration = re.match(DURATION, clause)
        deadline = "未来四周内另选时间"
        if semester:
            deadline = "下学期初重新确认"
        elif timing:
            deadline = f"{timing[0]}重新确认"
        elif duration:
            deadline = f"{duration[0]}后重新确认"
        elif exam or "考试" in clause:
            deadline = "考试结束后重新确认"
        horizon = "semester" if semester else "month"
        moved = [task for task in tasks if task.category == COMPETITION and not task.completed
                 and (task.horizon == "week" or (task.horizon == "month" and semester))]
        if not moved:
            moved = [task for task in tasks if task.category == COMPETITION and not task.completed
                     and task.horizon == "month" and task.deadline_hint != deadline]
        for task in moved:
            task.horizon = horizon
            task.deadline_hint = deadline
        if moved:
            changes.append(f"已将 {len(moved)} 项竞赛任务后移，{deadline}")
    clauses = re.split(r"[，。；!?！？;,\n]", instruction)
    for pattern, category, title, detail in ADDITIONS:
        if any(task.title == title and task.horizon == "week" and not task.completed for task in tasks):
            continue
        for clause in clauses:
            match = re.search(pattern, clause, re.IGNORECASE)
            if not match or re.search(r"不用|不要|取消|不再|暂不", clause):
                continue
            if re.search(r"增加|加上|加入|添加|新增|安排|补充|加", clause) or match[0] == clause.strip():
                tasks.append(new_task("week", category, title, 1.0, detail))
                changes.append(f"已增加「{title}」，本周先安排 1 小时")
                break
    limit = re.search(
        r"(?:降到|减到|控制在|压到|压缩到|不超过|最多|上限(?:为|设为)?|限制在|改为|调到|设为|时长至|"
        r"(?:以后|今后|只|仅)\s*每周)\s*(?:每周\s*)?(\d+(?:\.\d+)?)\s*(?:小时|h)", instruction, re.IGNORECASE,
    )
    reduction = re.search(r"防内卷|别太卷|减负|降低|减少|削减|压缩|轻一点|减一点|少安排|放轻|任务太多|时间太长|优先复习", instruction)
    reduction_hours = re.search(r"(?:减少|削减|少安排|缩短)\s*(\d+(?:\.\d+)?)\s*(?:小时|h)", instruction, re.IGNORECASE)
    exam_relief = exam and bool(reduction or re.search(r"备考|留出|快到了|临近", instruction))
    if limit or reduction or exam_relief:
        cap = min(available, 18)
        if limit:
            cap = min(cap, float(limit[1]))
            if reduction and starting_hours <= cap:
                cap = min(cap, starting_hours * 0.8)
        elif reduction_hours:
            cap = min(cap, max(0, starting_hours - float(reduction_hours[1])))
        elif starting_hours:
            cap = min(cap, max(1, starting_hours * (0.65 if exam_relief else 0.8)))
        cap = round(cap, 2)
        moved_count = 0
        added_titles = {entry[2] for entry in ADDITIONS}
        active = sorted((task for task in tasks if task.horizon == "week" and not task.completed),
                        key=lambda task: (task.category == COURSEWORK or task.title in added_titles,
                                          -task.estimated_hours))
        for task in active:
            excess = round(weekly_hours(tasks) - cap, 2)
            if excess <= 0:
                break
            remaining = round(task.estimated_hours - excess, 2)
            if remaining >= 0.5:
                task.estimated_hours = remaining
                task.deadline_hint = "本周完成首个小步骤"
            else:
                task.horizon = "month"
                task.deadline_hint = "期末或期中结束后再安排" if exam_relief else "未来四周内择期安排"
                moved_count += 1
        current_hours = weekly_hours(tasks)
        if current_hours < starting_hours or moved_count or (limit and current_hours <= cap):
            reason = "为阶段考试留出复习时间，" if exam_relief else ""
            moved_text = f"，并延后 {moved_count} 项任务" if moved_count else ""
            changes.append(f"{reason}已将本周任务控制在 {current_hours:g} 小时{moved_text}")
    return tasks, changes


def adjust_plan(request: PlannerAdjustRequest) -> PlannerResponse:
    tasks, changes = apply_instruction(request.current_tasks, request.instruction, request.weekly_available_hours)
    reply = "；".join(changes) + "。" if changes else (
        "这轮没有找到可执行的变更。可以指定要移动的竞赛任务、要补充的练习，或给出每周小时上限。"
    )
    return make_response(request.plan_id, "动态调整后的三层行动计划", tasks, request.weekly_available_hours, reply)
