"""Conversational advisor engine: intent routing, outlet ranking, and structured replies."""
from itertools import zip_longest
import re
from urllib.parse import urlencode

from ...career_sources import PORTAL_VERIFIED_AT
from ...data.provenance import is_http_url
from ...data.repository import DataSnapshot
from ...schemas import AdvisorChatRequest, AdvisorChatResponse, CitedSource, OutletItem
from ..advisor_report import enrich
from ..catalog_query import (
    direction_matches,
    filter_graduate_programs,
    filter_outlets,
    filter_yrd_companies,
    match_direction_resources,
    recommend_labs,
)
from ..intent_nlu import (
    SUPPLEMENT_RULES,
    stated_grade,
    stated_major,
    supplement_features,
    understand_query,
    weekly_budget,
)
from ..text_matching import BROAD_TERMS, exclusion_penalty, key, major_fit, outlet_skills, skill_tokens, term_in
from .interview_options import (
    ACADEMIC_PACES,
    INTERVIEW_GOALS,
    INTERVIEW_LEVELS,
    INTERVIEW_STAGE_ADVICE,
    SPECIAL_CONCERNS,
    diverse_labs,
    major_ranked_directions,
    skill_gap,
    stated_skills,
)
from .policy_index import (
    DIRECTION_CUE_PATTERN,
    FOLLOW_UP_PATTERN,
    POLICY_CUE_PATTERN,
    PROFILE_INTRO_PATTERN,
    UNDECIDED_PATTERN,
    _query_words,
    direct_aid_matches,
    grounded_takeaways,
    policy_index,
    policy_matches,
    related_policy_rows,
    startup_policy_cards,
)

CAREER_CUE_PATTERN = r"就业|工作|实习|岗位|校招|秋招|求职|职业|面试|\bjd\b"
FRESH_GRAD_CUE = re.compile(
    r"应届生(?:招聘|校招|要求|条件|门槛|怎么准备|要会什么|需要什么技能)|应届(?:毕业)?生.{0,12}(?:要求|门槛|笔试|考什么)"
    r"|(?:校招|校园招聘|秋招|春招).{0,12}(?:笔试|测评|考试|考什么|要求)|机考"
)

FRESH_GRAD_REFERENCE = "应届生校招核心备考参考（对照主流企业公开校招口径整理，具体届别与笔面试形式请以目标单位当届官网公告为准）"
FRESH_GRAD_PROMPT = "如果你有目标岗位，可以告诉我岗位名称，我会按该岗位细化备考建议。"
ROLE_LANGUAGES = {"python", "java", "golang", "cpp", "csharp", "javascript", "typescript", "rust", "kotlin", "swift"}
ROLE_TERMS = re.compile(r"后端|前端|笔译|口译|本地化|公务员|选调|律师|法务|医师|护理|会计|审计|测试|产品经理")


def viable_directions(rows, signals):
    blocked = set(signals["downweight_direction_ids"])
    for tag in signals["excluded_tags"]:
        blocked.update(SUPPLEMENT_RULES["exclude_directions"].get(tag, ()))
    return [row for row in rows if row.direction_id not in blocked]


def fresh_grad_query(message):
    return skill_tokens(message) & ROLE_LANGUAGES, set(ROLE_TERMS.findall(message))


def fresh_grad_role_score(row, query):
    languages, roles = query
    known = skill_tokens(row.title)
    if languages and not languages.intersection(known):
        return -1
    target = row.title + row.category
    overlap = sum(role in target for role in roles)
    if roles and not overlap:
        return -1
    return 10 * len(languages.intersection(known)) + overlap


def fresh_grad_citations(row):
    if row.fresh_grad_requirements is None:
        return []
    return [
        CitedSource(title=link.name, url=link.url, status="官方招聘入口", collected_at=PORTAL_VERIFIED_AT)
        for link in row.fresh_grad_requirements.recruitment_source_links
    ]


def suitable_outlet(row, avoid):
    if "no_high_ai_risk" in avoid and row.ai_impact_warning and row.ai_impact_warning.risk_level == "高冲击预警":
        return False
    if "no_hardware" in avoid and re.search("硬件|单片机|嵌入式|FPGA|电路|芯片|半导体", row.title + row.category):
        return False
    return not ("no_heavy_coding" in avoid and re.search(
        r"开发|程序员|算法工程|前端|后端|软件工程|架构师|编程|全栈|系统工程", row.title
    ))


