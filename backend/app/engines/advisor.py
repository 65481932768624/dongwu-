from itertools import zip_longest
import re

from ..data_loader import PROVENANCE, DataSnapshot, is_http_url
from ..llm.guardrail import Guardrail
from ..schemas import (
    AdvisorChatRequest, AdvisorChatResponse, AdvisorIntake, AdvisorInterviewRequest, AdvisorInterviewResponse,
    CitedSource, DirectionItem, PoliciesBundle,
)
from .recommender import DIRECTION_ALIASES, GRADE_LABELS, key, major_match, match_direction_resources, outlet_skills, term_in

UNDECIDED_PATTERN = (
    r"迷茫|不知道(?:想|要|该|能)?(?:干|做|选)(?:什么|啥)(?:方向)?|(?:没|没有)(?:想好|理想|目标|方向)|"
    r"不确定(?:做|干|选|走)什么|随便看看|(?:都)?有什么方向|帮我选(?:个)?方向|看看所有方向|不知道选什么|选什么方向|犹豫"
)
FOLLOW_UP_PATTERN = r"^(?:那|如果|我(?:现在|目前|刚|是零基础|只会|不会)|零基础|从哪|怎么开始|可以详细|更偏|有哪些|怎么联系|先学)"
POLICY_CUE_PATTERN = r"政策|资格|条件|流程|怎么办理|如何申请|怎么申请|能不能|材料|名额|加分|认定|报名|时间|五阶段"
DIRECTION_CUE_PATTERN = r"方向[」”\"']?|进组|课题组|该学|作品|技能|学习路线|职业|比赛|竞赛|项目"
PROFILE_INTRO_PATTERN = r"(?:^|[，,。；;])(?:我(?:是|读|学|来自)|本人)[^，,。；;]{0,24}(?:专业|学院)(?=[，,。；;]|$)"
POLICY_TERMS = {
    "all_advancement": ("升学", "全政策", "二次选拔", "书院", "敬文", "唐文治", "转专业", "辅修", "双学位", "微专业", "分流",
                        "拔尖", "卓越班", "英才班", "毕业", "结业", "肄业", "学士学位", "学业预警", "退学", "缓退",
                        "补考", "重修", "四六级", "cet-4", "cet-6"),
    "postgrad_recommendation": ("推免", "保研", "研支团", "支教团", "行政保研", "辅导员专项", "国优计划", "直博", "硕博连读",
                                "夏令营", "预推免", "九推"),
    "exams": ("考研", "初试", "复试", "学硕", "专硕", "跨考", "退役", "退伍", "士兵专项", "少数民族骨干", "调剂", "国家线",
              "考公", "公务员", "省考", "国考", "选调", "军队文职", "文职招考", "西部计划", "三支一扶", "乡村振兴计划",
              "苏北计划", "基层服务", "事业单位"),
    "party_youth_league": ("入团", "团员", "入党", "党员", "团推优", "推优", "智慧团建", "积极分子", "发展对象",
                          "预备党员", "党校", "转正", "五阶段", "政治面貌", "党支部"),
    "study_abroad": ("留学", "出国", "出境", "交换", "交流生", "csc", "公派", "港新", "申研", "香港", "新加坡", "澳门", "联合培养", "中外合作", "港澳台",
                     "港硕", "英硕", "美硕", "澳硕", "英国", "美国", "澳大利亚", "澳洲", "英美澳", "欧陆", "雅思", "托福", "gre", "gmat"),
    "student_work_and_volunteer_strategy": ("学生干部", "班委", "班长", "团支书", "学生会", "志愿", "志愿汇", "综测", "德育分"),
    "scholarships": ("奖学金", "奖励", "国奖", "励志奖学金", "评奖"),
    "entrepreneurship": ("大创", "双创", "创新创业", "学分置换", "结题", "立项", "孵化", "众创", "天宫", "创业"),
    "curriculum_credit_rules": ("通识", "美育", "文学与艺术", "文化与艺术", "新生研讨", "劳育", "劳动教育", "选课", "缓考", "免修"),
}

