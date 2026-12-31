"""Deterministic dialogue policy shared by planner failures and offline mode."""
import re
from ...core.agent_schemas import DecisionTradeoff, FollowUpCard, FollowUpOption
from .registry import TOOLS
from ..intent_nlu import stated_grade, stated_major, understand_query, weekly_budget
from ..rag.hybrid_index import FOCUS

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


NEGATIVE = re.compile(r"(?:不会|没学过|没有学过|没掌握|不是|不(?=科研|保研|考研|就业|推免|留学)|放弃|不再|不想|不考虑|不打算|避开|排斥|讨厌|排除|不要)\s*"
                      r"((?:(?!了|改|但是|但|只想|而是|不过|我会|想要)[^，。？！,.;；!?\n]){1,48})")
TOOL_GOALS = {"search_grad_programs": "postgrad_exam", "search_labs_hybrid": "research_lab",
              "search_outlets_hybrid": "direct_employment", "search_companies_hybrid": "direct_employment"}


SLOT_ONLY = re.compile(r"(?:(?:每周|一周|周末|每天)?\s*\d{1,2}\s*(?:个?小时|h)|先稳住课内|做一个小项目|按现有信息给我建议)[。！!]?", re.I)
SWITCH = re.compile("换个?话题|另外问|先不看|改问|换个?方向")
ORDINAL = re.compile(r"第\s*([一二三四五六七八1-8])(?!\d)")
REFERENCE = re.compile(r"刚才|上面|前面|上述|这个|那个")
DROP_TOPIC = re.compile(r"(?:先)?不看\s*((?:(?!了|改问|改看|改成|换成|想问|只看)[^，,。；;！？!?\n])+)(?:了)?")
TOPICS = {
    "lab": "科研|课题组|进组|导师|实验室|老师",
    "competition": "竞赛|比赛|大赛|备赛|挑战杯|数学建模|建模|电赛|智能车|蓝桥杯|码蹄杯|百度之星|西门子杯|机器人大赛|白名单|T[0-3]",
    "company": "企业|公司|实习|通勤|园区",
    "outlet": "岗位|就业|面试|工作|求职",
    "grad": "考研|研招|硕士|408|专硕|学硕|自命题|跨考",
    "major": r"培养方案|专业课|的课(?!题组)|课程|选课|转专业|转到|转入|修多少|毕业.{0,4}学分|总学分|多少学分|CCF\s*CSP|\bCSP\b",
    "policy": "政策|推免|保研|留学|征兵|入伍|考公|选调|资助|助学|奖学|国奖|党|团员|创业|补贴|贷款",
    "calendar": "绩点|学分|挂科|日历|红线|求职攻略|gpa|[0-9]月",
}
INTEREST = re.compile(r"深度学习|智能体|大模型|agent|机器学习|计算机视觉|自然语言处理|数据分析|机器人|设计|数学建模|金融|激光|(?:喜欢|感兴趣的)[^，。]{1,12}", re.I)
CAMPUS_PATTERN = re.compile(r"(未来校区|(?:天赐庄|独墅湖|阳澄湖)(?:校区)?)")
LEARNED_CLAUSE = re.compile(r"(?:我)?(?:会|掌握|学过|用过|擅长)\s*(?:一点)?\s*(?:[a-zA-Z+#0-9]+|数据分析|剪辑|绘画|写作)")
QUERY_TERM_ASCII = re.compile(r"\d{1,4}[a-z][a-z0-9+#]*|[a-z][a-z0-9+#]+", re.I)
QUERY_TERM_SKIP_ASCII = frozenset({"h", "hr", "hrs", "t0", "t1", "t2", "t3", "gpa"})
ADVISOR_QUERY = re.compile(r"(?:^|[，,。；;！？!?\s问查想])([\u3400-\u9fff]{2,4}?)(?:副教授|教授|研究员|老师|导师)?的(?:研究方向|课题组|实验室)")
WANT_PHRASE = re.compile(
    r"(?:想学|想做|想研究|想了解|研究|学习|做|喜欢|感兴趣(?:的)?)\s*([A-Za-z0-9+#\u3400-\u9fff]{2,16}?)"
    r"(?=[，,。；;！？!?\s]|该进|进组|课题组|实验室|导师|老师|教授|方向|岗位|竞赛|企业|考研|保研|推免|实习|在哪|哪些|有没有|推荐|适合|专业|$)"
)
BOILERPLATE_TERMS = frozenset(
    "计科 软工 计算机 人工智能 软件工程 计算机科学与技术 课题组 实验室 导师 老师 教授 科研 进组 方向 岗位 实习 企业 竞赛 考研 保研 推免 政策 日历 "
    "未来校区 独墅湖校区 天赐庄校区 阳澄湖校区 未来 独墅湖 天赐庄 阳澄湖 校区 上海 苏州 南京 杭州 无锡 宁波 常州 合肥 嘉兴 "
    "大一 大二 大三 大四 大五 本科 硕士 专硕 学硕 跨专业 哪一个 这一个 那一个 某一个 哪些 只看 有哪些 有没有 什么 怎么 如何 推荐 适合 "
    "任务 行动 事情 小时 分钟 课内 项目 专业课 培养方案".split()
)
FOCUS_QUERY_TERMS = tuple(k for k in FOCUS if k not in ("保研", "考研", "国奖"))
COUNT_NUM = r"(?:(?<![哪这那某每任唯统一])一|[二两三四五]|(?<![哪这那某每任唯统一])1(?![A-Za-z\d.#+\-])|[2-5](?![A-Za-z\d.#+\-]))"