def rank_outlets(data, major_id, message, directions=(), *, include_fallback=False, excluded_keywords=(),
                 preferred_categories=(), career_filters=None, interview_prep=False, excluded_career_filters=None, avoid=()):
    major = data.majors.get(major_id)
    words = _query_words(message)
    query_tokens = skill_tokens(message) - BROAD_TERMS
    matches = {}
    for direction in directions:
        for rank, row in enumerate(match_direction_resources(direction, data).matched_outlets):
            matches[row.outlet_id] = max(matches.get(row.outlet_id, 0), 44 - rank * 3)

    def score(row):
        title = key(row.title)
        names = [key(part) for part in re.split(r"[/（(]", row.title) if len(part.strip()) > 2]
        exact = any(term_in(name, message) for name in names)
        skills = key(" ".join(outlet_skills(row)))
        related = major_fit(row.related_majors, major_id, major.major_name) if major else 0
        title_token_hits = len(query_tokens & skill_tokens(row.title)) if query_tokens else 0
        return (
            60 * exact + 5 * related + matches.get(row.outlet_id, 0)
            + min(24, 10 * title_token_hits)
            + 8 * (row.category in preferred_categories)
            + 8 * (interview_prep and bool(row.interview_rounds))
            + min(20, 4 * len(words & _query_words(title))) + min(10, len(words & _query_words(skills)))
            - exclusion_penalty(excluded_keywords, row.title, row.role_summary, skills, *row.jd_core_requirements)
        )

    candidates = filter_outlets(data, **career_filters) if career_filters else data.outlets
    candidates = [
        row for row in candidates
        if not any(getattr(row, field) in values for field, values in (excluded_career_filters or {}).items())
    ]
    candidates = [row for row in candidates if suitable_outlet(row, avoid)]
    if FRESH_GRAD_CUE.search(message):
        query = fresh_grad_query(message)
        exact_names = {row.outlet_id for row in candidates if key(row.title) in message}
        candidates = [row for row in candidates if row.fresh_grad_requirements]
        if any(query) or exact_names:
            return sorted(
                (row for row in candidates if row.outlet_id in exact_names or fresh_grad_role_score(row, query) >= 0),
                key=lambda row: (row.outlet_id in exact_names, fresh_grad_role_score(row, query), score(row)),
                reverse=True,
            )[:5]
        if major:
            return sorted(
                (row for row in candidates if major_fit(row.related_majors, major_id, major.major_name) >= 2),
                key=lambda row: (major_fit(row.related_majors, major_id, major.major_name), score(row)),
                reverse=True,
            )[:5]
        return []
    ranked = sorted(candidates, key=score, reverse=True)
    if (include_fallback or career_filters or excluded_career_filters or interview_prep
            or re.search(CAREER_CUE_PATTERN, message) or FRESH_GRAD_CUE.search(message)):
        return ranked[:5]
    return [row for row in ranked if matches.get(row.outlet_id) or score(row) >= 60][:5]


def competition_schedule(competitions) -> str:
    return "\n".join(
        f"「{row.name}」{row.tier} {row.hard_tech_track}｜"
        f"报名：{row.registration_window or '查当年通知'}；决赛：{row.final_window or '查当年通知'}。"
        for row in competitions
    )


def competition_citations(competitions):
    return [
        CitedSource(
            title=row.name, url=row.official_url or row.source_url,
            status=row.confidence_status, collected_at=row.collected_at,
        )
        for row in competitions if is_http_url(row.official_url or row.source_url)
    ]


def fresh_grad_highlights(outlet: OutletItem) -> list[str]:
    if (requirements := outlet.fresh_grad_requirements) is None:
        return []
    lines = [FRESH_GRAD_REFERENCE]
    if requirements.campus_exam_format:
        lines.append(f"典型校招考核形式：{requirements.campus_exam_format}")
    if requirements.must_pass_core:
        lines.extend(["应届生核心备考主题", *(f"• {item}" for item in requirements.must_pass_core[:2])])
    return lines


def outlet_guidance(outlet: OutletItem, career_filters: dict[str, str], interview_prep: bool, *,
                    fresh_grad: bool = False) -> str:
    lines = [f"可以先对照「{outlet.title}」准备。"]
    if ("degree_preference" in career_filters or interview_prep) and outlet.degree_note:
        lines.append(f"{outlet.degree_preference}。{outlet.degree_note}")
    if "cross_major_difficulty" in career_filters and outlet.cross_major_bridge:
        lines.append(f"{outlet.cross_major_difficulty}。{outlet.cross_major_bridge}")
    if "suzhou_ecosystem_fit" in career_filters and outlet.suzhou_cluster_note:
        lines.append(f"{outlet.suzhou_ecosystem_fit}。{outlet.suzhou_cluster_note}")
    if fresh_grad:
        lines.extend(fresh_grad_highlights(outlet))
    if interview_prep and outlet.interview_rounds:
        lines.append("校招面试备考")
        for stage in outlet.interview_rounds:
            lines.append(f"{stage.round}｜{stage.focus}")
            if stage.sample_questions:
                question = stage.sample_questions[0]
                lines.append(f"模拟题：{question.q}\n答题思路：{question.tip}")
    return "\n".join(lines)


