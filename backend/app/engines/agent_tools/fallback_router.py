"""Deterministic dialogue policy shared by planner failures and offline mode."""
import re
from ...core.agent_schemas import DecisionTradeoff, FollowUpCard, FollowUpOption
from ..intent_nlu import stated_grade, stated_major, understand_query, weekly_budget

GOALS = {"research_lab": "科研|进组|实验室|课题组", "direct_employment": "就业|实习|岗位|工作|求职",
         "postgrad_exam": "考研|408|研招|跨考", "postgrad_recommend": "保研|推免", "major_transfer": "转专业",
         "study_abroad": "留学", "civil_service": "考公|选调", "scholarship": "奖学金", "entrepreneurship": "创业"}
OPTIONS = {
    "goals": ("你最想先验证哪条路？", "目标会改变我优先查的材料。", [
        ("lab", "进组做科研", ["research_lab"]), ("job", "找实习和岗位", ["direct_employment"]),
        ("grad", "准备考研", ["postgrad_exam"]), ("compare", "科研和就业都看看", ["research_lab", "direct_employment"])]),
    "weekly_hours": ("每周能稳定腾出多少时间？", "我会按这段时间安排一个能做完的小任务。", [
        ("light", "每周 3 小时", "3小时"), ("regular", "每周 6 小时", "6小时"), ("deep", "每周 10 小时", "10小时")]),
    "academic_pace": ("更想按哪种节奏试一试？", "先选可承受的投入，再决定是否深入。", [
        ("steady", "先稳住课内", "课内优先"), ("project", "做一个小项目", "项目优先")]),
}


def card(slot):
    question, reason, choices = OPTIONS[slot]
    return FollowUpCard(card_id=slot, target_slot=slot, question=question, reason=reason, options=[
        FollowUpOption(option_id=key, label=label, prompt_text=label, slot_patch={slot: value})
        for key, label, value in choices])


NEGATIVE = re.compile(r"(?:不会|没学过|没有学过|没掌握|不想|不考虑|不打算|避开|排斥|讨厌|排除|不要)\s*"
                      r"((?:(?!但是|但|只想|而是|不过|我会|想要)[^，。？！,.;；!?\n]){1,48})")
TOOL_GOALS = {"search_grad_programs": "postgrad_exam", "search_labs_hybrid": "research_lab",
              "search_outlets_hybrid": "direct_employment", "search_companies_hybrid": "direct_employment"}


def tool_allowed(name, memory):
    goal = TOOL_GOALS.get(name)
    return not goal or not any(re.search(GOALS[goal], item) for item in memory.excluded_preferences)


def can_ask(memory, slot):
    return not getattr(memory, slot) and slot not in memory.asked_slots and slot not in memory.skipped_slots


def merge_memory(req, data):
    memory = req.session_memory.model_copy(deep=True)
    memory.asked_slots = list(dict.fromkeys(s for s in memory.asked_slots if s in OPTIONS))
    memory.skipped_slots = list(dict.fromkeys(s for s in memory.skipped_slots if s in OPTIONS))
    selected = next((o for s in OPTIONS for o in card(s).options if o.option_id == req.selected_option_id), None)
    target = next(iter(selected.slot_patch)) if selected else req.target_slot
    if req.force_skip_clarify:
        target = target or next((s for s in reversed(memory.asked_slots)
                                 if s not in memory.skipped_slots and not getattr(memory, s)), None)
        target = target or next((s for s in OPTIONS if can_ask(memory, s)), None)
        if target and target not in memory.skipped_slots:
            memory.skipped_slots.append(target)
    elif selected:
        setattr(memory, target, selected.slot_patch[target])
    elif target == "academic_pace" or req.message in ("先稳住课内", "做一个小项目"):
        target = "academic_pace"
        memory.academic_pace = req.message[:60]
    elif target == "weekly_hours":
        memory.weekly_hours = req.message[:40]
    if target and target not in memory.asked_slots:
        memory.asked_slots.append(target)

    msg = NEGATIVE.sub("，", req.message)
    identity = re.search(r"(?:^|[，,。；;\s])(?:我(?:是|学(?!过|会)|读)|就读|本人|专业[是为:：]|大[一二三四五1-5])"
                         r"[^，,。；;]*", msg)
    major = stated_major(re.split("想|了解|咨询|转专业|转到|转入|跨考|打算|朋友|同学的", identity[0])[0],
                         data, enrollment=True) if identity else None
    memory.major_id = major.major_id if major else memory.major_id or req.major_id
    memory.grade = stated_grade(msg) or memory.grade or req.grade

    def merge(old, new, n):
        return list(dict.fromkeys([*old, *new]))[-n:]
    goals = [key for key, pattern in GOALS.items() if re.search(pattern, msg)]
    excluded = [x.strip() for x in NEGATIVE.findall(req.message)]
    learned = re.findall(r"(?:会|掌握|学过|用过|擅长)\s*(?:一点)?\s*([a-zA-Z+#0-9]+|数据分析|剪辑|绘画|写作)", msg)
    old = [x for x in memory.excluded_preferences if not any(re.search(GOALS[g], x) for g in goals)
           and not any(x.lower() == skill.lower() for skill in learned)]
    memory.excluded_preferences = merge(old, excluded, 12)
    prefs = " ".join(memory.excluded_preferences).lower()
    memory.goals = [g for g in merge(memory.goals or req.goals, goals, 9)
                    if not re.search(GOALS[g], prefs)]
    if match := re.search(r"(?:每周|一周|周末)\s*(\d{1,2})\s*(?:个?小时|h)", msg, re.I):
        memory.weekly_hours = match[1]+"小时"
        if "weekly_hours" not in memory.asked_slots:
            memory.asked_slots.append("weekly_hours")
    elif budget := weekly_budget(msg, data.intent_taxonomy):
        memory.weekly_hours = budget
    memory.known_skills = [s for s in merge(memory.known_skills, learned, 24)
                           if s.strip() and s.lower() not in prefs]
    memory.interests = merge(memory.interests, re.findall(
        r"深度学习|智能体|大模型|agent|机器学习|计算机视觉|自然语言处理|数据分析|机器人|设计|数学建模|(?:喜欢|感兴趣的)[^，。]{1,12}", msg, re.I), 16)
    memory.special_concerns = merge(memory.special_concerns, re.findall(r"挂科|绩点|跨专业|家庭困难|时间紧|零基础", msg), 12)
    return memory