def positive_text(text):
    return NEGATIVE.sub("，", DROP_TOPIC.sub("", text))


def categories(text):
    text = positive_text(text)
    kinds = [kind for kind, pattern in TOPICS.items() if re.search(pattern, text, re.I)]
    if not kinds and (ADVISOR_QUERY.search(text) or any(w in text.lower() for w in FOCUS_QUERY_TERMS)):
        return ["lab"]
    return kinds


def extract_campus(text):
    match = CAMPUS_PATTERN.search(text or "")
    if not match:
        return ""
    value = match[1]
    return value if value.endswith("校区") else value + "校区"


def extract_query_terms(text):
    """Extract topic/subject terms for multi-turn continuity without relying only on fixed interest words."""
    clean = positive_text(text).strip()
    if not clean or SLOT_ONLY.fullmatch(clean):
        return []
    without_skills = LEARNED_CLAUSE.sub(" ", clean)
    low = without_skills.lower()
    terms_out = []
    seen = set()

    def push(raw):
        term = re.sub(r"^(?:喜欢|感兴趣的?)", "", raw.strip()).strip("，,。；;！？!?的 ")
        if len(term) < 2 or len(term) > 20:
            return
        tl = term.lower()
        if tl in seen or tl in QUERY_TERM_SKIP_ASCII or term in BOILERPLATE_TERMS:
            return
        if re.fullmatch(r"\d+", term) or re.search(r"校区|课题组|实验室|大[一二三四五]|哪一个|这一个|某一个", term):
            return
        seen.add(tl)
        terms_out.append(term)

    for m in QUERY_TERM_ASCII.findall(without_skills):
        push(m)
    for concept in FOCUS_QUERY_TERMS:
        if concept in low:
            push(concept)
    for m in INTEREST.findall(without_skills):
        push(m)
    for m in ADVISOR_QUERY.findall(without_skills):
        if m not in BOILERPLATE_TERMS and not re.search(r"专业|学院|学校|苏大|科研|大家|同学", m):
            push(m)
    for m in WANT_PHRASE.findall(without_skills):
        push(m)
    if not terms_out:
        bare = re.fullmatch(r"(?:推荐|查|找)?([\u3400-\u9fff]{2,12}?)(?:的)?(?:课题组|实验室)", without_skills)
        if bare and not re.search(r"个|只看|推荐|一下|校区|比较|适合|对比|研究方向", bare[1]):
            push(bare[1])
    return terms_out[:8]


def count_for(text, subject):
    text = re.sub(r"(?<![A-Za-z\d])(?:\d+[A-Za-z][A-Za-z\d+#]*|[二三四五]维)", "术语", text)
    match = re.search(
        r"(?<![第大A-Za-z\d])(" + COUNT_NUM + r")(?!\d|\s*(?:个?小时|分钟|h\b|学分|年|月|日|天|周|名|%|％|万|千|百|元))"
        r"\s*[个项家条所场]?\s*[^，,。和、及与\d一二两三四五]{0,10}?(?:" + subject + ")",
        text,
        re.I,
    )
    if match:
        return int(match[1]) if match[1].isdigit() else "一二三四五".index(match[1].replace("两", "二")) + 1