def advisor_intent(request: AdvisorChatRequest, data: DataSnapshot, index: list[dict], signals=None):
    if signals is None:
        signals = understand_query(request.message, data, major_id=request.major_id)
    message = re.sub(PROFILE_INTRO_PATTERN, "", signals["positive_text"])
    if direct_aid := direct_aid_matches(message, index):
        return "policy_guidance", [], direct_aid
    directions = direction_matches(
        message, viable_directions(data.directions.directions, signals), semantic_ids=signals["direction_ids"],
        alternative_ids=signals["recommended_direction_ids"], excluded_ids=signals["downweight_direction_ids"],
        excluded_keywords=signals["downweight_keywords"],
    )
    policies = policy_matches(message, index)
    for tab in signals["policy_tabs"]:
        if not any(row["policy_tab"] == tab for row in policies):
            expansion = (
                "国家助学金 家庭经济困难认定" if tab == "financial_aid"
                else key(" ".join([*signals["canonical_intents"], *signals["keywords"]]))
            )
            policies.extend(policy_matches(expansion, index, allowed_tabs={tab})[:1])
    career_intent = (
        signals["career_filters"] or signals["excluded_career_filters"] or signals["interview_prep"]
        or FRESH_GRAD_CUE.search(message)
    )
    if career_intent and not (signals["competition_ids"] or signals["competition_tracks"]) and any(
        row["policy_tab"] in signals["policy_tabs"] for row in policies
    ):
        return "policy_guidance", [], [row for row in policies if row["policy_tab"] in signals["policy_tabs"]]
    if signals["competition_ids"] or signals["competition_tracks"] or signals["gentle_notes"] or career_intent:
        return "targeted_recommendation", directions, policies
    if (re.search(UNDECIDED_PATTERN, message) and not re.search("课题组|实验室|进组", message)
            and ("看看所有方向" in message or not policies and not signals["direction_ids"]
                 and not any(row.name in message for row in directions))):
        return "undecided_explore_all", [], []
    policy_directions = {"overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"}
    explicit_direction = any(f"「{key(row.name)}」" in message or f"“{key(row.name)}”" in message for row in directions)
    if policies and not explicit_direction and (not directions or (not re.search(DIRECTION_CUE_PATTERN, message) and (
        re.search(POLICY_CUE_PATTERN, message) or signals["policy_tabs"]
        or all(row.direction_id in policy_directions for row in directions)
    ))):
        return "policy_guidance", [], policies
    if re.search(FOLLOW_UP_PATTERN, message) and not re.search(r"换(?:个|成)|改(?:问|成)|另外|转向", message):
        context = [request.profile_context, *(turn.content for turn in request.history if turn.role == "user")]
        for previous in reversed(context):
            prior = direction_matches(re.sub(PROFILE_INTRO_PATTERN, "", key(previous)), data.directions.directions)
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
    return ("policy_guidance", [], policies) if policies else ("general_guidance", [], [])


def _anchor(data, message, history):
    ref = re.search(SUPPLEMENT_RULES["reference"], message)
    if not ref:
        return None
    position = "一二三四五12345".index(ref[1]) % 5 if ref[1] else 0
    groups = [
        ("方向", data.directions.directions, "name", "recommended_directions"),
        ("岗位|工作", data.outlets, "title", "recommended_outlets"),
        ("课题组|实验室", data.labs, "lab_name", "recommended_labs"),
        ("竞赛|比赛|赛事", data.competitions, "name", "recommended_competitions"),
    ]
    target = next((field for pattern, _, _, field in groups if re.search(pattern, message)), None)
    names = {
        key(getattr(row, attr)): (field, row, getattr(row, attr))
        for _, rows, attr, field in groups if not target or target == field for row in rows
    }
    for turn in reversed(history):
        if turn.role == "assistant":
            hits = list(dict.fromkeys(key(word) for word in re.findall(r"「([^」]+)」", turn.content) if key(word) in names))
            if hits:
                return names[hits[position]] if position < len(hits) else None
    return None


def general_reply(data, request):
    major = data.majors.get(request.major_id)
    sources = []
    if major:
        courses = [c.name for c in major.courses if c.recommended_semester in (request.grade * 2 - 1, request.grade * 2)]
        reply = f"可以先从{major.major_name}培养方案核对课程与先修关系。"
        if courses:
            reply += "当前年级可查看 " + "、".join(courses[:5]) + "。"
        if is_http_url(major.source_url):
            sources.append(CitedSource(
                title=major.major_name + "培养方案", url=major.source_url,
                status=major.confidence_status, collected_at=major.collected_at,
            ))
    else:
        reply = "可以先告诉我你感兴趣的一门课、做过的小项目，或正在考虑的比赛。我可以帮你对照学习方向。"
    return AdvisorChatResponse(
        reply=reply, cited_sources=sources,
        suggested_actions=["补充感兴趣的课程、赛事或课题组名称。"],
        follow_up_questions=["我还没想好，帮我看看所有方向。", "我想先了解怎么准备科研进组。"],
    )