def route_message(req):
    """A budget or pace refinement keeps the previous subject and hard filters."""
    refinement = re.compile(r"^(?:每周|一周|周末|每天)\s*\d+\s*(?:个?小时|h)$|^(?:先稳住课内|做一个小项目|按现有信息给我建议)$", re.I)
    if req.target_slot in ("weekly_hours", "academic_pace") or req.selected_option_id in {"light", "regular", "deep", "steady", "project"} or refinement.search(req.message):
        for msg in reversed(req.history):
            if msg.role == "user" and not refinement.search(msg.content.strip()):
                return msg.content[:1200]
    return req.message


def fallback_tool_plan(message, memory, data, *, skip=False, selected=None):
    """Do not ask a profile question before answering a specific lookup."""
    message = NEGATIVE.sub("，", message)
    query = " ".join(dict.fromkeys([message, *memory.interests]))[:1200]
    if not memory.interests and re.fullmatch(r"(?:每周|一周|周末|每天)\s*\d+\s*(?:个?小时|h)|先稳住课内|做一个小项目|按现有信息给我建议", message):
        query = ""
    calls = []
    def call(name, **kw):
        if not tool_allowed(name, memory):
            return
        args = {"major_id": memory.major_id, **kw}
        if name.startswith(("search_", "lookup_")):
            args["query"] = query
        calls.append({"name": name, "arguments": args})

    broad = bool(re.search("迷茫|没想好|不知道|怎么规划|没方向|都看看|纠结|怎么办|规划一下", message))
    explicit = re.search("课题组|岗位|企业|专业课|竞赛|奖学金|408|政策|日历|导师|实验室|时间|报名", message)
    if not skip and memory.clarify_rounds_used < 2 and not explicit and (broad or selected or
            memory.clarify_rounds_used or re.fullmatch(r"(你好|求建议|帮帮我|推荐一下|学业规划)[！。]?", message)):
        missing = [s for s in ("goals", "weekly_hours") if can_ask(memory, s)]
        if missing:
            return {"action": "clarify", "cards": [card(missing[0])], "calls": []}

    if re.search("培养方案|专业课|的课|课程|选课|转专业|转到|转入|修多少|毕业学分", message):
        target = stated_major(re.split("转专业(?:到)?|转到|转入", message)[-1], data, enrollment=True) if "转" in message else None
        subject = stated_major(message, data, enrollment=True) if not target else None
        call("query_major_plan", major_query=subject.major_id if subject else "",
             target_transfer_major_id=target.major_id if target else "")
    if re.search("考研|研招|硕士|408|专硕|学硕|自命题|跨考", message):
        math = re.search("数学[一二三]", message)
        call("search_grad_programs", uses_408=(not bool(re.search("不考\\s*408|自命题", message))) if re.search("408|自命题", message) else None,
             math_level=math[0] if math else "", degree_type="专业学位" if "专硕" in message else "学术学位" if "学硕" in message else "")
    if re.search("企业|公司|实习|通勤|园区", message):
        city = re.search("上海|苏州|南京|杭州|无锡|宁波|常州|合肥|嘉兴", message)
        call("search_companies_hybrid", city=city[0] if city else "")
    tech = re.search("深度学习|agent|智能体|神经网络|大模型|机器学习|科研|课题组|进组|导师|实验室|老师", message, re.I)
    policy = re.search("政策|推免|保研|留学|征兵|入伍|考公|选调|资助|助学|奖学|国奖|党|团员|创业|补贴|贷款", message)
    nlu = understand_query(message, data, major_id=memory.major_id,
                           excluded_preferences=memory.excluded_preferences) if policy or not tech else {}
    if re.search("竞赛|比赛|电赛|建模|白名单|蓝桥杯|挑战杯|T[0-3]", message, re.I) or nlu.get("competition_ids"):
        tier = re.search("T[0-3]", message, re.I)
        call("search_competitions_hybrid", tier=tier[0].upper() if tier else "", only_84_whitelist="白名单" in message)
    if policy:
        call("lookup_policy_clauses", policy_tabs=nlu["policy_tabs"][:3])
        calls.insert(0, calls.pop())
    if re.search("绩点|学分|挂科|日历|红线|求职攻略|gpa|[0-9]月", message, re.I):
        match = re.search(r"(1[0-2]|[1-9])月", message)
        call("check_gpa_and_calendar", topic=message, grade=memory.grade, month=int(match[1]) if match else None,
             include_playbook="求职" in message, urgency="红线必办" if "红线" in message else "")

    general = not calls
    if tech or general and ("research_lab" in memory.goals or not memory.goals or memory.interests):
        call("search_labs_hybrid", known_skills=memory.known_skills,
             open_to_cross_majors=True if "跨专业" in message else None)
    if general and "postgrad_exam" in memory.goals:
        call("search_grad_programs")
    if tech and not re.search("邮箱|老师", message) or re.search("岗位|就业|面试|工作|求职", message) or general and ("direct_employment" in memory.goals or not calls):
        prefs = " ".join(memory.excluded_preferences)
        call("search_outlets_hybrid", exclude_heavy_coding=bool(re.search("代码|编程", prefs)), exclude_hardware="硬件" in prefs,
             interview_prep="面试" in message, degree_preference="本科直通" if "本科直通" in message else "",
             exclude_high_ai_risk="高风险" in prefs)
    if policy and len(calls) > 3:
        calls.sort(key=lambda c: c["name"] in ("query_major_plan", "search_grad_programs"))
    return {"action": "call_tools", "calls": calls[:3], "cards": []}