def exact_hours(text):
    matches = re.findall(r"(?:每周|一周|周末|^)(?:只|能|可|有|投入|大约|约|腾出|抽出?|安排|\s)*(\d{1,2})\s*(?:个?小时|h)(?!以上|以内)", text, re.I)
    hours = int(matches[-1]) if matches else None
    return hours if hours is not None and 1 <= hours <= 84 else None


def references(req):
    ordinal = ORDINAL.search(req.message)
    if not ordinal and not REFERENCE.search(req.message):
        return []
    kinds = categories(req.message)
    if "方向" in req.message and not kinds:
        kinds = ["direction"]
    shown = [e for e in req.session_memory.last_shown_entities if not kinds or e.get("entity_type") in kinds]
    num = ordinal[1] if ordinal else "1"
    i = int(num)-1 if num.isdigit() else "一二三四五六七八".index(num)
    return shown[i:i+1]


def turn_relation(req):
    text, old = req.message, req.session_memory
    dropped, negated = DROP_TOPIC.findall(text), NEGATIVE.findall(text)
    active = {s.lower() for s in [*old.active_interests, *old.active_query_terms] if s}
    replacement = re.search(r"(?:改成|换成)(.+)", text)
    if replacement and (dropped or active and any(
            s.lower() not in active for s in [*INTEREST.findall(replacement[1]), *extract_query_terms(replacement[1])])):
        return "correction"
    if any(interest in part.lower() for part in [*dropped, *negated] for interest in active):
        return "correction"
    if re.search("不是.+?[，,](?:而)?是", text):
        return "correction"
    if SWITCH.search(text):
        return "new_topic"
    if any(re.search(pattern, part) for part in negated for pattern in GOALS.values()):
        return "correction"
    if references(req):
        return "reference"
    if SLOT_ONLY.fullmatch(text):
        return "refinement"
    prior = old.active_topic or next((t.content for t in reversed(req.history) if t.role == "user"), "")
    current = set(categories(text))
    previous = set(categories(prior)) or {e.get("entity_type") for e in old.last_shown_entities}
    if not previous and "research_lab" in (old.active_goals or old.goals):
        previous.add("lab")
    if current and previous and current.isdisjoint(previous):
        return "new_topic"
    if not prior and not old.last_shown_entities and not old.clarify_rounds_used and not req.selected_option_id:
        return "new_topic"
    return "refinement" if exact_hours(text) is not None or re.search("只要|只看|限于|改成|缩小|校区", text) else "follow_up"


def clarify_reply(text):
    if re.search("保研|推免", text) and re.search("工作|就业|实习", text):
        return "保研和就业可以先一起准备。稳住核心课，再用一个小项目试试自己喜不喜欢实际工作。"
    if re.search("换|改|转", text):
        return "想换方向时，先找一个能用上已有基础的小尝试，可以少走弯路。"
    if re.search("迷茫|纠结|不知道|没方向", text):
        return "暂时没想清楚很正常。我们先选一件试过就能知道是否喜欢的事。"
    return "我们先把目标缩小到这周能迈出的一步，再看下一步值不值得投入。"


def tool_allowed(name, memory):
    goal = TOOL_GOALS.get(name)
    if goal and "no_" + goal in memory.excluded_preferences:
        return False
    return not goal or not any(re.search(GOALS[goal], item) for item in memory.excluded_preferences)


def can_ask(memory, slot):
    return not getattr(memory, slot) and slot not in memory.asked_slots and slot not in memory.skipped_slots