def _core_reply(request, data, signals, known):
    index = policy_index(data.policies)
    mode, directions, policies = advisor_intent(request, data, index, signals)
    excluded = signals["downweight_keywords"]
    response_signals = {"understood_signals": signals["understood_signals"], "excluded_notes": signals["gentle_notes"]}
    lab_query = bool(re.search(r"课题组|进组|实验室|科研团队", request.message))
    if mode == "general_guidance" and (
        lab_query and data.intent_taxonomy or signals["canonical_intents"] or known
        or signals["catalog_modules"] and re.search("学习方向|学什么", request.message)
    ):
        mode = "targeted_recommendation"
    if mode == "general_guidance":
        outlets = rank_outlets(data, request.major_id, key(request.message))
        if outlets:
            return AdvisorChatResponse(
                intent_mode="targeted_recommendation", recommended_outlets=outlets,
                reply=f"可以先对照「{outlets[0].title}」的岗位要求与四年路线，挑一项必备技能做成小项目。",
                follow_up_questions=[f"「{outlets[0].title}」的入门项目可以怎么做？", "我该怎么安排实习投递和作品集？"],
                top_three_actions=grounded_takeaways(outlets=outlets),
            )
        return None
    if mode == "undecided_explore_all":
        representatives = {}
        for row in data.directions.directions:
            representatives.setdefault(row.domain_group, row)
        return AdvisorChatResponse(
            **response_signals,
            intent_mode=mode, show_all_directions_picker=True, recommended_directions=list(representatives.values()),
            reply="还没想好很正常。可以先挑一件愿意试的小事：写个小工具、做一款游戏、跑一次实验，或者策划一期内容。"
                  "下面按领域整理了学习方向，点一个就能继续聊。也可以告诉我，最近哪门课、哪次活动或哪件事让你有点好奇？",
            follow_up_questions=["我想试做机器人或单片机，应该先学什么？", "我喜欢分析和写作，想看看数据分析和新媒体。"],
            suggested_actions=["从全景方向选择盘挑一个方向试着了解。"],
            top_three_actions=grounded_takeaways(),
        )

    citations = []
    labs, competitions = [], []
    if mode == "targeted_recommendation" and not directions and re.search("学习方向|学什么", request.message) and signals["catalog_modules"]:
        major = next((m for m in data.majors_catalog.majors if m.major_id == request.major_id), None)
        directions = viable_directions(major_ranked_directions(data, major), signals)[:3]
    if directions:
        for item in directions:
            citations.append(CitedSource(title=item.name, url=item.source_url, status=item.confidence_status, collected_at=item.collected_at))
        details = [match_direction_resources(item, data) for item in directions]

        def interleave(attribute, id_field):
            items_map = {}
            for group in zip_longest(*(getattr(detail, attribute) for detail in details)):
                for row in group:
                    if row is not None:
                        items_map.setdefault(getattr(row, id_field), row)
            return list(items_map.values())[:5]

        labs = interleave("matched_labs", "lab_id")
        competitions = interleave("matched_competitions", "comp_id")
        policies = policies or related_policy_rows(directions, index)
        lead = directions[0]
        message = key(request.message)
        if re.search(r"零基础|没基础|只会|从哪|新手", message):
            reply = f"先从「{lead.name}」的起步阶段做一个小练习：{lead.what_to_do[0]}" if lead.what_to_do else lead.summary
        elif re.search(r"进组|课题组|科研", message) and labs:
            skills = "、".join(lead.recommended_skills[:3])
            reply = (
                f"可以沿「{lead.name}」来准备进组。先用一个小项目展示{skills}，"
                f"再对照{labs[0].advisor_name}老师等课题组的公开研究方向和入门技能。"
            )
        elif re.search(r"参赛|比赛|竞赛", message) and competitions and not (signals["competition_ids"] or signals["competition_tracks"]):
            reply = f"可以从「{lead.name}」做一个能展示的项目，再核对「{competitions[0].name}」的当年赛程与组队要求。"
        else:
            reply = f"可以先从「{lead.name}」入手。{lead.tagline or lead.summary}。下面可以对照校内基础课、课外练习和相关课题组。"
        actions = ["试做方向卡上的一个起步项目，再决定是否深入。"]
        questions = [f"我目前是零基础，「{lead.name}」应该先学什么？", f"「{lead.name}」如果想进组，怎样准备作品和自荐？"]
    elif policies:
        reply = "\n".join(f"{row['title']}：{row['summary']}" for row in policies)
        reply += "\n具体资格、材料和截止时间请对照当年正式通知。"
        actions = ["打开对应政策页，对照官方通知核对条件、材料和时间。"]
        questions = [f"「{policies[0]['name']}」我可以先准备哪些材料？"] if policies else []
    else:
        reply = "可以从一项两周内能完成的小练习开始，结合本学期课程和感兴趣的主题再调整。"
        actions = []
        questions = ["你最想试哪类任务？", "本学期每周能投入多少课外时间？"]

    if lab_query or known or excluded:
        preferred_lab_ids = [row.lab_id for row in labs]
        interests = [
            *signals["keywords"],
            *(row.name for row in directions),
            *(kw for row in directions for kw in row.related_lab_keywords[:4]),
            *(skill for row in directions for skill in row.recommended_skills[:4]),
        ]
        infer = bool(re.search(UNDECIDED_PATTERN, request.message) and re.search("专业|培养方案|未来|会学", request.message)) or not (known or interests)
        ranked_labs = recommend_labs(
            data, major_id=request.major_id, known_skills=known, interests=interests,
            mode="undecided_major_infer" if infer else "skill_match", excluded_keywords=excluded,
            preferred_lab_ids=() if infer else preferred_lab_ids,
        )
        if lab_query and not directions and ranked_labs:
            reply += f" 可以看看「{ranked_labs[0].lab_name}」的研究方向与技能要求。"
        if known or excluded or not labs or infer:
            labs = diverse_labs(ranked_labs, limit=5, max_per_college=1 if infer else 2)
        else:
            annotated = {row.lab_id: row for row in ranked_labs}
            labs = [annotated[row.lab_id] for row in labs]
            if len(labs) < 3:
                selected_ids = {lab.lab_id for lab in labs}
                labs.extend(row for row in diverse_labs(ranked_labs, limit=5, max_per_college=2) if row.lab_id not in selected_ids)
                labs = labs[:5]
        citations.extend(
            CitedSource(title=row.lab_name, url=row.source_url, status=row.confidence_status, collected_at=row.collected_at)
            for row in labs[:2]
        )

    if signals["competition_ids"] or signals["competition_tracks"]:
        comp_by_id = {row.comp_id: row for row in data.competitions}
        competitions = [comp_by_id[comp_id] for comp_id in signals["competition_ids"]]
        if competitions:
            reply = competition_schedule(competitions) + "\n核对当年赛程、参赛资格和组队要求。\n" + reply
            if competitions[0].tier_reason:
                reply += f"\n「{competitions[0].name}」的定级依据：{competitions[0].tier_reason}"
        else:
            reply = "竞赛库暂时没有符合所选赛道与分档的条目。\n" + reply
    citations.extend(competition_citations(competitions))
    if directions and policies and (signals["gentle_notes"] or {"financial_aid", "military_service"} & set(signals["policy_tabs"])):
        reply += "".join(f"\n{row['title']}：{row['summary']}" for row in policies if row["policy_tab"] in signals["policy_tabs"])

    citations.extend(
        CitedSource(
            title=row["title"], url=row["source_url"], collected_at=row["collected_at"],
            status=row["confidence_status"] + (" · 待复核（采集已超过90天）" if row["stale_warning"] else ""),
        )
        for row in policies if is_http_url(row["source_url"])
    )
    career_filters, interview_prep = signals["career_filters"], signals["interview_prep"]
    excluded_career_filters = signals["excluded_career_filters"]
    fresh_grad = bool(FRESH_GRAD_CUE.search(signals["positive_text"]))
    outlets = rank_outlets(
        data, request.major_id, signals["positive_text"], directions, excluded_keywords=excluded,
        career_filters=career_filters, interview_prep=interview_prep,
        excluded_career_filters=excluded_career_filters, avoid=signals["excluded_tags"],
    )
    if career_filters or excluded_career_filters or interview_prep or fresh_grad:
        if outlets:
            lead = outlets[0]
            guidance = outlet_guidance(lead, career_filters, interview_prep, fresh_grad=fresh_grad)
            if fresh_grad:
                citations.extend(fresh_grad_citations(lead))
                if not any(fresh_grad_query(signals["positive_text"])) and key(lead.title) not in signals["positive_text"]:
                    guidance += "\n" + FRESH_GRAD_PROMPT
                    questions.insert(0, "你想准备哪个校招岗位？")
            reply = reply + "\n" + guidance if signals["competition_ids"] or signals["competition_tracks"] or mode == "policy_guidance" else guidance
            citations.append(CitedSource(
                title=lead.title, url=lead.source_url,
                status=lead.confidence_status, collected_at=lead.collected_at,
            ))
            if interview_prep and lead.interview_rounds:
                actions.insert(0, "按三轮校招面试练习，用自己的项目证据复盘每道题。")
        elif fresh_grad:
            reply += "\n" + FRESH_GRAD_PROMPT
            questions.insert(0, "你想准备哪个校招岗位？")
        elif career_filters or excluded_career_filters:
            reply += "\n岗位库暂时没有同时符合这些条件的条目，可以先选择一项最重要的条件。"
    return AdvisorChatResponse(
        **response_signals, skill_gap_summary=skill_gap(known, (), labs, request.grade) if known else {},
        reply=reply, intent_mode=mode, recommended_directions=directions, recommended_labs=labs,
        recommended_outlets=outlets,
        recommended_competitions=competitions, suggested_actions=actions, follow_up_questions=questions,
        top_three_actions=grounded_takeaways(
            directions=directions, labs=labs,
            competitions=competitions if signals["competition_ids"] or re.search("比赛|竞赛|参赛", request.message) else (),
            policies=policies, outlets=outlets,
        ),
        cited_sources=[source for source in citations if is_http_url(source.url)],
        policy_cards=[
            {
                field: row[field] for field in (
                    "title", "summary", "policy_tab", "source_url", "confidence_status", "collected_at",
                    "policy_view", "policy_target_tab", "policy_section_id", "official_policy_text",
                ) if field in row
            }
            for row in policies
        ],
    )