POLICY_LABELS = {
    "postgrad_recommendation": "保研推免", "postgrad_entrance_exam": "苏大六专业考研初试科目",
    "civil_service_and_xuandiao": "考公与江苏选调", "student_work_and_volunteer_strategy": "学生干部与志愿",
    "moral_score_and_volunteer_rules": "综测德育分与志愿时长",
    "scoring_framework": "推免综合评价与加分框架",
    "youth_league": "入团申请流程", "party_membership": "入党五阶段流程", "freshman_timeline": "大一至大四党团准备",
    "honors_and_push_to_party": "团内评优与团推优入党", "zhihui_tuanjian_transfer": "智慧团建组织关系转接",
    "suda_exchange_programs": "苏大校际交流与交换", "credit_transfer_policy": "出国交流课程认定与学分转换",
    "funding_and_csc": "出国交流资助与 CSC 公派", "suda_funding_overview": "苏大出国交流经费资助",
    "dachuang_program": "苏大大创申报与结题",
    "innovation_credits": "双创学分认定与置换", "incubation_and_spaces": "创业孵化与校内空间", "micro_major": "双创微专业",
}
POLICY_ALIASES = {
    "研究生支教团": ("研支团", "先支教", "支教保研"),
    "行政专项保研": ("行政保研", "辅导员保研", "留校工作", "思政骨干"),
    "统考学术型硕士": ("考研", "学硕专硕", "学硕", "专硕"),
    "退役大学生士兵": ("退役士兵", "退伍", "退役考研", "士兵专项"),
    "少数民族高层次骨干": ("少数民族骨干", "少干计划"),
    "学业预警": ("学业警示", "挂科", "缓退"),
    "入党五阶段流程": ("入党", "五阶段", "发展党员", "入党申请"),
    "入团申请流程": ("入团", "团员申请"),
    "团推优": ("入团推优", "团推优", "推优"),
    "香港 / 新加坡": ("港新", "香港留学", "新加坡留学", "港硕"),
    "英国 / 澳大利亚": ("英澳", "英美澳", "英国留学", "澳洲留学", "英硕", "澳硕"),
    "美国": ("美国留学", "英美澳", "北美", "美硕"),
    "国家留学基金委": ("csc", "公派"),
    "校际交换生": ("交换生", "交换项目", "校际交换"),
    "苏大校际交流与交换": ("海外留学", "出国交流", "留学政策"),
    "出国交流课程认定": ("交换学分", "交流学分", "学分怎么算", "学分转换"),
    "综测德育分与志愿": ("综测", "德育分", "志愿时长"),
    "本科生国家奖学金": ("国奖", "国家奖学金"),
    "双创学分": ("双创学分", "创新创业学分", "学分置换"),
    "创新创业学分认定": ("双创学分", "创新创业学分", "学分置换"),
    "军队文职": ("军队文职", "文职招考"),
    "西部计划": ("西部计划", "三支一扶", "苏北计划", "基层服务"),
}

SUMMARY_FIELDS = (
    "summary", "description", "overview", "detail", "impact", "responsibility", "core_role", "action", "actions",
    "application_mode", "application_process", "typical_duration", "key_requirements", "key_rules", "key_process",
    "basic_eligibility", "requirements", "eligibility", "eligibility_conditions", "eligibility_summary",
    "academic_threshold", "typical_schedule", "workflow", "timing", "window", "core_dimensions", "selection_criteria",
    "key_advice", "key_tip", "thresholds", "project_breakdown", "followup_policy_benefits", "note", "support",
    "substitution_rules", "application_cycles", "general_selection_criteria", "principles", "target_audience",
    "why_apply_in_freshman_fall", "recommended_actions", "focus", "regulation_basis", "prep_timeline", "pros", "time_cost", "best_for",
    "moral_score_and_volunteer_rules", "structure", "research_and_competition_rules", "foreign_language_threshold",
    "platform", "scholarship_volunteer_threshold", "star_volunteer_note", "levels", "types", "bonus_requirements",
    "total_credits_note", "rule_detail", "typical_credits", "credit_cap_and_placement", "assessment_and_exam_rules",
    "hours_structure", "exemption_and_cet_rules", "credit_conversion_rules",
)
IGNORE_FIELDS = {*PROVENANCE, "version", "institution", "university"}
WORD_STOP = {"苏州", "州大", "大学", "大学生", "怎么", "如何", "请问", "可以", "什么", "想知", "知道", "政策", "准备", "需要", "哪些", "流程"}