def merge_memory(req, data, relation=None):
    memory = req.session_memory.model_copy(deep=True)
    relation = relation or turn_relation(req)
    denied = [*NEGATIVE.findall(req.message), *DROP_TOPIC.findall(req.message)]
    if relation == "new_topic":
        memory.active_campus, memory.open_to_cross_majors, memory.top_k = "", None, None
        memory.excluded_terms = []
    if relation == "correction":
        memory.interests = [s for s in memory.interests if s not in memory.active_interests]
    if relation in ("new_topic", "correction"):
        memory.active_topic, memory.active_interests, memory.active_goals, memory.active_query_terms = "", [], [], []
        memory.last_shown_entities = []
        memory.asked_slots, memory.skipped_slots, memory.clarify_rounds_used = [], [], 0
    memory.asked_slots = list(dict.fromkeys(s for s in memory.asked_slots if s in OPTIONS))
    memory.skipped_slots = list(dict.fromkeys(s for s in memory.skipped_slots if s in OPTIONS))
    selected = next((o for s in OPTIONS for o in card(s).options if o.option_id == req.selected_option_id), None)
    target = next(iter(selected.slot_patch)) if selected else req.target_slot
    if target != "academic_pace" and not selected and not SLOT_ONLY.fullmatch(req.message) and not req.force_skip_clarify:
        target = None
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

    msg = positive_text(req.message)
    memory.active_campus = extract_campus(msg) or memory.active_campus
    if re.search("不限校区|所有校区|校区不限", msg):
        memory.active_campus = ""
    if "跨专业" in req.message:
        memory.open_to_cross_majors = not bool(re.search("(?:不要|不考虑|不看|排除|不)跨专业", req.message))
    memory.top_k = count_for(msg, TOPICS["lab"]) or memory.top_k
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
                    if not re.search(GOALS[g], prefs) and "no_" + g not in memory.excluded_preferences]
    memory.active_goals = [g for g in merge(memory.active_goals, goals, 9) if g in memory.goals]
    if (hours := exact_hours(msg)) is not None:
        memory.weekly_hours_num = hours
        memory.weekly_hours = f"{hours}小时"
        if "weekly_hours" not in memory.asked_slots:
            memory.asked_slots.append("weekly_hours")
    elif budget := weekly_budget(msg, data.intent_taxonomy):
        memory.weekly_hours, memory.weekly_hours_num = budget, None
    elif memory.weekly_hours:
        memory.weekly_hours_num = exact_hours(memory.weekly_hours)
    memory.known_skills = [s for s in merge(memory.known_skills, learned, 24)
                           if s.strip() and s.lower() not in prefs]
    interests = INTEREST.findall(msg)
    query_terms = extract_query_terms(msg)
    old_terms = req.session_memory.active_query_terms
    if query_terms and old_terms and not re.search("保留|以及|还要|同时|加上|也看|加个", msg):
        if not any(w.lower() in msg.lower() for w in old_terms):
            memory.active_query_terms, memory.active_interests = [], []
    dropped = [w for part in denied for w in extract_query_terms(part)]
    blocked = {w.lower() for w in [*memory.excluded_terms, *dropped]}
    blocked.difference_update(w.lower() for w in query_terms)
    memory.excluded_terms = [w for w in merge(memory.excluded_terms, dropped, 12) if w.lower() in blocked]
    memory.interests = merge(memory.interests, interests, 16)
    memory.active_interests = merge(memory.active_interests, interests, 16)
    combined = {}
    for term in [*memory.active_query_terms, *query_terms]:
        if term.lower() not in blocked:
            combined.setdefault(term.lower(), term)
    memory.active_query_terms = list(combined.values())[-12:]
    if categories(msg) or interests or query_terms or not memory.active_topic and not SLOT_ONLY.fullmatch(msg):
        memory.active_topic = msg[:240]
    memory.special_concerns = merge(memory.special_concerns, re.findall(r"挂科|绩点|跨专业|家庭困难|时间紧|零基础", msg), 12)
    return type(memory).model_validate(memory.model_dump())


def route_message(req):
    """A budget or pace refinement keeps the previous subject and hard filters."""
    if SLOT_ONLY.fullmatch(req.message):
        for msg in reversed(req.history):
            if msg.role == "user" and not SLOT_ONLY.fullmatch(msg.content.strip()):
                return msg.content[:1200]
        return req.session_memory.active_topic or req.message
    return req.message


def focused_query(message, kind):
    parts = re.split(r"[，,。；;！？!?\n、]|以及|顺便|同时|还有|和|与", message)
    focused = " ".join(p for p in parts if not categories(p) or kind in categories(p)).strip()
    if re.fullmatch(TOPICS[kind], focused, re.I):
        focused = " ".join([*INTEREST.findall(message), focused])
    return focused or message