def catalog_reply(data, major_id, signals, *, report=False, goals=()):
    """Select actual catalog rows. Only explicitly requested topics add source citations."""
    message = signals["positive_text"]
    modules = set(signals["catalog_modules"])
    lines, links, citations, cards, outlets = [], [], [], [], []
    companies, programs, playbook = [], [], None
    major_id = major_id if major_id in data.majors else ""
    city = next((
        m[0] for m in re.finditer(r"苏州(?!大学)|上海|杭州|南京|无锡|宁波|合肥|常州|南通", message)
        if any(c.city == m[0] for c in data.yrd_companies)
    ), "")
    if not city and "园区" in message:
        city = "苏州"

    def link(module, label, path, **params):
        query = urlencode({k: v for k, v in params.items() if v})
        links.append({"module": module, "label": label, "url": f"/api/v1/{path}" + (f"?{query}" if query else "")})

    def cite(label, source):
        if is_http_url(source.get("source_url", "")):
            citations.append(CitedSource(
                title=label, url=source["source_url"],
                status=source["confidence_status"], collected_at=source["collected_at"],
            ))

    if "opc_startup" in signals["policy_tabs"]:
        section = "campus_startup_support" if "休学创业" in message else "suzhou_opc_and_city_policies"
        if card := next((row for row in startup_policy_cards(data.policies) if row["policy_section_id"] == section), None):
            lines.append(card["summary"])
            cards.append(card)
            cite(card["title"], card)
            link("opc_startup", "校内创业与苏州 OPC 一人公司", "policies")

    graduate = (
        "graduate_programs" in modules or re.search(SUPPLEMENT_RULES["grad"], message)
        or {"postgrad_exam", "postgrad_recommend"}.intersection(goals)
    )
    if graduate and data.policies.graduate_programs:
        uses_408 = "408" in message
        rows = filter_graduate_programs(data, major_id=major_id, uses_408=True if uses_408 else None)
        if "跨考法硕" in message:
            rows.sort(key=lambda row: "非法学" not in row["program_name"])
        elif "跨考计算机" in message:
            rows.sort(key=lambda row: not row["uses_national_408"])
        programs = rows[:3]
        if "graduate_programs" in modules:
            names = "、".join(f"{row['college']} · {row['program_name']}" for row in programs)
            lines.append(
                f"苏大研究生招生目录收录 {len(rows)} 个{'考 408 的' if uses_408 else ''}硕士专业方向。"
                + (f"可先对照这些方向的初试科目和跨考条件：{names}。" if names else "可查看其他考试科目。")
            )
            for row in rows[:2]:
                cite(row["program_name"], row)
        link("graduate_programs", "苏大研究生招生专业全库", "graduate-programs",
             major_id=major_id, uses_408="true" if uses_408 else "")

    if data.yrd_companies and (report or "yrd_companies" in modules or city and "实习" in message):
        rows = filter_yrd_companies(data, city=city, major_id=major_id)
        companies = rows[:4]
        if "yrd_companies" in modules:
            examples = "、".join(f"{row.company_name}（{row.city}）" for row in rows[:3])
            lines.append(f"{city or '江浙沪'}实习企业库有 {len(rows)} 家企业。可从 {examples} 的官方招聘入口核对实习岗位和投递时间。")
            for row in rows[:2]:
                cite(row.company_name, row.model_dump())
        link("yrd_companies", "江浙沪优质实习企业库", "companies", major_id=major_id, city=city)

    if data.career_playbooks and (report or "career_playbooks" in modules):
        playbook_id = data.career_playbooks["major_to_playbook_map"].get(major_id)
        rows = data.career_playbooks["playbooks"]
        playbook = next((row for row in rows if row["playbook_id"] == playbook_id), None)
        if "career_playbooks" in modules:
            if playbook:
                lines.append(f"你的专业对应「{playbook['title']}」。可以先按这条路线准备：{playbook['subtitle']}。")
                cite(playbook["title"], playbook)
            else:
                lines.append(f"分学科求职攻略提供 {len(rows)} 条路线，可按行业门槛、实习节奏和作品要求对照。")
                cite("分学科求职攻略", data.career_playbooks)
        link("career_playbooks", "分学科求职攻略", "career-playbooks", major_id=major_id)

    if ("ai_risk" in modules or "no_high_ai_risk" in signals["excluded_tags"]) and data.outlets:
        risk = next((level for level in ("高冲击预警", "中度重构", "低冲击高壁垒") if level in message), "")
        if "no_high_ai_risk" in signals["excluded_tags"]:
            risk = "低冲击高壁垒"
        rows = filter_outlets(data, ai_risk=risk, prioritize_major_id=major_id)
        outlets = sorted((row for row in rows if row.ai_impact_warning), key=lambda row: key(row.title) not in message)[:3]
        if "ai_risk" in modules:
            for row in outlets:
                warning = row.ai_impact_warning
                lines.append(f"「{row.title}」为{warning.risk_level}（{warning.risk_score}/5）。{warning.fresh_grad_action}")
                cite(row.title, row.model_dump())
        link("ai_risk", "岗位 AI 冲击预警", "outlets", ai_risk=risk, prioritize_major_id=major_id)
    if re.search(r"纠结|犹豫|还是|两难|选哪|辩论台|要不要考研", message):
        link("play_debates", "人生十字路口辩论台", "experiences", tab="debates")

    return AdvisorChatResponse(
        intent_mode="policy_guidance" if cards else "targeted_recommendation", reply="\n".join(lines),
        cited_sources=citations, policy_cards=cards, recommended_outlets=outlets, module_links=links,
        matched_companies=companies, matched_graduate_programs=programs, matched_playbook=playbook,
        understood_signals=signals["understood_signals"], excluded_notes=signals["gentle_notes"],
    )