ADVICE = {
    "lab": ("想先验证科研兴趣", "挑一篇论文，试着复现其中一个结果", "先确认是否接收本科生，别把研究方向当作招募公告"),
    "outlet": ("希望尽早积累作品", "对照必备技能做一个可演示的小项目", "先核对学历偏好，别把工具清单当成录用标准"),
    "company": ("想把实习纳入课表", "先用岗位关键词筛出对口实习", "投递前查清通勤时间和当季开放岗位"),
    "grad": ("准备比较报考方向", "把初试科目与你已修的课逐项对照", "跨考条件和科目以当年招生目录为准"),
    "competition": ("喜欢用比赛检验所学", "先从一份往届赛题倒推分工", "别错过校内选拔，认定规则以学院通知为准"),
    "major": ("需要安排选课", "先标出本学期核心课和先修关系", "核对自己的入学年份和培养方案版本"),
    "policy": ("需要核对申请条件", "按原文列出材料和负责部门", "学院细则可能不同，以当年通知为准"),
    "calendar": ("担心错过节点", "把准备工作写进本周日程", "往年月份仅供参考，提交前再核对"),
    "playbook": ("准备求职", "按学科特点整理一版简历", "先确认岗位要求再投入备考"),
}


def summarize(bundle, memory):
    first = {}
    for e in bundle.evidence:
        first.setdefault(e.entity_type, e)
    choices = list(first.values())[:4]
    if len(choices) == 1 and len(bundle.evidence) > 1:
        choices.append(bundle.evidence[1])
    cards = []
    for e in choices:
        fit, action, risk = ADVICE[e.entity_type]
        cards.append(DecisionTradeoff(option_title=e.title[:80], fit_for=fit, upside=action,
                                      risk_warning=risk, evidence_ids=[e.eid]))
    if not choices:
        return "按这些条件暂时没有查到对口条目。可以放宽一项限制，或告诉我具体的专业、校区和方向。", []
    lead = "先从这条线入手。" if len(choices) == 1 else "建议先挑一条路试一周，再看是否值得继续投入。"
    lines = [f"{e.title} [{e.eid}] · {e.snippet[:115]}" for e in choices]
    hours = re.fullmatch(r"[\d\s–~-]{1,10}小时(?:以内|以上)?", memory.weekly_hours)
    time = f"按每周{memory.weekly_hours}安排，" if hours else ""
    task = cards[0].upside
    if memory.academic_pace in ("课内优先", "先稳住课内") or memory.weekly_hours in ("3小时", "3 小时以内"):
        task = "先从正在学的课程里找一个交叉点，写下一个能在课后验证的问题"
    elif memory.academic_pace in ("项目优先", "做一个小项目") or memory.weekly_hours in ("10小时", "7–12 小时", "12 小时以上"):
        task += "，再把过程和遇到的难点整理成一页复盘"
    return "\n\n".join([lead, *lines, f"{time}这周可以{task}。{cards[0].risk_warning}。"]), cards