def fallback_tool_plan(message, memory, data, *, skip=False, selected=None, turn_relation="follow_up", refs=()):
    """Do not ask a profile question before answering a specific lookup."""
    message = positive_text(message)
    kinds = categories(message)
    cur_terms = extract_query_terms(message)
    inherit_terms = turn_relation in ("refinement", "follow_up") and (not kinds or not cur_terms)
    extra = list(dict.fromkeys([
        *(memory.active_query_terms if inherit_terms else ()),
        *(memory.active_interests if inherit_terms else ()),
    ]))
    goals = memory.active_goals or (memory.goals if not kinds and not memory.active_topic else [])
    if not kinds and turn_relation in ("refinement", "follow_up"):
        kinds = categories(memory.active_topic)
        if not kinds and memory.last_shown_entities:
            first_type = memory.last_shown_entities[0].get("entity_type")
            if first_type in TOPICS:
                kinds = [first_type]
    if refs:
        message = " ".join([refs[0]["title"], refs[0]["entity_id"], message])[:1200]
        kinds = [refs[0]["entity_type"]]
    calls = []
    def call(name, **kw):
        if not tool_allowed(name, memory):
            return
        args = {"major_id": memory.major_id, **kw}
        if name.startswith(("search_", "lookup_")):
            kind = TOOLS[name][0]
            query = focused_query(message, kind) if len(kinds) > 1 else message
            args["query"] = " ".join(dict.fromkeys([query, *extra]))[:1200]
            if kind == "lab" and not refs:
                terms = memory.active_query_terms
                if not terms and inherit_terms:
                    terms = memory.active_interests
                # Retain the original spelling of named queries, including disambiguating colleges.
                if terms and len(kinds) <= 1 and not re.search("研究方向|老师|学院|对比|比较", message):
                    args["query"] = " ".join(terms)
                elif turn_relation == "correction":
                    args["query"] = positive_text(args["query"])
                if memory.top_k:
                    args["top_k"] = memory.top_k
            if count := count_for(message, TOPICS[kind]):
                args["top_k"] = count
        calls.append({"name": name, "arguments": args})

    if refs:
        name = next((name for name, (kind, _) in TOOLS.items() if kind == kinds[0]), None)
        if name:
            call(name)
            if calls and "query" in calls[0]["arguments"]:
                calls[0]["arguments"].update(top_k=1, major_id="")
        return {"action": "call_tools", "calls": calls, "cards": []}

    broad = bool(re.search("迷茫|没想好|不知道|怎么规划|没方向|都看看|纠结|怎么办|规划一下", message))
    explicit = re.search(
        r"课题组|岗位|企业|专业课|竞赛|奖学金|408|政策|日历|导师|实验室|时间|报名|校区|3dgs|3d高斯泼溅|高斯泼溅|nerf|vla|pinn|单细胞|研究方向",
        message,
        re.I,
    )
    if not skip and memory.clarify_rounds_used < 2 and not explicit and (broad or selected or
            memory.clarify_rounds_used or re.fullmatch(r"(你好|求建议|帮帮我|推荐一下|学业规划)[！。]?", message)):
        missing = [s for s in ("goals", "weekly_hours") if can_ask(memory, s)]
        if missing:
            return {"action": "clarify", "cards": [card(missing[0])], "calls": []}

    if "major" in kinds:
        target = stated_major(re.split("转专业(?:到)?|转到|转入", message)[-1], data, enrollment=True) if "转" in message else None
        subject = stated_major(message, data, enrollment=True) if not target else None
        call("query_major_plan", major_query=subject.major_id if subject else "",
             target_transfer_major_id=target.major_id if target else "")
    if "grad" in kinds:
        math = re.search("数学[一二三]", message)
        call("search_grad_programs", uses_408=(not bool(re.search("不考\\s*408|自命题", message))) if re.search("408|自命题", message) else None,
             math_level=math[0] if math else "", degree_type="专业学位" if "专硕" in message else "学术学位" if "学硕" in message else "")
    if "company" in kinds:
        city = re.search("上海|苏州|南京|杭州|无锡|宁波|常州|合肥|嘉兴", message + " " + memory.active_topic)
        call("search_companies_hybrid", city=city[0] if city else "")
    tech = "lab" in kinds or (not kinds and bool(INTEREST.search(message) or cur_terms))
    policy = "policy" in kinds
    nlu = understand_query(message, data, major_id=memory.major_id,
                           excluded_preferences=memory.excluded_preferences) if policy or not tech else {}
    if "competition" in kinds or nlu.get("competition_ids"):
        tier = re.search("T[0-3]", message, re.I)
        call("search_competitions_hybrid", tier=tier[0].upper() if tier else "", only_84_whitelist="白名单" in message)
    if policy:
        call("lookup_policy_clauses", policy_tabs=nlu["policy_tabs"][:3])
        calls.insert(0, calls.pop())
    if "calendar" in kinds:
        match = re.search(r"(1[0-2]|[1-9])月", message)
        call("check_gpa_and_calendar", topic=message, grade=memory.grade, month=int(match[1]) if match else None,
             include_playbook="求职" in message, urgency="红线必办" if "红线" in message else "")

    general = not calls
    if tech or general and ("research_lab" in goals or not goals and not kinds):
        call("search_labs_hybrid", campus=memory.active_campus, known_skills=memory.known_skills,
             excluded_keywords=memory.excluded_terms, open_to_cross_majors=memory.open_to_cross_majors)
    if general and "postgrad_exam" in goals:
        call("search_grad_programs")
    if "outlet" in kinds or general and ("direct_employment" in goals or not kinds and not goals):
        prefs = " ".join(memory.excluded_preferences)
        call("search_outlets_hybrid", exclude_heavy_coding=bool(re.search("代码|编程|no_heavy_coding", prefs)),
             exclude_hardware=bool(re.search("硬件|no_hardware", prefs)),
             interview_prep="面试" in message, degree_preference="本科直通" if "本科直通" in message else "",
             exclude_high_ai_risk="高风险" in prefs)
    if policy and len(calls) > 3:
        calls.sort(key=lambda c: c["name"] in ("query_major_plan", "search_grad_programs"))
    if "lab" in kinds:
        calls.sort(key=lambda c: TOOLS[c["name"]][0] != "lab")
    return {"action": "call_tools", "calls": calls[:3], "cards": []}