def structured_reply(request: AdvisorChatRequest, data: DataSnapshot) -> AdvisorChatResponse | None:
    message = request.message
    previous = [turn.content for turn in request.history if turn.role == "user"][-8:]
    memory = "\n".join([request.profile_context, *previous])
    stated = stated_major(message, data) or stated_major("\n".join(reversed(previous)), data)
    if not stated and request.major_id not in data.majors:
        stated = stated_major(request.profile_context, data, enrollment=True)
    major_id = stated.major_id if stated else request.major_id
    grade = stated_grade(message) or next((n for text in reversed(previous) if (n := stated_grade(text))), request.grade)
    major = data.majors.get(major_id)
    anchor = _anchor(data, message, request.history)
    plan = bool(re.search(SUPPLEMENT_RULES["plan"], key(message)))
    change = bool(re.search(SUPPLEMENT_RULES["change"], message))
    query = message
    if anchor:
        query = f"「{anchor[2]}」" + message
    elif plan or change:
        topic = next((
            text for text in reversed(previous)
            if not re.search(SUPPLEMENT_RULES["change"], text) and not re.search(SUPPLEMENT_RULES["plan"], text)
        ), "")
        subject = topic or (previous[-1] if previous else request.profile_context)
        if subject:
            query = subject + "。" + message
    prior = understand_query(memory, data)["excluded_tags"] if memory else []
    signals = understand_query(query, data, major_id=major_id, excluded_preferences=prior)
    safe_request = request.model_copy(update={"major_id": major_id, "grade": grade, "message": query})
    known = stated_skills(request.profile_context, *previous, message)
    catalog = catalog_reply(data, major_id, signals, goals=request.goals)
    result = _core_reply(safe_request, data, signals, known)
    if not data.intent_taxonomy:
        return result or (catalog if catalog.reply else None)
    current = supplement_features(message, data, INTERVIEW_GOALS, SPECIAL_CONCERNS, signals=signals)
    if result is None:
        if catalog.reply or current["weekly_hours"] or plan or anchor or change:
            result = AdvisorChatResponse(reply="", intent_mode="targeted_recommendation")
        else:
            result = general_reply(data, safe_request)
    composite = bool(
        signals["competition_ids"] or signals["competition_tracks"] or signals["interview_prep"]
        or signals["subject_ids"] or re.search(SUPPLEMENT_RULES["composite"], message)
    )
    if catalog.reply:
        if not composite:
            result.reply = catalog.reply
            result.intent_mode = catalog.intent_mode
            result.cited_sources = catalog.cited_sources
            result.policy_cards = catalog.policy_cards
            result.recommended_outlets = catalog.recommended_outlets or result.recommended_outlets
            result.top_three_actions = grounded_takeaways(
                directions=result.recommended_directions, outlets=result.recommended_outlets, policies=result.policy_cards,
            )
        else:
            result.reply = "\n".join(filter(None, (catalog.reply, result.reply)))
            result.cited_sources = [*catalog.cited_sources, *result.cited_sources]
            result.policy_cards = [*catalog.policy_cards, *(c for c in result.policy_cards if c["policy_tab"] != "opc_startup")]
            result.recommended_outlets = catalog.recommended_outlets or result.recommended_outlets
    if not result.recommended_outlets and "no_high_ai_risk" in signals["excluded_tags"]:
        result.recommended_outlets = catalog.recommended_outlets
    result.understood_signals = signals["understood_signals"]
    result.excluded_notes = signals["gentle_notes"]
    if anchor:
        field, row, name = anchor
        selected = [
            row, *(item for item in getattr(result, field) if item != row and not (
                field == "recommended_labs" and item.lab_id == row.lab_id
            ))
        ]
        setattr(result, field, selected[:5])
        if field == "recommended_outlets":
            result.reply = f"「{name}」先核对{'、'.join(row.must_have_skills[:3])}。{row.role_summary}"
        elif field == "recommended_labs":
            result.reply = f"「{name}」的研究方向包括{'、'.join(row.research_directions[:3])}。{row.required_skills.freshman_prep_advice}"
        elif field == "recommended_competitions":
            result.reply = competition_schedule([row]) + "\n" + row.prep_strategy
        result.understood_signals.append("承接上轮：" + name)
    if signals["excluded_tags"]:
        result.recommended_outlets = [row for row in result.recommended_outlets if suitable_outlet(row, signals["excluded_tags"])]
    directions, outlets = result.recommended_directions, result.recommended_outlets
    if anchor:
        result.top_three_actions = grounded_takeaways(**{field.removeprefix("recommended_"): [row]})
    if not result.top_three_actions:
        result.top_three_actions = grounded_takeaways(
            directions=directions, labs=result.recommended_labs, competitions=result.recommended_competitions,
            policies=result.policy_cards, outlets=outlets,
        )
    hours = current["weekly_hours"] or weekly_budget(memory, data.intent_taxonomy)
    pace = current["academic_pace"] or next((p for p in ACADEMIC_PACES if p in memory), "")
    extra = enrich(
        data, catalog, grade=grade, major=major.major_name if major else "", note=message,
        context="\n".join([memory, *known, *(INTERVIEW_GOALS[g][0] for g in request.goals)]),
        hours=hours, pace=pace, level=current["skill_level"] or next((l for l in INTERVIEW_LEVELS if l in memory), ""),
        known=known, signals=signals, directions=directions, outlets=outlets,
        competitions=result.recommended_competitions, policies=result.policy_cards,
        stage=INTERVIEW_STAGE_ADVICE[grade - 1], plan=plan,
    )
    if plan:
        start = extra["action_roadmap"][0]
        result.reply = "\n".join(filter(None, (result.reply, f"{start['time_budget']}，{start['title']}。{start['detail']}")))
    if not result.reply:
        result.reply = "已按新的偏好重新筛选，可以继续补充具体方向或岗位。"
    if extra["supplement_responses"]:
        first = extra["supplement_responses"][0]
        if first["playbook_id"] != "custom_note_synthesis":
            if not anchor and not composite and not result.policy_cards and not signals["career_filters"]:
                result.top_three_actions[0] = "本周行动：" + first["immediate_step"]
            result.follow_up_questions.insert(0, f"关于「{first['topic']}」，本周怎么排？")
    if not result.follow_up_questions:
        result.follow_up_questions = ["结合我的专业，本周应该先准备什么？"]
    return AdvisorChatResponse.model_validate({**result.model_dump(), **extra})


def sanitize_advisor_output(guardrail, fields, major_names):
    cards = fields.pop("policy_cards", [])
    reply = fields.pop("reply", None)
    clean, passed = guardrail.filter_fields(fields, major_names=major_names)
    official_lines = {f"{card['title']}：{card['official_policy_text']}" for card in cards if card.get("official_policy_text")}
    clean["policy_cards"] = []
    for original in cards:
        card = original.copy()
        official = card.pop("official_policy_text", "")
        if official:
            card.pop("summary")
        card, card_passed = guardrail.filter_fields(card, major_names=major_names)
        if official:
            text, official_passed = guardrail.filter_text(
                official, major_names=major_names, preserve_scholarship=True, statutory_cell=True,
            )
            card.update(summary=text, official_policy_text=text)
            card_passed = card_passed and official_passed
        clean["policy_cards"].append(card)
        passed = passed and card_passed
    if reply is not None:
        lines = [
            guardrail.filter_text(
                line, major_names=major_names,
                preserve_scholarship=line in official_lines, statutory_cell=line in official_lines,
            )
            for line in reply.split("\n")
        ]
        clean["reply"] = "\n".join(line for line, _ in lines)
        passed = passed and all(line_passed for _, line_passed in lines)
    return clean, passed