def _text_parts(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for part in value:
            yield from _text_parts(part)
    elif isinstance(value, dict):
        for field, part in value.items():
            if field not in IGNORE_FIELDS and not field.endswith(("_id", "_url", "_status")):
                yield from _text_parts(part)


def locate_policy_source(value):
    if isinstance(value, dict):
        if is_http_url(value.get("source_url", "")):
            return value
        children = value.values()
    elif isinstance(value, list):
        children = value
    else:
        return None
    return next((source for child in children if (source := locate_policy_source(child))), None)


def policy_destination(tab, section_id="", *, title=""):
    if tab == "exams":
        if re.search(r"西部计划|三支一扶|军队文职|基层", title):
            tab = "grassroots"
        elif re.search(r"选调|名校优生", title):
            tab = "xuandiao"
        else:
            tab = "public_exams" if re.search(r"考公|公务员|国考|省考", title) else "domestic_kaoyan"
    if tab == "curriculum_credit_rules":
        view = "courses"
    elif tab in ("postgrad_recommendation", "domestic_kaoyan", "study_abroad"):
        view = "grad_paths"
    elif tab in ("party_youth_league", "student_work_and_volunteer_strategy", "public_exams", "xuandiao", "grassroots"):
        view = "public_party"
    else:
        view = "awards_academies"
    return {"policy_view": view, "policy_target_tab": tab, "policy_section_id": section_id}


def policy_index(policies: PoliciesBundle) -> list[dict]:
    entries = []

    def walk(value, tab, field, parent_title="", section_id=""):
        if isinstance(value, list):
            for row in value:
                walk(row, tab, field, parent_title, section_id)
            return
        if not isinstance(value, dict):
            return

        title = POLICY_LABELS.get(field) or next(
            (value[name] for name in ("title", "name", "policy_name", "stage_name", "scenario", "region",
                                      "regulation_name", "type", "stage", "period", "step", "major", "grade", "role",
                                      "section_title", "category_name", "module_name")
             if isinstance(value.get(name), str)), "",
        )
        facts = [text for name in SUMMARY_FIELDS for text in _text_parts(value.get(name))]
        if field == "party_membership":
            stages = " → ".join(row["stage_name"] for row in value.get("five_stages", [])
                                if isinstance(row, dict) and isinstance(row.get("stage_name"), str))
            if stages:
                facts.insert(0, stages)
        if field == "innovation_credits" and type(value.get("max_credits")) is int:
            facts.insert(0, f"最高可认定 {value['max_credits']} 学分，按当年认定条例与学院通知申请。")
        if title and facts:
            source = locate_policy_source(value) or value
            aliases = [alias for fragment, terms in POLICY_ALIASES.items() if fragment in title for alias in terms]
            # Group titles provide context for timelines and regional comparisons.
            display_title = f"{parent_title} · {title}" if field in {
                "five_stages", "prep_timeline_by_grade", "milestones", "national_timeline_rules",
                "subjects_by_major", "overseas_grad_tracks",
            } and parent_title else title
            summary = " ".join(fact.strip() for fact in facts[:3])[:340]
            entries.append({
                "title": display_title, "name": title, "summary": summary, "policy_tab": tab,
                **policy_destination(tab, str(value.get("scholarship_id") or section_id), title=title),
                "source_url": source.get("source_url", ""), "confidence_status": source.get("confidence_status", "待核实"),
                "collected_at": source.get("collected_at", ""), "stale_warning": source.get("stale_warning", False),
                "aliases": aliases, "search_text": " ".join(dict.fromkeys(_text_parts(value)))[:2600],
            })
        for name, child in value.items():
            if isinstance(child, (dict, list)):
                walk(child, tab, name, title or parent_title, section_id or name)

    legacy_tabs = {"postgrad_recommendation": "postgrad_recommendation", "postgrad_entrance_exam": "exams",
                   "civil_service_and_xuandiao": "exams", "student_work_and_volunteer_strategy": "student_work_and_volunteer_strategy"}
    for field, tab in legacy_tabs.items():
        walk(policies.advancement.get(field), tab, field, section_id=field)
    walk(policies.advancement.get("items"), "all_advancement", "items")
    advanced_tabs = {"baoyan_tuimian": "postgrad_recommendation", "domestic_kaoyan": "exams", "public_sector_and_grassroots": "exams",
                     "hk_macau_tw_and_joint_master": "study_abroad"}
    sections = policies.all_advancement.get("sections", {})
    if isinstance(sections, dict):
        for field, section in sections.items():
            walk(section, advanced_tabs.get(field, "all_advancement"), field, section_id=field)
    for tab in ("party_youth_league", "study_abroad", "entrepreneurship", "scholarships", "curriculum_credit_rules"):
        walk(getattr(policies, tab), tab, tab)
    return entries


def _query_words(text: str) -> set[str]:
    words = set(re.findall(r"[a-z][a-z0-9+#.-]+", text))
    for phrase in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(phrase[i:i + 2] for i in range(len(phrase) - 1))
    return words - WORD_STOP


def policy_matches(message: str, index: list[dict]) -> list[dict]:
    scopes = {tab: [key(term) for term in terms if term_in(key(term), message)] for tab, terms in POLICY_TERMS.items()}
    if not any(scopes.values()):
        return []
    words = _query_words(message)
    ranked = []
    for row in index:
        title = key(row["name"])
        search = key(row["search_text"])
        aliases = [key(alias) for alias in row["aliases"] if term_in(key(alias), message)]
        topic = scopes[row["policy_tab"]]
        title_hits = [term for term in topic if term_in(term, title)]
        body_hits = [term for term in topic if term_in(term, search)]
        if not (aliases or title_hits or body_hits):
            continue
        score = (25 if title and term_in(title, message) else 0) + 5 * min(3, len(words & _query_words(title)))
        score += min(10, len(words & _query_words(search))) + 12 * len(aliases) + 9 * len(title_hits) + 2 * len(body_hits)
        ranked.append((score, row))
    ranked.sort(key=lambda item: -item[0])
    if not ranked:
        return []
    relevant = [row for score, row in ranked if score >= max(6, ranked[0][0] * 0.54)]
    # Keep distinct topics visible when the student asks two policy questions at once.
    first_per_tab = {}
    for row in relevant:
        first_per_tab.setdefault(row["policy_tab"], row)
    for score, row in ranked:
        if score >= 9 and scopes[row["policy_tab"]]:
            first_per_tab.setdefault(row["policy_tab"], row)
    chosen = list(first_per_tab.values())[:4]
    if len(scopes["study_abroad"]) >= 3:
        regional = [row for score, row in ranked if score >= 14 and " · " in row["title"]
                    and any(term_in(alias, message) for alias in row["aliases"])]
        chosen.extend(row for row in regional if row not in chosen)
    chosen.extend(row for row in relevant if row not in chosen)
    return chosen[:6 if len(scopes["study_abroad"]) >= 3 else 4]


def direction_matches(message: str, directions: list[DirectionItem]) -> list[DirectionItem]:
    message = re.sub(PROFILE_INTRO_PATTERN, "", message)
    ranked = []
    for row in directions:
        name = key(row.name)
        matches = [term for term in DIRECTION_ALIASES.get(row.direction_id, ()) if term_in(term, message)]
        exact = term_in(name, message)
        explicitly_selected = any(opening + name + closing in message for opening, closing in (("「", "」"), ("“", "”")))
        if exact or matches:
            ranked.append(((80 if explicitly_selected else 28 if exact else 0)
                           + sum(5 + min(len(term), 9) for term in matches), row))
    ranked.sort(key=lambda entry: -entry[0])
    if not ranked:
        return []
    return [row for score, row in ranked if score >= max(6, ranked[0][0] * 0.30)][:3]


def advisor_intent(request: AdvisorChatRequest, data: DataSnapshot, index: list[dict]):
    message = key(request.message)
    directions = direction_matches(message, data.directions.directions)
    policies = policy_matches(message, index)
    if re.search(UNDECIDED_PATTERN, message) and ("看看所有方向" in message or not directions and not policies):
        return "undecided_explore_all", [], []
    policy_directions = {"overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"}
    if policies and (not directions or (not re.search(DIRECTION_CUE_PATTERN, message) and (
        re.search(POLICY_CUE_PATTERN, message) or all(row.direction_id in policy_directions for row in directions)
    ))):
        return "policy_guidance", [], policies
    if re.search(FOLLOW_UP_PATTERN, message) and not re.search(r"换(?:个|成)|改(?:问|成)|另外|转向", message):
        context = [request.profile_context, *(turn.content for turn in request.history if turn.role == "user")]
        for previous in reversed(context):
            prior = direction_matches(key(previous), data.directions.directions)
            if prior and (
                not directions
                or (
                    re.search(r"我(?:现在|目前)?(?:只会|只学过|会一点)", message)
                    and not re.search(r"想(?:改|转|换)?学|改学|改成|换学|转向", message)
                )
            ):
                directions = prior
                break
            if prior or policies:
                break
            prior_policies = policy_matches(key(previous), index)
            if prior_policies and not directions:
                return "policy_guidance", [], prior_policies
    if directions:
        return "targeted_recommendation", directions, policies
    return "general_guidance", [], []


def related_policy_rows(directions, index, limit=2):
    topics = {
        "升学体制与留学": "大创 立项" if "dachuang" in directions[0].direction_id else "苏大交换生 留学",
        "经管与法政": "考公 选调" if "civil_service" in directions[0].direction_id else "大创 立项",
        "理工科研": "大创 立项",
    }
    return policy_matches(topics.get(directions[0].domain_group, "大创 双创学分"), index)[:limit]


CAREER_CUE_PATTERN = r"就业|工作|实习|岗位|校招|秋招|求职|职业|面试|\bjd\b"


def rank_outlets(data, major_id, message, directions=(), *, include_fallback=False):
    major = data.majors.get(major_id)
    words = _query_words(message)
    matches = {}
    for direction in directions:
        for rank, row in enumerate(match_direction_resources(direction, data).matched_outlets):
            matches[row.outlet_id] = max(matches.get(row.outlet_id, 0), 24 - rank * 2)

    def score(row):
        title = key(row.title)
        # Bilingual titles and slash-separated specialties can be cited independently.
        names = [key(part) for part in re.split(r"[/（(]", row.title) if len(part.strip()) > 2]
        exact = any(term_in(name, message) for name in names)
        skills = key(" ".join(outlet_skills(row)))
        related = major and major_match(row.related_majors, major_id, major.major_name)
        return (60 * exact + 12 * bool(related) + matches.get(row.outlet_id, 0)
                + min(20, 4 * len(words & _query_words(title))) + min(10, len(words & _query_words(skills))))

    ranked = sorted(data.outlets, key=score, reverse=True)
    if include_fallback or re.search(CAREER_CUE_PATTERN, message):
        return ranked[:5]
    return [row for row in ranked if matches.get(row.outlet_id) or score(row) >= 60][:5]


def structured_reply(request: AdvisorChatRequest, data: DataSnapshot) -> AdvisorChatResponse | None:
    index = policy_index(data.policies)
    mode, directions, policies = advisor_intent(request, data, index)
    if mode == "general_guidance":
        outlets = rank_outlets(data, request.major_id, key(request.message))
        if outlets:
            return AdvisorChatResponse(
                intent_mode="targeted_recommendation", recommended_outlets=outlets,
                reply=f"可以先对照「{outlets[0].title}」的岗位要求与四年路线，挑一项必备技能做成小项目。",
                follow_up_questions=[f"「{outlets[0].title}」的入门项目可以怎么做？", "我该怎么安排实习投递和作品集？"],
            )
        return None
    if mode == "undecided_explore_all":
        representatives = {}
        for row in data.directions.directions:
            representatives.setdefault(row.domain_group, row)
        return AdvisorChatResponse(
            intent_mode=mode, show_all_directions_picker=True, recommended_directions=list(representatives.values()),
            reply="还没想好很正常。可以先挑一件愿意试的小事：写个小工具、做一款游戏、跑一次实验，或者策划一期内容。"
                  "下面按领域整理了学习方向，点一个就能继续聊。也可以告诉我，最近哪门课、哪次活动或哪件事让你有点好奇？",
            follow_up_questions=["我想试做机器人或单片机，应该先学什么？", "我喜欢分析和写作，想看看数据分析和新媒体。"],
            suggested_actions=["从全景方向选择盘挑一个方向试着了解。"],
        )

    citations = []
    labs, competitions = [], []
    if directions:
        for item in directions:
            citations.append(CitedSource(title=item.name, url=item.source_url, status=item.confidence_status, collected_at=item.collected_at))
        details = [match_direction_resources(item, data) for item in directions]
        # Interleave results so a question about two fields surfaces resources from both.
        def interleave(attribute, id_field):
            items = {}
            for group in zip_longest(*(getattr(detail, attribute) for detail in details)):
                for row in group:
                    if row is not None:
                        items.setdefault(getattr(row, id_field), row)
            return list(items.values())[:5]

        labs = interleave("matched_labs", "lab_id")
        competitions = interleave("matched_competitions", "comp_id")
        policies = (policies or related_policy_rows(directions, index))[:2]
        lead = directions[0]
        message = key(request.message)
        if re.search(r"零基础|没基础|只会|从哪|新手", message):
            reply = f"先从「{lead.name}」的起步阶段做一个小练习：{lead.what_to_do[0]}" if lead.what_to_do else lead.summary
        elif re.search(r"进组|课题组|科研", message) and labs:
            skills = "、".join(lead.recommended_skills[:3])
            reply = (f"可以沿「{lead.name}」来准备进组。先用一个小项目展示{skills}，"
                     f"再对照{labs[0].advisor_name}老师等课题组的公开研究方向和入门技能。")
        elif re.search(r"参赛|比赛|竞赛", message) and competitions:
            reply = f"可以从「{lead.name}」做一个能展示的项目，再核对「{competitions[0].name}」的当年赛程与组队要求。"
        else:
            reply = f"可以先从「{lead.name}」入手。{lead.tagline or lead.summary}。下面可以对照校内基础课、课外练习和相关课题组。"
        actions = ["试做方向卡上的一个起步项目，再决定是否深入。"]
        questions = [f"我目前是零基础，「{lead.name}」应该先学什么？", f"「{lead.name}」如果想进组，怎样准备作品和自荐？"]
    else:
        reply = "\n".join(f"{row['title']}：{row['summary']}" for row in policies)
        reply += "\n具体资格、材料和截止时间请对照当年正式通知。"
        actions = ["打开对应政策页，对照官方通知核对条件、材料和时间。"]
        questions = [f"「{policies[0]['name']}」我可以先准备哪些材料？"] if policies else []

    citations.extend(CitedSource(
        title=row["title"], url=row["source_url"], collected_at=row["collected_at"],
        status=row["confidence_status"] + (" · 待复核（采集已超过90天）" if row["stale_warning"] else ""),
    ) for row in policies if is_http_url(row["source_url"]))
    return AdvisorChatResponse(
        reply=reply, intent_mode=mode, recommended_directions=directions, recommended_labs=labs,
        recommended_outlets=rank_outlets(data, request.major_id, key(request.message), directions),
        recommended_competitions=competitions, suggested_actions=actions, follow_up_questions=questions,
        cited_sources=[source for source in citations if is_http_url(source.url)],
        policy_cards=[{field: row[field] for field in ("title", "summary", "policy_tab", "source_url", "confidence_status", "collected_at",
                                                      "policy_view", "policy_target_tab", "policy_section_id")}
                      for row in policies],
    )

INTERVIEW_GOALS = {
    "direct_employment": ("直接找工作", "就业", "工作", "实习", "校招"),
    "postgrad_exam": ("国内考研", "考研", "跨考"),
    "postgrad_recommend": ("保研推免", "保研", "推免", "研支团"),
    "civil_service": ("考公选调", "考公", "公务员", "选调", "省考", "国考"),
    "study_abroad": ("海外留学", "留学", "出国", "交换"),
    "research_lab": ("进课题组科研", "进组", "科研", "课题组"),
    "entrepreneurship": ("创新创业", "创业", "大创", "双创"),
    "undecided": ("目前迷茫没想好", "迷茫", "没想好", "不知道", "不确定"),
    "major_transfer": ("转专业",),
    "scholarship": ("奖学金", "国奖"),
}
INTERVIEW_INTERESTS = (
    "编程语言（Python / Java / C++）", "AI 与深度学习", "游戏 / Unity / 图形学", "单片机 / 硬件",
    "金融量化", "法学合规", "生物医药", "化学与材料", "传媒与交互设计", "数学建模",
)
INTERVIEW_LEVELS = ("零基础", "有一些基础", "做过课程项目", "有实习或科研经验")
INTERVIEW_LEVEL_PATTERN = r"(?:我(?:是|现在|目前)?\s*)?(?:零基础|有一些基础|做过课程项目|有实习或科研经验|没基础|没有基础|不会|小白)"
GOAL_REVISION_PATTERN = r"(?:决定|确定|明确|改成|改为|转向|想清楚|选定)"
INTERVIEW_STAGE_ADVICE = (
    "本学期先核对通识与专业基础课，选一项技能做一份两周内能完成的作品。",
    "把已修核心课和项目整理成清单，本学期做一项可展示的成果，并试一次组队或进组。",
    "倒排实习、推免或备考的关键节点，本月补齐一项主要能力并核对报名材料。",
    "把毕业学分、实习或升学节点排进同一张日历，本周落实最近的一项交付。",
    "核对毕业与实践学分，把毕业审核、实习交付和升学就业材料排入日程。",
)
INTERVIEW_QUESTIONS = (
    "你现在读大几，在哪个学院学什么专业？可以检索专业，也可以直接告诉我。",
    "你毕业后更倾向哪条路？工作、考研、保研、考公、留学、进组和创业都可以多选，还没想好也可以。",
    "你对哪些方向或工具感兴趣？目前是零基础，还是已经学过课程、做过项目？",
    "还有什么想一起规划？比如转专业、大一入党、奖学金、大创或通识与新生研讨课选课。",
)


def interview_policy_cards(policies):
    advanced = policies.all_advancement.get("sections", {})
    public_rows = advanced.get("public_sector_and_grassroots", {}).get("items", [])
    credit = policies.curriculum_credit_rules.get("general_education_electives", {})
    categories = credit.get("mandatory_category_requirements")
    art = next((row for row in categories if isinstance(row, dict) and row.get("is_hard_requirement")), {}) if isinstance(categories, list) else {}
    seminar = policies.curriculum_credit_rules.get("freshman_seminar", {})
    return [
        {"topic": topic, "title": title, "summary": str(summary), "policy_tab": tab,
         **policy_destination(tab),
         "source_url": source.get("source_url", ""), "confidence_status": source.get("confidence_status", "待核实"),
         "collected_at": source.get("collected_at", "")}
        for topic, title, summary, tab, source in (
            ("credits", "通识选修、美育与新生研讨课",
             " ".join(filter(None, (credit.get("total_credits_note"), art.get("rule_detail"), seminar.get("typical_credits")))),
             "curriculum_credit_rules", credit),
            ("postgrad_exam", "国内考研全景", "核对目标院校初试科目、学硕与专硕、跨考和调剂条件。",
             "domestic_kaoyan", policies.advancement.get("postgrad_entrance_exam", {})),
            ("postgrad_recommend", "保研推免全通道", "查看普通推免、研支团、行政专项及直博通道，对照学院加分口径。",
             "postgrad_recommendation", advanced.get("baoyan_tuimian", {})),
            ("civil_service", "国考与江苏省考", "按岗位表核对专业代码、学历与应届身份。",
             "public_exams", next(iter(public_rows), {})),
            ("xuandiao", "江苏名校优生与乡镇选调", "按两批次分别核对身份、学校和岗位申请条件。",
             "xuandiao", next(iter(public_rows[1:]), {})),
            ("grassroots", "军队文职、西部计划与三支一扶", "比较基层项目的服务周期、报名资格与考核安排。",
             "grassroots", next(iter(public_rows[2:]), {})),
            ("study_abroad", "海外与港澳台留学", "对照苏大校际交换、CSC 资助和各地申请时间轴。",
             "study_abroad", locate_policy_source(policies.study_abroad.get("suda_exchange_programs")) or {}),
            ("party", "入团与入党五阶段", "从组织关系或入团申请开始，按学院安排核对团推优与入党各阶段。",
             "party_youth_league", locate_policy_source(policies.party_youth_league.get("party_membership")) or {}),
            ("volunteer", "学生干部与志愿时长", "核对岗位职责、志愿记录与学院综测认定规则。",
             "student_work_and_volunteer_strategy", policies.advancement.get("student_work_and_volunteer_strategy", {})),
            ("scholarship", "苏大奖学金", "核对各奖项金额、成绩要求、名额与材料。",
             "scholarships", next(iter(policies.scholarships), {})),
            ("entrepreneurship", "大创、双创学分与孵化", "查看申报、结题、孵化与双创学分折抵细则。",
             "entrepreneurship", policies.entrepreneurship.get("dachuang_program", {})),
            ("major_transfer", "书院选拔、转专业与学业预警", "核对二次选拔、转专业、辅修及毕业学位要求。",
             "all_advancement", next(iter(advanced.get("campus_elevation_and_selection", {}).get("items", [])), {})),
        ) if summary and source
    ]


INTERVIEW_POLICY_TERMS = {
    "party": POLICY_TERMS["party_youth_league"],
    "volunteer": POLICY_TERMS["student_work_and_volunteer_strategy"],
    "xuandiao": ("选调", "名校优生"),
    "grassroots": ("文职", "西部计划", "三支一扶", "基层"),
    "major_transfer": POLICY_TERMS["all_advancement"],
}


def conduct_interview(request: AdvisorInterviewRequest, data: DataSnapshot, guardrail: Guardrail) -> AdvisorInterviewResponse:
    majors = data.majors_catalog.majors
    major_names = {row.major_name for row in majors}
    clean, passed = guardrail.filter_fields(request.model_dump(), major_names=major_names)
    intake_fields = clean["intake"]
    for field in ("major_id", "major_name", "college", "skill_level"):
        if isinstance(intake_fields[field], str):
            intake_fields[field] = intake_fields[field][:150]
    intake_fields["extra_notes"] = intake_fields["extra_notes"][:2400]
    intake = AdvisorIntake.model_validate(intake_fields)
    answer = clean["user_input"][:1200].strip()
    query = key(answer)
    grade = intake.grade
    if intake.step == 1 and query:
        match = re.search(r"(?:大|本科)(?:学)?([一二三四五1-5])|([1-5])年级", query)
        if match:
            grade = "一二三四五12345".index(match[1] or match[2]) % 5 + 1

    chosen = next((row for row in majors if intake.major_id and key(row.major_id) == key(intake.major_id)), None)
    if not chosen:
        matches = [row for row in majors if (
            intake.major_name and key(row.major_name) == key(intake.major_name)
            or intake.step == 1 and any(term_in(key(name), query) for name in (row.major_name, row.major_id))
        ) and (not intake.college or intake.college == row.college)]
        chosen = max(matches, key=lambda row: len(row.major_name), default=None)
    eligible_grades = 5 if chosen and chosen.duration_years >= 5 else 4
    if grade and grade > eligible_grades and chosen:
        grade = None
    goals = list(dict.fromkeys([*(goal for goal in intake.primary_goals if goal in INTERVIEW_GOALS),
                                *(goal for goal, terms in INTERVIEW_GOALS.items()
                                  if (intake.step in (2, 4) or re.search(GOAL_REVISION_PATTERN, query))
                                  and any(term_in(key(term), query) for term in terms))]))
    if any(goal != "undecided" for goal in goals):
        goals = [goal for goal in goals if goal != "undecided"]
    interests = [interest[:100] for interest in intake.interest_areas]
    if intake.step == 3 and answer:
        interest_text = re.sub(INTERVIEW_LEVEL_PATTERN, "", answer).strip(" ，,。；;、!?！？")
        matches = direction_matches(key(interest_text), data.directions.directions)
        interests.extend(row.name for row in matches)
        if not matches and interest_text:
            interests.append(interest_text[:100])
    interests = list(dict.fromkeys(interests))[:24]
    level = next((level for level in INTERVIEW_LEVELS if intake.step == 3 and level in answer), intake.skill_level)
    if intake.step == 3 and any(term in answer for term in ("没基础", "没有基础", "不会", "小白")):
        level = "零基础"
    step = intake.step
    completed = bool(grade and chosen and (request.generate_now or step == 4))
    if not grade or not chosen:
        step = 1
    elif not completed:
        if step == 1 or step == 2 and goals or step == 3 and (interests or level or answer):
            step += 1
    notes = "。".join(filter(None, (intake.extra_notes, answer if completed or step > intake.step else "")))[:2400]

    intake = AdvisorIntake(
        step=step, grade=grade, major_id=chosen.major_id if chosen else None, major_name=chosen.major_name if chosen else None,
        college=chosen.college if chosen else None, primary_goals=goals, interest_areas=interests, skill_level=level, extra_notes=notes,
    )
    if not completed:
        question = INTERVIEW_QUESTIONS[step - 1]
        if step == 2 and chosen:
            question = f"从{chosen.major_name}出发，" + question
        if step == 3 and goals:
            question = f"围绕{'、'.join(INTERVIEW_GOALS[goal][0] for goal in goals)}，" + question
        if step == 4:
            goal_names = "、".join(INTERVIEW_GOALS[goal][0] for goal in goals)
            interest_names = "、".join(interests[:3])
            question = (f"你目前是{GRADE_LABELS[grade - 1]}{chosen.major_name}，在考虑{goal_names}。"
                        + (f"你提到的兴趣有{interest_names}。" if interest_names else "") + question)
        choices = {
            1: {"grade": [{"value": str(i), "label": label} for i, label in enumerate(GRADE_LABELS[:eligible_grades], 1)]},
            2: {"primary_goals": [{"value": goal, "label": terms[0]} for goal, terms in list(INTERVIEW_GOALS.items())[:8]]},
            3: {"interest_areas": [{"value": label, "label": label} for label in INTERVIEW_INTERESTS],
                "skill_level": [{"value": label, "label": label} for label in INTERVIEW_LEVELS]},
            4: {"extra_notes": [{"value": label, "label": label} for label in ("转专业", "入团入党", "奖学金", "大创", "通识与新生研讨课")]},
        }
        question, output_passed = guardrail.filter_text(question)
        return AdvisorInterviewResponse(intake=intake, question=question, reply=question,
                                        guardrail_passed=passed and output_passed, quick_options=choices[step])

    focus = key(" ".join([*interests, notes]))
    context = key(" ".join([chosen.major_name, *chosen.recommended_career_keywords,
                            *(INTERVIEW_GOALS[goal][0] for goal in goals)]))
    directions = (direction_matches(focus, data.directions.directions)
                  or direction_matches(context, data.directions.directions))
    outlet_query = focus or context
    if not directions:
        outlets = rank_outlets(data, chosen.major_id, outlet_query, include_fallback=True)
        lookup = key(" ".join(row.title + " " + " ".join(row.must_have_skills) for row in outlets[:2]))
        directions = direction_matches(lookup, data.directions.directions) or data.directions.directions[:1]
    outlets = rank_outlets(data, chosen.major_id, outlet_query, directions, include_fallback=True)
    details = [match_direction_resources(row, data) for row in directions]

    labs = {row.lab_id: row for d in details for row in d.matched_labs}
    competitions = {row.comp_id: row for d in details for row in d.matched_competitions}
    ordered_labs = sorted(data.labs, key=lambda row: (
        row.lab_id not in labs, not major_match(row.related_majors, chosen.major_id, chosen.major_name),
    ))
    selected_labs = []
    colleges = set()
    for row in [*labs.values(), *ordered_labs]:
        if row.college not in colleges:
            selected_labs.append(row)
            colleges.add(row.college)
        if len(selected_labs) == 4:
            break
    selected_labs.extend(row for row in ordered_labs if row not in selected_labs)
    appropriate = sorted(data.competitions, key=lambda row: (
        not major_match(row.related_majors, chosen.major_id, chosen.major_name),
        GRADE_LABELS[grade - 1] not in row.suitable_grades,
        row.tier != ("T3" if grade == 1 else "T1"),
    ))
    selected_competitions = list({row.comp_id: row for row in [*competitions.values(), *appropriate]}.values())[:4]

    topics = {"credits", *goals}
    topics.update(topic for topic, terms in INTERVIEW_POLICY_TERMS.items() if any(term_in(key(term), focus) for term in terms))
    if "civil_service" in topics:
        topics.add("xuandiao")
    cards = [{k: v for k, v in row.items() if k != "topic"} for row in interview_policy_cards(data.policies) if row["topic"] in topics]
    undecided = "undecided" in goals or not goals and bool(re.search(UNDECIDED_PATTERN, query))
    representatives = {group: next(row for row in data.directions.directions if row.domain_group == group)
                       for group in dict.fromkeys(row.domain_group for row in data.directions.directions)}
    goal_names = "、".join(INTERVIEW_GOALS[goal][0] for goal in goals) or "探索毕业方向"
    summary = f"你现在是{GRADE_LABELS[grade - 1]}{chosen.major_name}，当前主线是{goal_names}。{INTERVIEW_STAGE_ADVICE[grade - 1]}"
    if directions:
        lead = directions[0]
        foundation = "、".join(lead.what_to_learn.campus_foundations[:2])
        summary += f"先沿「{lead.name}」做一次小实践。"
        if foundation:
            summary += f"课内可优先补齐{foundation}。"
        if level:
            summary += "从一个可复现的练习起步，记录遇到的问题。" if level == "零基础" else "选已有作品做一轮改进，把过程和结果整理成可分享的材料。"
    if undecided:
        summary += "可以从全景方向盘选两项尝试，再根据体验收窄方向。"
    questions = [f"我的{chosen.major_name}培养方案中，哪些课可以作为下一步的基础？",
                 "怎样把推荐的竞赛或课题组安排到这个学期？"]
    if outlets:
        questions.insert(0, f"我想了解「{outlets[0].title}」，应该先补哪项技能？")
    safe, output_passed = guardrail.filter_fields({"diagnosis_summary": summary, "follow_up_questions": questions, "policy_cards": cards})
    return AdvisorInterviewResponse(
        intake=intake, completed=True, reply=safe["diagnosis_summary"], **safe,
        intent_mode="undecided_explore_all" if undecided else "targeted_recommendation", show_all_directions_picker=undecided,
        recommended_directions=list(representatives.values()) if undecided else directions,
        recommended_outlets=outlets, recommended_labs=selected_labs[:4], recommended_competitions=selected_competitions,
        guardrail_passed=passed and output_passed,
    )