ADVICE = {
    "direction": ("想试试这个方向", "选择一项基础技能做个小练习", "先确认先修知识和所需时间"),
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


def summarize(bundle, memory, quantities=None):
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
    if quantities and any(quantities.values()):
        choices = [e for i, e in enumerate(bundle.evidence)
                   if sum(prev.entity_type == e.entity_type for prev in bundle.evidence[:i]) < (quantities.get(e.entity_type) or 1)]
    levels = {"exact": "直接命中", "adjacent": "邻近方向", "filter_only": "仅条件匹配"}
    lines = [(f"{levels[e.match_level]} · " if e.entity_type == "lab" else "") +
             f"{e.title} [{e.eid}] · {e.snippet[:115]}" for e in choices]
    if any(e.entity_type == "lab" for e in choices) and not any(
            e.entity_type == "lab" and e.match_level == "exact" for e in choices):
        lines.insert(0, "无直接命中。")
    hours = re.fullmatch(r"[\d\s–~-]{1,10}小时(?:以内|以上)?", memory.weekly_hours)
    time = f"按每周{memory.weekly_hours}安排，" if hours else ""
    task = cards[0].upside
    if memory.academic_pace in ("课内优先", "先稳住课内") or memory.weekly_hours in ("3小时", "3 小时以内"):
        task = "先从正在学的课程里找一个交叉点，写下一个能在课后验证的问题"
    elif memory.academic_pace in ("项目优先", "做一个小项目") or memory.weekly_hours in ("10小时", "7–12 小时", "12 小时以上"):
        task += "，再把过程和遇到的难点整理成一页复盘"
    reply = "\n\n".join([*lines, f"{time}这周可以{task}。{cards[0].risk_warning}。"])
    compare = len(choices) > 1 and any(e.entity_type not in ("policy", "calendar", "major") for e in choices)
    return reply, cards if compare else []
