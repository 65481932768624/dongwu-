from itertools import zip_longest
import json
import re
from urllib.parse import urlencode

from ..data_loader import PROVENANCE, DataSnapshot, is_http_url
from ..llm.guardrail import Guardrail
from ..schemas import (
    AdvisorChatRequest, AdvisorChatResponse, AdvisorIntake, AdvisorInterviewRequest, AdvisorInterviewResponse,
    CitedSource, DirectionItem, OutletItem, PoliciesBundle,
)
from .advisor_report import diagnosis_detail, enrich
from .intent_nlu import (
    SUPPLEMENT_RULES, clause_features, discipline_skill_bucket, stated_grade, stated_major, supplement_features,
    understand_query, weekly_budget,
)
from ..career_sources import PORTAL_VERIFIED_AT
from .recommender import (
    BROAD_TERMS, GRADE_LABELS, direction_matches, exclusion_penalty, filter_graduate_programs, filter_outlets,
    filter_yrd_companies, is_general_course, key, major_fit, major_match, match_direction_resources,
    outlet_required_skills, outlet_skills, recommend_labs, skill_tokens, term_in,
)

UNDECIDED_PATTERN = (
    r"迷茫|不知道(?:想|要|该|能)?(?:干|做|选)(?:什么|啥)(?:方向)?|(?:没|没有)(?:想好|理想|目标|方向)|"
    r"不确定(?:做|干|选|走)什么|随便看看|(?:都)?有什么方向|帮我选(?:个)?方向|看看所有方向|不知道选什么|选什么方向|犹豫"
)
FOLLOW_UP_PATTERN = r"^(?:那|如果|我(?:现在|目前|刚|是零基础|只会|不会)|零基础|从哪|怎么开始|可以详细|更偏|有哪些|怎么联系|先学)"
POLICY_CUE_PATTERN = r"政策|资格|条件|流程|怎么办理|如何申请|怎么申请|怎么算|能不能|材料|名额|加分|认定|报名|时间|五阶段"
DIRECTION_CUE_PATTERN = r"方向[」”\"']?|进组|课题组|该学|作品|技能|学习路线|职业|比赛|竞赛|项目"
PROFILE_INTRO_PATTERN = r"(?:^|[，,。；;])(?:我(?:是|读|学|来自)|本人)[^，,。；;]{0,24}(?:专业|学院)(?=[，,。；;]|$)"
POLICY_TERMS = {
    "military_service": ("二等功", "当兵", "入伍", "参军", "应征", "征兵", "兵役", "退役", "退伍", "士兵专项", "退役金",
                         "女兵", "家庭优待金", "直招军官", "直招军士", "人武部", "武装部"),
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
    "scholarships": ("奖学金", "奖励", "国奖", "国励", "励志奖学金", "励志奖", "评奖"),
    "financial_aid": ("贫困助学金", "助学金", "助学贷款", "困难认定", "困难补助", "资助", "贫补",
                      "勤工助学", "勤工俭学", "绿色通道", "学费减免", "学费补偿", "贷款代偿", "贴息"),
    "entrepreneurship": ("大创", "双创", "创新创业", "学分置换", "结题", "立项", "孵化", "众创", "天宫", "创业"),
    "opc_startup": ("opc", "一人公司", "休学创业", "算力券", "词元券"),
    "curriculum_credit_rules": ("通识", "美育", "文学与艺术", "文化与艺术", "新生研讨", "劳育", "劳动教育", "选课", "缓考", "免修"),
}

POLICY_LABELS = {
    "stacking_matrix": "奖助项目兼得规则",
    "required_materials": "申请材料清单",
    "pitfalls_and_tips": "常见误区与申请提示",
    "financial_aid": "贫困助学金与苏大学生资助体系",
    "military_service": "大学生征兵入伍与退役优待",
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
    "征兵「一年两征」": ("征兵时间", "兵役登记", "春季征兵", "秋季征兵"),
    "退役复学转专业": ("保留学籍", "复学转专业", "退伍复学"),
    "学费补偿/代偿/减免": ("当兵优待", "退役优待", "退役金", "家庭优待金", "入伍奖励金"),
    "女大学生应征": ("女兵", "女生当兵"),
    "在校生入伍": ("在校入伍", "毕业入伍", "直招军官", "直招军士"),
    "权威官方办理入口": ("全国征兵网", "人武部", "武装部"),
    "国家助学金": ("助学金", "贫补", "贫困助学金", "家里条件一般"),
    "国家助学贷款": ("助学贷款", "贷款上限", "生源地贷款"),
    "勤工助学": ("勤工俭学", "勤工助学"),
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
    "国家励志奖学金": ("国励", "励志奖学金", "励志奖"),
    "双创学分": ("双创学分", "创新创业学分", "学分置换"),
    "创新创业学分认定": ("双创学分", "创新创业学分", "学分置换"),
    "军队文职": ("军队文职", "文职招考"),
    "西部计划": ("西部计划", "三支一扶", "苏北计划", "基层服务"),
}

SUMMARY_FIELDS = (
    "amount_reference", "amount_or_standard",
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
    original_tab = tab
    if tab == "exams":
        if re.search(r"西部计划|三支一扶|军队文职|基层|特岗教师|国央企", title):
            tab = "grassroots"
        elif re.search(r"选调|名校优生", title):
            tab = "xuandiao"
        else:
            tab = "public_exams" if re.search(r"考公|公务员|国考|省考", title) else "domestic_kaoyan"
    if tab == "curriculum_credit_rules":
        view = "courses"
    elif tab in ("postgrad_recommendation", "domestic_kaoyan", "study_abroad"):
        view = "grad_paths"
    elif tab in ("party_youth_league", "student_work_and_volunteer_strategy", "public_exams", "xuandiao", "grassroots", "military_service"):
        view = "public_party"
    elif tab == "opc_startup":
        view = "awards_academies"
    else:
        view = "awards_academies"
    return {"policy_view": view, "policy_tab": original_tab, "policy_target_tab": tab, "policy_section_id": section_id}


def policy_index(policies: PoliciesBundle) -> list[dict]:
    entries = []
    privacy = Guardrail()

    def walk(value, tab, field, parent_title="", section_id="", *, extended=False, parent_source=None):
        if isinstance(value, list):
            for row in value:
                walk(row, tab, field, parent_title, section_id, extended=extended, parent_source=parent_source)
            return
        if not isinstance(value, dict):
            return

        title = POLICY_LABELS.get(field) or next(
            (value[name] for name in ("title", "name", "policy_name", "stage_name", "scenario", "region",
                                      "regulation_name", "type", "stage", "period", "step", "major", "grade", "role",
                                      "section_title", "category_name", "module_name", "module_title")
             if isinstance(value.get(name), str)), "",
        )
        fields = (*SUMMARY_FIELDS[:2], "key_point", *SUMMARY_FIELDS[2:]) if extended else SUMMARY_FIELDS
        facts = [text for name in fields for text in _text_parts(value.get(name))]
        if tab == "military_service":
            facts = ["。".join(row["title"] for row in value.get("policy_highlights", []) if row.get("title"))]
            facts.extend(_text_parts(value.get("application_timeline")))
        elif extended:
            facts = list(dict.fromkeys(facts or _text_parts({name: child for name, child in value.items()
                                                           if name not in ("title", "module_title", "name")})))
        source = locate_policy_source(value) or parent_source or value
        if field == "party_membership":
            stages = " → ".join(row["stage_name"] for row in value.get("five_stages", [])
                                if isinstance(row, dict) and isinstance(row.get("stage_name"), str))
            if stages:
                facts.insert(0, stages)
        if field == "innovation_credits" and type(value.get("max_credits")) is int:
            facts.insert(0, f"最高可认定 {value['max_credits']} 学分，按当年认定条例与学院通知申请。")
        if title and facts:
            aliases = [alias for fragment, terms in POLICY_ALIASES.items() if fragment in title for alias in terms]
            # Group titles provide context for timelines and regional comparisons.
            display_title = f"{parent_title} · {title}" if field in {
                "five_stages", "prep_timeline_by_grade", "milestones", "national_timeline_rules",
                "subjects_by_major", "overseas_grad_tracks",
            } and parent_title else title
            summary = " ".join(fact.strip() for fact in facts[:3])[:340]
            official = tab in ("financial_aid", "scholarships", "military_service") and source.get("confidence_status") == "已核实"
            if official:
                summary = summary.replace("元/生/年", "元/年")
                summary = privacy.filter_text(summary, audit=False, preserve_scholarship=True, statutory_cell=True)[0]
            entries.append({
                "title": display_title, "name": title, "summary": summary, "policy_tab": tab,
                **({"official_policy_text": summary} if official else {}),
                **policy_destination(tab, str(value.get("scholarship_id") or section_id), title=title),
                "source_url": source.get("source_url", ""), "confidence_status": source.get("confidence_status", "待核实"),
                "collected_at": source.get("collected_at", ""), "stale_warning": source.get("stale_warning", False),
                "aliases": aliases, "search_text": " ".join(dict.fromkeys(_text_parts(value)))[:2600],
            })
        if tab == "military_service":
            return
        for name, child in value.items():
            if isinstance(child, (dict, list)):
                walk(child, tab, name, title or parent_title, section_id or name,
                     extended=extended, parent_source=source)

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
    for card in startup_policy_cards(policies):
        walk(card, "opc_startup", "opc_startup", section_id=card["policy_section_id"])
    for root, tab, source in (
        (policies.financial_aid, "financial_aid", policies.financial_aid),
        (policies.scholarships_meta, "scholarships", next(iter(policies.scholarships), {})),
    ):
        walk(root.get("policy_highlights"), tab, "policy_highlights", extended=True, parent_source=source)
        for section_id, section in root.get("detailed_summary", {}).items():
            if isinstance(section, list) and section and all(isinstance(item, str) for item in section):
                section = {"summary": section}
            walk(section, tab, section_id, section_id=section_id, extended=True, parent_source=source)
    for section_id, section in policies.military_service.get("detailed_summary", {}).items():
        walk(section, "military_service", section_id, section_id=section_id, parent_source=policies.military_service)
    return entries


def _query_words(text: str) -> set[str]:
    words = set(re.findall(r"[a-z][a-z0-9+#.-]+", text))
    for phrase in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(phrase[i:i + 2] for i in range(len(phrase) - 1))
    return words - WORD_STOP


def direct_aid_matches(message: str, index: list[dict]) -> list[dict]:
    if re.search(r"当兵.*(?:学费|多少钱)|入伍.*学费|退役.*补偿", message):
        return [row for row in index if row["policy_tab"] == "military_service"
                and row["policy_section_id"] == "financial_and_tuition_benefits"]
    if re.search(r"多少钱|多少元|金额|奖学金标准|国奖.*国励|国励.*国奖", message):
        return [row for row in index if row["policy_tab"] == "scholarships"
                and row["policy_section_id"] in ("sch_national", "sch_national_励志")
                and any(term_in(key(alias), message) for alias in row["aliases"])]
    return []


def policy_matches(message: str, index: list[dict], *, allowed_tabs=None) -> list[dict]:
    scopes = {tab: [key(term) for term in terms if term_in(key(term), message)] for tab, terms in POLICY_TERMS.items()}
    if not any(scopes.values()):
        return []
    words = _query_words(message)
    ranked = []
    for row in index:
        if allowed_tabs is not None and row["policy_tab"] not in allowed_tabs:
            continue
        title = key(row["name"])
        search = key(row["search_text"])
        aliases = [key(alias) for alias in row["aliases"] if term_in(key(alias), message)]
        topic = scopes[row["policy_tab"]]
        if row["policy_tab"] == "military_service" and not topic:
            continue
        title_hits = [term for term in topic if term_in(term, title)]
        body_hits = [term for term in topic if term_in(term, search)]
        if not (aliases or title_hits or body_hits):
            continue
        score = (25 if title and term_in(title, message) else 0) + 5 * min(3, len(words & _query_words(title)))
        score += min(10, len(words & _query_words(search))) + 12 * len(aliases) + 9 * len(title_hits) + 2 * len(body_hits)
        if (topic and row["policy_tab"] == "military_service"
                and row["policy_section_id"] == "financial_and_tuition_benefits"
                and re.search(r"优待|待遇|补贴|福利|好处|多少钱|补偿|代偿|减免", message)):
            score += 30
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
    if scopes["military_service"] and re.search(r"有(?:什么|哪些|啥)(?:优待|福利|好处)", message):
        military_overview = ("financial_and_tuition_benefits", "academic_and_transfer_benefits", "postgrad_and_baoyan_benefits")
        military_rows = {row["policy_section_id"]: row for row in index if row["policy_tab"] == "military_service"}
        chosen = list(military_rows[section] for section in military_overview if section in military_rows) + [
            row for row in chosen if row["policy_tab"] != "military_service"
        ]
    if len(scopes["study_abroad"]) >= 3:
        regional = [row for score, row in ranked if score >= 14 and " · " in row["title"]
                    and any(term_in(alias, message) for alias in row["aliases"])]
        chosen.extend(row for row in regional if row not in chosen)
    chosen.extend(row for row in relevant if row not in chosen)
    return chosen[:6 if len(scopes["study_abroad"]) >= 3 else 4]


def viable_directions(rows, signals):
    blocked = set(signals["downweight_direction_ids"])
    for tag in signals["excluded_tags"]:
        blocked.update(SUPPLEMENT_RULES["exclude_directions"].get(tag, ()))
    return [row for row in rows if row.direction_id not in blocked]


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
            expansion = ("国家助学金 家庭经济困难认定" if tab == "financial_aid" else
                         key(" ".join([*signals["canonical_intents"], *signals["keywords"]])))
            policies.extend(policy_matches(expansion,
                                           index, allowed_tabs={tab})[:1])
    career_intent = (signals["career_filters"] or signals["excluded_career_filters"] or signals["interview_prep"]
                     or FRESH_GRAD_CUE.search(message))
    if career_intent and not (signals["competition_ids"] or signals["competition_tracks"]) and any(row["policy_tab"] in signals["policy_tabs"] for row in policies):
        return "policy_guidance", [], [row for row in policies if row["policy_tab"] in signals["policy_tabs"]]
    if signals["competition_ids"] or signals["competition_tracks"] or signals["gentle_notes"] or career_intent:
        return "targeted_recommendation", directions, policies
    if re.search(UNDECIDED_PATTERN, message) and not re.search("课题组|实验室|进组", message) and ("看看所有方向" in message or not policies and not signals["direction_ids"]
                                                and not any(row.name in message for row in directions)):
        return "undecided_explore_all", [], []
    policy_directions = {"overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"}
    explicit_direction = any(f"「{key(row.name)}」" in message or f"“{key(row.name)}”" in message for row in directions)
    if policies and not explicit_direction and (not directions or (not re.search(DIRECTION_CUE_PATTERN, message) and (
        re.search(POLICY_CUE_PATTERN, message) or signals["policy_tabs"] or all(row.direction_id in policy_directions for row in directions)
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


def related_policy_rows(directions, index, limit=2):
    topics = {
        "升学体制与留学": "大创 立项" if "dachuang" in directions[0].direction_id else "苏大交换生 留学",
        "经管与法政": "考公 选调" if "civil_service" in directions[0].direction_id else "大创 立项",
        "理工科研": "大创 立项",
    }
    return policy_matches(topics.get(directions[0].domain_group, "大创 双创学分"), index)[:limit]


CAREER_CUE_PATTERN = r"就业|工作|实习|岗位|校招|秋招|求职|职业|面试|\bjd\b"
FRESH_GRAD_CUE = re.compile(
    r"应届生(?:招聘|校招|要求|条件|门槛|怎么准备|要会什么|需要什么技能)|应届(?:毕业)?生.{0,12}(?:要求|门槛|笔试|考什么)"
    r"|(?:校招|校园招聘|秋招|春招).{0,12}(?:笔试|测评|考试|考什么|要求)|机考"
)


FRESH_GRAD_REFERENCE = "应届生校招核心备考参考（对照主流企业公开校招口径整理，具体届别与笔面试形式请以目标单位当届官网公告为准）"
FRESH_GRAD_PROMPT = "如果你有目标岗位，可以告诉我岗位名称，我会按该岗位细化备考建议。"
ROLE_LANGUAGES = {"python", "java", "golang", "cpp", "csharp", "javascript", "typescript", "rust", "kotlin", "swift"}
ROLE_TERMS = re.compile(r"后端|前端|笔译|口译|本地化|公务员|选调|律师|法务|医师|护理|会计|审计|测试|产品经理")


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
    return [CitedSource(title=link.name, url=link.url, status="官方招聘入口", collected_at=PORTAL_VERIFIED_AT)
            for link in row.fresh_grad_requirements.recruitment_source_links]


def suitable_outlet(row, avoid):
    if "no_high_ai_risk" in avoid and row.ai_impact_warning and row.ai_impact_warning.risk_level == "高冲击预警":
        return False
    if "no_hardware" in avoid and re.search("硬件|单片机|嵌入式|FPGA|电路|芯片|半导体", row.title + row.category):
        return False
    return not ("no_heavy_coding" in avoid and re.search(
        r"开发|程序员|算法工程|前端|后端|软件工程|架构师|编程|全栈|系统工程", row.title))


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
        # Bilingual titles and slash-separated specialties can be cited independently.
        names = [key(part) for part in re.split(r"[/（(]", row.title) if len(part.strip()) > 2]
        exact = any(term_in(name, message) for name in names)
        skills = key(" ".join(outlet_skills(row)))
        related = major_fit(row.related_majors, major_id, major.major_name) if major else 0
        title_token_hits = len(query_tokens & skill_tokens(row.title)) if query_tokens else 0
        return (60 * exact + 5 * related + matches.get(row.outlet_id, 0)
                + min(24, 10 * title_token_hits)
                + 8 * (row.category in preferred_categories)
                + 8 * (interview_prep and bool(row.interview_rounds))
                + min(20, 4 * len(words & _query_words(title))) + min(10, len(words & _query_words(skills)))
                - exclusion_penalty(excluded_keywords, row.title, row.role_summary, skills, *row.jd_core_requirements))

    candidates = filter_outlets(data, **career_filters) if career_filters else data.outlets
    candidates = [row for row in candidates if not any(
        getattr(row, field) in values for field, values in (excluded_career_filters or {}).items()
    )]
    candidates = [row for row in candidates if suitable_outlet(row, avoid)]
    if FRESH_GRAD_CUE.search(message):
        query = fresh_grad_query(message)
        exact_names = {row.outlet_id for row in candidates if key(row.title) in message}
        candidates = [row for row in candidates if row.fresh_grad_requirements]
        if any(query) or exact_names:
            return sorted((row for row in candidates if row.outlet_id in exact_names or fresh_grad_role_score(row, query) >= 0),
                          key=lambda row: (row.outlet_id in exact_names, fresh_grad_role_score(row, query), score(row)), reverse=True)[:5]
        if major:
            return sorted((row for row in candidates if major_fit(row.related_majors, major_id, major.major_name) >= 2),
                          key=lambda row: (major_fit(row.related_majors, major_id, major.major_name), score(row)), reverse=True)[:5]
        return []
    ranked = sorted(candidates, key=score, reverse=True)
    if (include_fallback or career_filters or excluded_career_filters or interview_prep
            or re.search(CAREER_CUE_PATTERN, message) or FRESH_GRAD_CUE.search(message)):
        return ranked[:5]
    return [row for row in ranked if matches.get(row.outlet_id) or score(row) >= 60][:5]


def action_takeaways(week: str, semester: str, watch: str) -> list[str]:
    return [f"本周行动：{week}", f"本学期主攻：{semester}", f"重点盯防：{watch}"]


def grounded_takeaways(*, directions=(), labs=(), competitions=(), policies=(), outlets=()) -> list[str]:
    if any(card["policy_tab"] == "military_service" for card in policies):
        return action_takeaways("向学校人武部核对当年报名窗口和保留学籍材料。",
                                "和辅导员梳理在校入伍及退役复学的学业衔接安排。",
                                "记录学费补偿和退役复学的办理期限，核对当年官方通知。")
    watch = (f"核对「{policies[0]['title']}」的适用条件与截止日。" if policies
             else "每周检查核心课与通识学分进度，给课外项目留出余量。")
    if competitions:
        lead = competitions[0]
        focus = "、".join(lead.required_skills[:2]) or "作品演示与答辩"
        return action_takeaways(f"打开「{lead.name}」当年通知，核对报名和校内选拔。",
                                f"围绕{focus}做一个可演示的参赛作品。", watch if policies else "标记报名截止日和决赛周，提前核对组队资格。")
    if directions:
        lead = directions[0]
        focus = "、".join(lead.recommended_skills[:2]) or lead.name
        return action_takeaways(f"从「{lead.name}」选一个入门练习并记录结果。",
                                f"集中练习{focus}，整理一份可展示的成果。", watch)
    if policies:
        return action_takeaways(f"打开「{policies[0]['title']}」的官方通知，列出待核对的问题。",
                                "按适用条件补齐证明材料，在日历上预留提交时间。", watch)
    if labs:
        lead = labs[0]
        focus = "、".join((lead.missing_skills or lead.required_skills.core_tech)[:2]) or "课题组的公开研究方向"
        return action_takeaways(f"查阅「{lead.lab_name}」的公开项目与进组要求。",
                                f"围绕{focus}做一次可复现的小练习。", "联系前确认导师的公开渠道与本科生招募安排。")
    if outlets:
        lead = outlets[0]
        focus = "、".join(lead.must_have_skills[:2]) or "岗位要求中的一项核心技能"
        return action_takeaways(f"对照「{lead.title}」的要求做一份技能差距表。",
                                f"练习{focus}并把结果整理成作品。", "提前核对实习投递与课程考试的时间冲突。")
    return action_takeaways("选一个感兴趣的方向，用一小时完成入门练习。",
                            "每两周做一个小项目，用成果比较两个方向。", watch)


def competition_schedule(competitions) -> str:
    return "\n".join(
        f"「{row.name}」{row.tier} {row.hard_tech_track}｜"
        f"报名：{row.registration_window or '查当年通知'}；决赛：{row.final_window or '查当年通知'}。"
        for row in competitions
    )


def competition_citations(competitions):
    return [CitedSource(title=row.name, url=row.official_url or row.source_url,
                        status=row.confidence_status, collected_at=row.collected_at)
            for row in competitions if is_http_url(row.official_url or row.source_url)]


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
    names = {key(getattr(row, attr)): (field, row, getattr(row, attr))
             for _, rows, attr, field in groups if not target or target == field for row in rows}
    for turn in reversed(history):
        if turn.role == "assistant":
            hits = list(dict.fromkeys(key(word) for word in re.findall(r"「([^」]+)」", turn.content) if key(word) in names))
            if hits:
                return names[hits[position]] if position < len(hits) else None
    return None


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
        topic = next((text for text in reversed(previous) if not re.search(
            SUPPLEMENT_RULES["change"], text) and not re.search(SUPPLEMENT_RULES["plan"], text)), "")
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
    composite = bool(signals["competition_ids"] or signals["competition_tracks"] or signals["interview_prep"] or
                     signals["subject_ids"] or re.search(SUPPLEMENT_RULES["composite"], message))
    if catalog.reply:
        if not composite:
            # Keep the precise catalog text. The topic can still have matching cards and follow-ups.
            result.reply = catalog.reply
            result.intent_mode = catalog.intent_mode
            result.cited_sources = catalog.cited_sources
            result.policy_cards = catalog.policy_cards
            result.recommended_outlets = catalog.recommended_outlets or result.recommended_outlets
            result.top_three_actions = grounded_takeaways(directions=result.recommended_directions,
                                                         outlets=result.recommended_outlets, policies=result.policy_cards)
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
        selected = [row, *(item for item in getattr(result, field) if item != row and not (
            field == "recommended_labs" and item.lab_id == row.lab_id))]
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
            policies=result.policy_cards, outlets=outlets)
    hours = current["weekly_hours"] or weekly_budget(memory, data.intent_taxonomy)
    pace = current["academic_pace"] or next((p for p in ACADEMIC_PACES if p in memory), "")
    extra = enrich(data, catalog, grade=grade, major=major.major_name if major else "", note=message,
                   context="\n".join([memory, *known, *(INTERVIEW_GOALS[g][0] for g in request.goals)]),
                   hours=hours, pace=pace, level=current["skill_level"] or next((l for l in INTERVIEW_LEVELS if l in memory), ""),
                   known=known, signals=signals, directions=directions, outlets=outlets,
                   competitions=result.recommended_competitions, policies=result.policy_cards,
                   stage=INTERVIEW_STAGE_ADVICE[grade - 1], plan=plan)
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


def general_reply(data, request):
    major = data.majors.get(request.major_id)
    sources = []
    if major:
        courses = [c.name for c in major.courses if c.recommended_semester in (request.grade*2-1, request.grade*2)]
        reply = f"可以先从{major.major_name}培养方案核对课程与先修关系。"
        if courses:
            reply += "当前年级可查看 " + "、".join(courses[:5]) + "。"
        if is_http_url(major.source_url):
            sources.append(CitedSource(title=major.major_name + "培养方案", url=major.source_url,
                                       status=major.confidence_status, collected_at=major.collected_at))
    else:
        reply = "可以先告诉我你感兴趣的一门课、做过的小项目，或正在考虑的比赛。我可以帮你对照学习方向。"
    return AdvisorChatResponse(reply=reply, cited_sources=sources, suggested_actions=["补充感兴趣的课程、赛事或课题组名称。"],
                               follow_up_questions=["我还没想好，帮我看看所有方向。", "我想先了解怎么准备科研进组。"])


def _core_reply(request, data, signals, known):
    index = policy_index(data.policies)
    mode, directions, policies = advisor_intent(request, data, index, signals)
    excluded = signals["downweight_keywords"]
    response_signals = {"understood_signals": signals["understood_signals"], "excluded_notes": signals["gentle_notes"]}
    lab_query = bool(re.search(r"课题组|进组|实验室|科研团队", request.message))
    if mode == "general_guidance" and (lab_query and data.intent_taxonomy or signals["canonical_intents"] or known
                                       or signals["catalog_modules"] and re.search("学习方向|学什么", request.message)):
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
        policies = policies or related_policy_rows(directions, index)
        lead = directions[0]
        message = key(request.message)
        if re.search(r"零基础|没基础|只会|从哪|新手", message):
            reply = f"先从「{lead.name}」的起步阶段做一个小练习：{lead.what_to_do[0]}" if lead.what_to_do else lead.summary
        elif re.search(r"进组|课题组|科研", message) and labs:
            skills = "、".join(lead.recommended_skills[:3])
            reply = (f"可以沿「{lead.name}」来准备进组。先用一个小项目展示{skills}，"
                     f"再对照{labs[0].advisor_name}老师等课题组的公开研究方向和入门技能。")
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
        citations.extend(CitedSource(title=row.lab_name, url=row.source_url, status=row.confidence_status,
                                     collected_at=row.collected_at) for row in labs[:2])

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

    citations.extend(CitedSource(
        title=row["title"], url=row["source_url"], collected_at=row["collected_at"],
        status=row["confidence_status"] + (" · 待复核（采集已超过90天）" if row["stale_warning"] else ""),
    ) for row in policies if is_http_url(row["source_url"]))
    career_filters, interview_prep = signals["career_filters"], signals["interview_prep"]
    excluded_career_filters = signals["excluded_career_filters"]
    fresh_grad = bool(FRESH_GRAD_CUE.search(signals["positive_text"]))
    outlets = rank_outlets(data, request.major_id, signals["positive_text"], directions, excluded_keywords=excluded,
                           career_filters=career_filters, interview_prep=interview_prep,
                           excluded_career_filters=excluded_career_filters, avoid=signals["excluded_tags"])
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
            citations.append(CitedSource(title=lead.title, url=lead.source_url,
                                         status=lead.confidence_status, collected_at=lead.collected_at))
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
            directions=directions, labs=labs, competitions=competitions if signals["competition_ids"]
            or re.search("比赛|竞赛|参赛", request.message) else (), policies=policies, outlets=outlets),
        cited_sources=[source for source in citations if is_http_url(source.url)],
        policy_cards=[{field: row[field] for field in ("title", "summary", "policy_tab", "source_url", "confidence_status", "collected_at",
                                                      "policy_view", "policy_target_tab", "policy_section_id", "official_policy_text") if field in row}
                      for row in policies],
    )


def catalog_reply(data, major_id, signals, *, report=False, goals=()):
    """Select actual catalog rows. Only explicitly requested topics add source citations."""
    message = signals["positive_text"]
    modules = set(signals["catalog_modules"])
    lines, links, citations, cards, outlets = [], [], [], [], []
    companies, programs, playbook = [], [], None
    major_id = major_id if major_id in data.majors else ""
    city = next((m[0] for m in re.finditer(r"苏州(?!大学)|上海|杭州|南京|无锡|宁波|合肥|常州|南通", message)
                 if any(c.city == m[0] for c in data.yrd_companies)), "")
    if not city and "园区" in message:
        city = "苏州"

    def link(module, label, path, **params):
        query = urlencode({k: v for k, v in params.items() if v})
        links.append({"module": module, "label": label, "url": f"/api/v1/{path}" + (f"?{query}" if query else "")})

    def cite(label, source):
        if is_http_url(source.get("source_url", "")):
            citations.append(CitedSource(title=label, url=source["source_url"],
                                         status=source["confidence_status"], collected_at=source["collected_at"]))

    if "opc_startup" in signals["policy_tabs"]:
        section = "campus_startup_support" if "休学创业" in message else "suzhou_opc_and_city_policies"
        if card := next((row for row in startup_policy_cards(data.policies) if row["policy_section_id"] == section), None):
            lines.append(card["summary"])
            cards.append(card)
            cite(card["title"], card)
            link("opc_startup", "校内创业与苏州 OPC 一人公司", "policies")

    graduate = ("graduate_programs" in modules or re.search(SUPPLEMENT_RULES["grad"], message)
                or {"postgrad_exam", "postgrad_recommend"}.intersection(goals))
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
            lines.append(f"苏大研究生招生目录收录 {len(rows)} 个{'考 408 的' if uses_408 else ''}硕士专业方向。"
                         + (f"可先对照这些方向的初试科目和跨考条件：{names}。" if names else "可查看其他考试科目。"))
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


def startup_policy_cards(policies: PoliciesBundle):
    groups = policies.entrepreneurship
    for section, key, field in (
        ("campus_startup_support", "academic_leave_and_flexible_system", "key_rules"),
        ("suzhou_opc_and_city_policies", "opc_space_compute_and_tools", "items"),
    ):
        row = groups.get(section, {}).get(key, {})
        facts = row.get(field, [])
        if not facts:
            continue
        if field == "key_rules":
            summary = facts[0]
        else:
            item = next((item for item in facts if "算力券" in item.get("dimension", "")), {})
            summary = " ".join(part for part in (item.get("policy_detail"), item.get("note")) if part)
            if not summary:
                continue
        yield {"title": row["title"], "summary": summary, **policy_destination("opc_startup", section),
               **{field: row[field] for field in ("source_url", "confidence_status", "collected_at")}}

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
    "你已经会了什么？可以选择已掌握的技能、已有成果，也可以自己补充。",
    "你对哪些方向感兴趣？更喜欢怎样做事？",
    "你目前的学业节奏如何，每周可投入多久？有哪些政策或校园事项想优先了解？",
    "还有什么想一起规划？可以选一个场景，也可以自由补充，我会结合前面的回答生成诊断。",
)
ACADEMIC_PACES = ("先稳住课程与绩点", "按部就班", "想加速探索")
WEEKLY_HOURS = ("3 小时以内", "3–6 小时", "7–12 小时", "12 小时以上")
SPECIAL_CONCERNS = ("贫困助学金与资助", "奖学金", "入团入党", "转专业", "大创", "通识与美育学分",
                    POLICY_LABELS["military_service"])


def stated_skills(*texts):
    skills = []
    for text in texts:
        if text.lstrip().startswith("{"):
            try:
                profile = json.loads(text)
            except ValueError:
                profile = {}
            for field in ("known_skills", "completed_skills"):
                values = profile.get(field, [])
                if isinstance(values, list):
                    skills.extend(value for value in values if isinstance(value, str) and 1 < len(value) <= 100)
            continue
        for line in text.splitlines():
            line = re.sub(r"^(?:已修技能|已修|known_skills)\s*[:：=]?\s*", "我会", line)
            skills.extend(clause_features(line)[0])
    return list(dict.fromkeys(skills))[:24]


def diverse_labs(labs, *, limit, max_per_college=1):
    counts = {}
    picked = []
    picked_ids = set()
    for row in labs:
        if counts.get(row.college, 0) < max_per_college:
            counts[row.college] = counts.get(row.college, 0) + 1
            picked.append(row)
            picked_ids.add(row.lab_id)
            if len(picked) >= limit:
                return picked
    for row in labs:
        if row.lab_id not in picked_ids:
            picked.append(row)
            picked_ids.add(row.lab_id)
            if len(picked) >= limit:
                break
    return picked


def skill_gap(known, achievements, labs, grade):
    matched = list(dict.fromkeys(skill for lab in labs for skill in lab.matched_skills))
    owned = frozenset().union(*(skill_tokens(value) for value in known))
    gaps = list(dict.fromkeys(skill for lab in labs for skill in lab.missing_skills
                              if skill not in matched and not owned & skill_tokens(skill)))
    return {"known_skills": list(known), "prior_achievements": list(achievements),
            "top_matched_skills": matched[:6], "priority_gap_skills": gaps[:6],
            "starting_stage_advice": INTERVIEW_STAGE_ADVICE[grade - 1]}


def interview_policy_cards(policies, indexed_policies=None):
    advanced = policies.all_advancement.get("sections", {})
    public_rows = advanced.get("public_sector_and_grassroots", {}).get("items", [])
    credit = policies.curriculum_credit_rules.get("general_education_electives", {})
    categories = credit.get("mandatory_category_requirements")
    art = next((row for row in categories if isinstance(row, dict) and row.get("is_hard_requirement")), {}) if isinstance(categories, list) else {}
    seminar = policies.curriculum_credit_rules.get("freshman_seminar", {})
    cards = [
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
            ("financial_aid", "贫困助学金与苏大学生资助体系",
             "先了解家庭经济困难认定，再按情况核对国家助学金、助学贷款、绿色通道和勤工助学。通过苏大智慧资助办理。",
             "financial_aid", policies.financial_aid),
            ("military_service", POLICY_LABELS["military_service"], "核对当年征兵时间、学籍保留和退役复学手续。",
             "military_service", policies.military_service),
            ("entrepreneurship", "大创、双创学分与孵化", "查看申报、结题、孵化与双创学分折抵细则。",
             "entrepreneurship", policies.entrepreneurship.get("dachuang_program", {})),
            ("major_transfer", "书院选拔、转专业与学业预警", "核对二次选拔、转专业、辅修及毕业学位要求。",
             "all_advancement", next(iter(advanced.get("campus_elevation_and_selection", {}).get("items", [])), {})),
        ) if summary and source
    ]
    destinations = {"financial_aid": "national_grants", "scholarship": "national_standard_update_2024_2026",
                    "military_service": "financial_and_tuition_benefits"}
    if indexed_policies is None:
        indexed_policies = policy_index(policies)
    indexed = {}
    for row in indexed_policies:
        if row.get("official_policy_text"):
            indexed.setdefault(row["policy_section_id"], row)
    for card in cards:
        entry = indexed.get(destinations.get(card["topic"]))
        if entry:
            for field in ("summary", "official_policy_text", "policy_section_id"):
                card[field] = entry[field]
            if card["topic"] == "military_service":
                card.update({field: entry[field] for field in ("source_url", "confidence_status", "collected_at")})
    return cards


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
            text, official_passed = guardrail.filter_text(official, major_names=major_names,
                                                           preserve_scholarship=True, statutory_cell=True)
            card.update(summary=text, official_policy_text=text)
            card_passed = card_passed and official_passed
        clean["policy_cards"].append(card)
        passed = passed and card_passed
    if reply is not None:
        lines = [guardrail.filter_text(line, major_names=major_names, preserve_scholarship=line in official_lines,
                                       statutory_cell=line in official_lines)
                 for line in reply.split("\n")]
        clean["reply"] = "\n".join(line for line, _ in lines)
        passed = passed and all(line_passed for _, line_passed in lines)
    return clean, passed


INTERVIEW_POLICY_TERMS = {
    "financial_aid": POLICY_TERMS["financial_aid"],
    "military_service": POLICY_TERMS["military_service"],
    "scholarship": POLICY_TERMS["scholarships"],
    "entrepreneurship": POLICY_TERMS["entrepreneurship"],
    "party": POLICY_TERMS["party_youth_league"],
    "volunteer": POLICY_TERMS["student_work_and_volunteer_strategy"],
    "xuandiao": ("选调", "名校优生"),
    "grassroots": ("文职", "西部计划", "三支一扶", "基层"),
    "major_transfer": POLICY_TERMS["all_advancement"],
}


def options(values):
    return [{"value": value, "label": value} for value in values]


GENERIC_SKILL_FILLER = {
    "理论素养", "法治与伦理", "法治观念", "伦理思辨", "历史纵深", "政策视野", "逻辑思辨", "哲学分析",
    "制度理解", "国情分析", "法治中国", "政策解读", "时政研判", "公共视野", "国防意识", "组织纪律",
    "体能素质", "团队协作", "心理调适", "情绪管理", "抗压沟通", "跨文化交际", "外语应用", "通识素养",
    "跨学科沟通", "劳动实践", "工程与社会协作", "学术诚信", "科研规范", "专业伦理", "职业伦理", "身心健康",
    "审美素养", "体育锻炼", "价值引领", "思政素养", "人文底蕴", "公民素养", "科学精神", "创新意识",
}

BUCKET_GOAL_PRIORITY = {
    "工学-计算机软件": ("direct_employment", "postgrad_recommend", "research_lab", "postgrad_exam", "entrepreneurship"),
    "工学-硬件机械制造": ("direct_employment", "postgrad_exam", "postgrad_recommend", "research_lab", "entrepreneurship"),
    "工学-化工材料建筑纺织": ("postgrad_exam", "postgrad_recommend", "direct_employment", "research_lab", "study_abroad"),
    "理学": ("postgrad_recommend", "postgrad_exam", "research_lab", "direct_employment", "study_abroad"),
    "医学": ("postgrad_recommend", "postgrad_exam", "research_lab", "direct_employment", "scholarship"),
    "农学": ("postgrad_exam", "direct_employment", "research_lab", "civil_service", "entrepreneurship"),
    "经济学": ("direct_employment", "postgrad_recommend", "study_abroad", "postgrad_exam", "civil_service"),
    "管理学": ("direct_employment", "civil_service", "postgrad_exam", "postgrad_recommend", "entrepreneurship"),
    "法学": ("civil_service", "direct_employment", "postgrad_exam", "postgrad_recommend", "scholarship"),
    "文学外语传媒": ("direct_employment", "civil_service", "postgrad_exam", "study_abroad", "entrepreneurship"),
    "历史哲学": ("postgrad_exam", "civil_service", "postgrad_recommend", "direct_employment", "research_lab"),
    "教育学与体育": ("direct_employment", "postgrad_exam", "civil_service", "postgrad_recommend", "scholarship"),
    "艺术学与音乐": ("direct_employment", "entrepreneurship", "study_abroad", "postgrad_exam", "scholarship"),
}

BUCKET_WORK_STYLE_PRIORITY = {
    "工学-计算机软件": ("build_code_tools", "analyze_data_biz", "academic_theory_research", "build_hardware_lab"),
    "工学-硬件机械制造": ("build_hardware_lab", "build_code_tools", "academic_theory_research", "analyze_data_biz"),
    "工学-化工材料建筑纺织": ("build_hardware_lab", "academic_theory_research", "create_content_visual", "analyze_data_biz"),
    "理学": ("academic_theory_research", "analyze_data_biz", "build_code_tools", "help_teach_med_law"),
    "医学": ("help_teach_med_law", "academic_theory_research", "build_hardware_lab", "analyze_data_biz"),
    "农学": ("build_hardware_lab", "academic_theory_research", "organize_gov_public", "create_content_visual"),
    "经济学": ("analyze_data_biz", "academic_theory_research", "organize_gov_public", "build_code_tools"),
    "管理学": ("organize_gov_public", "analyze_data_biz", "create_content_visual", "help_teach_med_law"),
    "法学": ("help_teach_med_law", "organize_gov_public", "academic_theory_research", "analyze_data_biz"),
    "文学外语传媒": ("create_content_visual", "organize_gov_public", "help_teach_med_law", "academic_theory_research"),
    "历史哲学": ("academic_theory_research", "create_content_visual", "organize_gov_public", "help_teach_med_law"),
    "教育学与体育": ("help_teach_med_law", "organize_gov_public", "create_content_visual", "academic_theory_research"),
    "艺术学与音乐": ("create_content_visual", "organize_gov_public", "build_code_tools", "academic_theory_research"),
}

BUCKET_EXCLUSION_PRIORITY = {
    "工学-计算机软件": ("no_heavy_coding", "no_factory_floor", "weak_math", "no_phd_pure_theory"),
    "工学-硬件机械制造": ("no_factory_floor", "no_heavy_coding", "no_wet_lab_or_nightshift", "weak_math"),
    "工学-化工材料建筑纺织": ("no_wet_lab_or_nightshift", "no_factory_floor", "no_heavy_coding", "weak_math"),
    "医学": ("no_wet_lab_or_nightshift", "no_heavy_memorization", "no_phd_pure_theory", "no_heavy_coding"),
    "经济学": ("no_heavy_coding", "no_sales_heavy", "weak_math", "low_budget"),
    "管理学": ("no_sales_heavy", "no_heavy_coding", "weak_math", "low_budget"),
    "法学": ("no_heavy_memorization", "no_heavy_coding", "no_sales_heavy", "weak_math"),
    "文学外语传媒": ("no_heavy_coding", "weak_math", "no_sales_heavy", "weak_english"),
    "艺术学与音乐": ("no_heavy_coding", "weak_math", "low_budget", "no_heavy_memorization"),
}


def major_ranked_directions(data, major):
    if not major:
        return data.directions.directions
    plan = data.majors.get(major.major_id)
    course_skills = [skill for course in (plan.courses if plan else ())
                     if course.is_core and not is_general_course(course.module) for skill in course.skills_gained]
    major_terms = frozenset().union(*(skill_tokens(value) for value in [
        major.major_name, *major.major_core_skills, *major.recommended_career_keywords, *course_skills,
    ]))

    def score(row):
        fit = major_fit(row.suitable_majors, major.major_id, major.major_name)
        fit_score = 48 if fit == 3 else 36 if fit == 2 else 6 if fit == 1 else 0
        disc_score = 12 if major.discipline_category in row.suitable_disciplines else 0
        overlap = sum(bool(major_terms & skill_tokens(value)) for value in (*row.recommended_skills, *row.languages_and_tools))
        return fit_score + disc_score + min(18, overlap * 3)

    return sorted(data.directions.directions, key=score, reverse=True)


def major_dynamic_skills(data, chosen, directions_by_major=None) -> list[str]:
    """Aggregate comprehensive, concrete skills across courses, outlets, directions, and bucket for a major."""
    skill_pool = data.intent_taxonomy.get("known_skills_by_discipline", {})
    if not chosen:
        return []
    bucket = discipline_skill_bucket(chosen)
    directions = directions_by_major if directions_by_major is not None else major_ranked_directions(data, chosen)
    plan = data.majors.get(chosen.major_id)
    raw: list[str] = []
    # 1. Discipline practical hands-on skill bucket (freshman-friendly concrete skills)
    raw.extend(skill_pool.get("groups", {}).get(bucket, [])[:10])
    # 2. Top-4 major-aligned direction skills & tools (PyTorch, Transformer, Agent, Figma, Revit, etc.)
    for d in directions[:4]:
        raw.extend(d.languages_and_tools[:4])
        raw.extend(d.recommended_skills[:4])
    # 3. Audited major core skills (skip bare job titles)
    raw.extend(s for s in chosen.major_core_skills if not re.search(r"(?:医师|律师|机关|管理岗|代理)$", s))
    # 4. Top-5 exact-major outlets' required skills
    matched_outlets = sorted(
        (o for o in data.outlets if major_fit(o.related_majors, chosen.major_id, chosen.major_name) >= 2),
        key=lambda o: -major_fit(o.related_majors, chosen.major_id, chosen.major_name),
    )
    for o in matched_outlets[:5]:
        raw.extend(outlet_required_skills(o)[:4])
    # 5. Non-general core course skills from the major's real curriculum
    if plan:
        for course in plan.courses:
            if course.is_core and not is_general_course(course.module):
                raw.extend(course.skills_gained)
    # 6. Remaining discipline bucket items
    raw.extend(skill_pool.get("groups", {}).get(bucket, [])[10:])

    cleaned: list[str] = []
    seen_keys: set[str] = set()
    for item in raw:
        label = item.strip()
        if not label or len(label) < 2 or len(label) > 28 or label in GENERIC_SKILL_FILLER:
            continue
        k = key(label)
        if k in seen_keys:
            continue
        seen_keys.add(k)
        cleaned.append(label)
        if len(cleaned) >= 36:
            break
    return cleaned


def major_tailored_scenarios(chosen, directions_by_major) -> list[dict]:
    if not chosen:
        return []
    bucket = discipline_skill_bucket(chosen)
    d1 = directions_by_major[0].name if directions_by_major else chosen.major_name
    d2 = directions_by_major[1].name if len(directions_by_major) > 1 else d1
    name = chosen.major_name
    if bucket == "工学-计算机软件":
        return [
            {"scenario_id": f"major_{chosen.major_id}_ai", "label": f"{name} · {d1[:12]}与进组",
             "value": f"我是{name}学生，想主攻「{d1}」或「{d2}」，怎么选苏大课题组、T0硬核竞赛并准备项目？"},
            {"scenario_id": f"major_{chosen.major_id}_job408", "label": f"{name} · 考408还是进大厂",
             "value": f"{name}专业纠结考苏大 408 还是直接校招去苏州工业园区/上海科技公司实习，每周如何分配时间？"},
        ]
    if bucket == "医学":
        return [
            {"scenario_id": f"major_{chosen.major_id}_clinic", "label": f"{name} · 考研保研与科研进组",
             "value": f"我是{name}学生，想平衡专业课绩点、附属医院见习与课题组科研，怎么规划保研/考研路径？"},
            {"scenario_id": f"major_{chosen.major_id}_bio", "label": f"{name} · 医工交叉与深造",
             "value": f"{name}想结合「{d1}」提升竞争力，有哪些苏大医学院/创新药课题组和竞赛适合本科生？"},
        ]
    if bucket == "法学":
        return [
            {"scenario_id": f"major_{chosen.major_id}_bar", "label": f"{name} · 法考/选调/律所平衡",
             "value": f"我是{name}学生，如何同时推进法考、江苏选调/入党，以及苏州上海律所或企业法务实习？"},
        ]
    return [
        {"scenario_id": f"major_{chosen.major_id}_core", "label": f"{name} · 核心方向与实习",
         "value": f"我是{name}学生，对「{d1}」和「{d2}」感兴趣，大二大三怎么选苏大课题组、高含金量竞赛和江浙沪实习企业？"},
        {"scenario_id": f"major_{chosen.major_id}_path", "label": f"{name} · 升学与就业权衡",
         "value": f"{name}专业在保研、考研、考公和直接就业之间怎么选？需要提前补齐哪些课外硬技能和证书？"},
    ]


def prioritize_by_keys(rows, priority_keys, key_fn):
    order = {k: i for i, k in enumerate(priority_keys)}
    return sorted(rows, key=lambda row: order.get(key_fn(row), len(order)))


def advisor_aliases(data):
    return {term for terms in data.intent_taxonomy.get("major_aliases", {}).values() for term in terms}


def merge_notes(intake, answer, legacy=False):
    """Separate an old caller's free-standing prefix before replacing a submitted step."""
    notes = dict(intake.step_notes)
    previous = "。".join(dict.fromkeys(notes[k] for k in sorted(notes) if notes[k]))
    prefix = intake.extra_notes
    if previous and prefix.endswith(previous):
        prefix = prefix[:-len(previous)].removesuffix("。")
    elif previous.startswith(prefix):
        prefix = ""
    if answer:
        notes[str(intake.step)] = answer
    joined = "。".join(dict.fromkeys(part for part in [prefix[:2400], *(notes[k] for k in sorted(notes))] if part))
    return notes, joined[:2400] if legacy else joined


def update_profile(intake, answer, data, legacy):
    values = intake.model_dump()
    taxonomy = data.intent_taxonomy
    names = {goal: terms[0] for goal, terms in INTERVIEW_GOALS.items()}
    names.update({row["constraint_id"]: row["label"] for row in [
        *taxonomy.get("negative_constraints", []), *SUPPLEMENT_RULES["additional_constraints"]]})
    names.update({row["pref_id"]: row["label"] for row in taxonomy.get("work_style_preferences", [])})

    def parse(text, step):
        return supplement_features(text, data, INTERVIEW_GOALS, SPECIAL_CONCERNS, step=step, legacy=legacy) if text else {}

    values["primary_goals"] = [goal for goal in intake.primary_goals if goal in INTERVIEW_GOALS]
    previous = intake.step_notes.get(str(intake.step), "")
    current = parse(answer, intake.step) if answer != previous else {}
    if previous and answer and previous != answer:
        # Drop superseded evidence while retaining choices supported by other steps.
        others = [parse(text, int(k)) for k, text in intake.step_notes.items() if k != str(intake.step)]
        for field, old in parse(previous, intake.step).items():
            if isinstance(old, list):
                values[field] = [v for v in values[field] if v not in old or any(v in row.get(field, []) for row in others)]
            elif values[field] == old and old:
                values[field] = next((row[field] for row in reversed(others) if row.get(field)), "")
    updates = []
    for field, label in SUPPLEMENT_RULES["labels"].items():
        if isinstance(values[field], list):
            before = list(dict.fromkeys(v[:100] for v in values[field]))[:24]
            merged = list(dict.fromkeys([*before, *current.get(field, [])]))[:24]
            if field == "primary_goals":
                if any(goal != "undecided" for goal in merged):
                    merged = [goal for goal in merged if goal != "undecided"]
                if "no_postgrad_exam" in current.get("excluded_preferences", []):
                    merged = [g for g in merged if g != "postgrad_exam"]
                if "no_study_abroad" in current.get("excluded_preferences", []):
                    merged = [g for g in merged if g != "study_abroad"]
            updates.extend(f"{label}：{names.get(v, v)}" for v in merged if v not in before)
            values[field] = merged
        elif current.get(field) and current[field] != values[field]:
            values[field] = current[field]
            updates.append(f"{label}：{values[field]}")
    return AdvisorIntake.model_validate(values), updates


def conduct_interview(request: AdvisorInterviewRequest, data: DataSnapshot, guardrail: Guardrail) -> AdvisorInterviewResponse:
    majors = data.majors_catalog.majors
    major_names = {row.major_name for row in majors}
    aliases = advisor_aliases(data)
    clean, passed = guardrail.filter_fields(request.model_dump(), major_names=major_names, advisor_aliases=aliases)
    fields = clean["intake"]
    for field in ("major_id", "major_name", "college", "skill_level", "weekly_hours", "academic_pace"):
        if isinstance(fields[field], str):
            fields[field] = fields[field][:150]
    fields["extra_notes"] = fields["extra_notes"][:9606]
    fields["step_notes"] = {k: v[:1200] for k, v in fields["step_notes"].items() if v}
    intake = AdvisorIntake.model_validate(fields)
    answer = clean["user_input"][:1200].strip()
    step = intake.step
    new_fields = {"known_skills", "prior_achievements", "work_styles", "excluded_preferences", "academic_pace",
                  "weekly_hours", "special_concerns"}
    legacy = request.protocol_version == 4 or (
        "protocol_version" not in request.model_fields_set and step == 4 and not (request.intake.model_fields_set & new_fields)
    )
    grade = intake.grade
    chosen = next((row for row in majors if intake.major_id and key(row.major_id) == key(intake.major_id)), None)
    if not chosen and intake.major_name:
        chosen = stated_major(intake.major_name, data, enrollment=True, college=intake.college)
    updates = []
    if answer and answer != intake.step_notes.get(str(step)):
        entered = stated_grade(answer) if step == 1 or not grade else None
        if entered and grade != entered:
            grade = entered
            updates.append("识别年级：" + GRADE_LABELS[grade - 1])
        stated = stated_major(answer, data, enrollment=True) if step == 1 or not chosen else None
        if stated and chosen != stated:
            chosen = stated
            updates.append("识别专业：" + chosen.major_name)
    eligible_grades = 5 if chosen and chosen.duration_years >= 5 else 4
    if grade and grade > eligible_grades and chosen:
        grade = None
        updates = [u for u in updates if not u.startswith("识别年级")]
    intake, changed = update_profile(intake, answer, data, legacy)
    updates.extend(changed)
    goals, interests, known, level = intake.primary_goals, intake.interest_areas, intake.known_skills, intake.skill_level
    completed = bool(grade and chosen and (request.generate_now or step == 6 or step == 4 and legacy))
    if not grade or not chosen:
        step = 1
    elif not completed and (step == 1 or step == 2 and goals or step == 3 and
                            (known or intake.prior_achievements or interests or level or answer) or step in (4, 5)):
        step += 1
    accepted = completed or step > intake.step
    step_notes, notes = merge_notes(intake, answer if accepted else "", legacy)
    if answer and accepted and not updates and answer != intake.step_notes.get(str(intake.step)):
        updates.append("补充要点：" + answer[:64])
    constraints = data.intent_taxonomy.get("negative_constraints", [])
    work_styles = data.intent_taxonomy.get("work_style_preferences", [])
    safe, accepted_output = guardrail.filter_fields({
        "intake": {**intake.model_dump(), "step": step, "grade": grade, "major_id": chosen.major_id if chosen else None,
                   "major_name": chosen.major_name if chosen else None, "college": chosen.college if chosen else None,
                   "step_notes": step_notes, "extra_notes": notes},
        "updates": updates,
    }, major_names=major_names, advisor_aliases=aliases)
    passed &= accepted_output
    updates = safe["updates"]
    intake = AdvisorIntake.model_validate(safe["intake"])
    known, interests, notes = intake.known_skills, intake.interest_areas, intake.extra_notes
    directions_by_major = major_ranked_directions(data, chosen)
    if not completed:
        question = INTERVIEW_QUESTIONS[step - 1]
        if step == 2 and chosen:
            question = f"从{chosen.major_name}出发，" + question
        if step == 3 and goals:
            question = f"围绕{'、'.join(INTERVIEW_GOALS[goal][0] for goal in goals)}，" + question
        skill_pool = data.intent_taxonomy.get("known_skills_by_discipline", {})
        bucket = discipline_skill_bucket(chosen) if chosen else ""
        ordered_goals = prioritize_by_keys(
            [{"value": goal, "label": terms[0]} for goal, terms in INTERVIEW_GOALS.items()],
            BUCKET_GOAL_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        ordered_exclusions = prioritize_by_keys(
            [{"value": row["constraint_id"], "label": row["label"]} for row in constraints],
            BUCKET_EXCLUSION_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        ordered_styles = prioritize_by_keys(
            [{"value": row["pref_id"], "label": row["label"]} for row in work_styles],
            BUCKET_WORK_STYLE_PRIORITY.get(bucket, ()), lambda row: row["value"],
        )
        major_skills = major_dynamic_skills(data, chosen, directions_by_major)
        base_scenarios = [{"value": row["prompt"], "label": row["label"], "scenario_id": row["scenario_id"]}
                          for row in data.intent_taxonomy.get("interview_scenarios", [])]
        choices = {
            1: {"grade": [{"value": str(i), "label": label} for i, label in enumerate(GRADE_LABELS[:eligible_grades], 1)],
                "major_id": [{"value": row.major_id, "label": row.major_name, "college": row.college} for row in majors]},
            2: {"primary_goals": ordered_goals,
                "excluded_preferences": ordered_exclusions},
            3: {"known_skills": options(major_skills),
                "prior_achievements": options(skill_pool.get("common_foundations_and_achievements", [])),
                "interest_areas": options(INTERVIEW_INTERESTS), "skill_level": options(INTERVIEW_LEVELS)},
            4: {"work_styles": ordered_styles,
                "interest_areas": [{"value": row.direction_id, "label": row.name} for row in directions_by_major],
                "extra_notes": options(SPECIAL_CONCERNS)},
            5: {"academic_pace": options(ACADEMIC_PACES), "weekly_hours": options(WEEKLY_HOURS),
                "special_concerns": options(SPECIAL_CONCERNS)},
            6: {"interview_scenarios": [*major_tailored_scenarios(chosen, directions_by_major), *base_scenarios]},
        }
        if updates and accepted:
            question = "已记下" + "、".join("「" + item.split("：", 1)[-1] + "」" for item in updates[:3]) + "。" + question
        question, output_passed = guardrail.filter_text(question, advisor_aliases=aliases)
        return AdvisorInterviewResponse(intake=intake, question=question, reply=question, extracted_updates=updates,
                                        guardrail_passed=passed and output_passed, quick_options=choices[step])

    focus = key(" ".join([*interests, *intake.special_concerns, notes, *known,
                          *(INTERVIEW_GOALS[goal][0] for goal in goals)]))
    signals = understand_query(focus, data, major_id=chosen.major_id, excluded_preferences=intake.excluded_preferences)
    excluded = signals["downweight_keywords"]
    selected_styles = [row for row in work_styles if row["pref_id"] in intake.work_styles or row["label"] in intake.work_styles]
    directions_by_major = viable_directions(directions_by_major, signals)
    style_directions = [value for row in selected_styles for value in row["direction_ids"]]
    preferred_categories = [value for row in selected_styles for value in row["outlet_categories"]]
    directions = direction_matches(
        signals["positive_text"], directions_by_major, semantic_ids=[*signals["direction_ids"], *style_directions],
        alternative_ids=signals["recommended_direction_ids"], excluded_ids=signals["downweight_direction_ids"],
        excluded_keywords=excluded,
    ) or [row for row in directions_by_major if row.direction_id not in signals["downweight_direction_ids"]][:3]
    outlets = rank_outlets(data, chosen.major_id, signals["positive_text"], directions, include_fallback=True,
                           excluded_keywords=excluded, preferred_categories=preferred_categories,
                           career_filters=signals["career_filters"], interview_prep=signals["interview_prep"],
                           excluded_career_filters=signals["excluded_career_filters"], avoid=signals["excluded_tags"])
    details = [match_direction_resources(row, data) for row in directions]

    undecided = "undecided" in goals or not goals and bool(re.search(UNDECIDED_PATTERN, focus))
    known = [value for value in known if value not in intake.prior_achievements]
    infer = undecided or not (known or interests or selected_styles)
    preferred_lab_ids = list(dict.fromkeys(
        row.lab_id for group in zip_longest(*(d.matched_labs for d in details))
        for row in group if row is not None
    ))
    lab_interests = [
        *interests,
        *(row.name for row in directions),
        *(kw for row in directions for kw in row.related_lab_keywords[:4]),
        *(value for row in directions for value in row.recommended_skills[:4]),
    ]
    selected_labs = diverse_labs(recommend_labs(
        data, major_id=chosen.major_id, mode="undecided_major_infer" if infer else "skill_match",
        known_skills=known, interests=lab_interests,
        excluded_keywords=excluded, preferred_lab_ids=() if infer else preferred_lab_ids,
    ), limit=4, max_per_college=1 if infer else 2)
    competitions = {row.comp_id for d in details for row in d.matched_competitions}
    appropriate = sorted(data.competitions, key=lambda row: (
        exclusion_penalty(excluded, row.name, *row.required_skills),
        row.comp_id not in competitions,
        not major_match(row.suitable_majors or row.related_majors, chosen.major_id, chosen.major_name),
        GRADE_LABELS[grade - 1] not in row.suitable_grades,
        row.tier != ("T3" if grade == 1 else "T1"),
    ))
    competition_intent = signals["competition_ids"] or signals["competition_tracks"]
    if competition_intent:
        by_id = {row.comp_id: row for row in data.competitions}
        selected_competitions = [by_id[comp_id] for comp_id in signals["competition_ids"]]
    else:
        selected_competitions = appropriate[:4]

    topics = {"credits", *goals}
    topics.update(topic for topic, terms in INTERVIEW_POLICY_TERMS.items() if any(term_in(key(term), focus) for term in terms))
    tab_topics = {"financial_aid": "financial_aid", "military_service": "military_service",
                  "scholarships": "scholarship", "party_youth_league": "party",
                  "study_abroad": "study_abroad", "postgrad_recommendation": "postgrad_recommend",
                  "entrepreneurship": "entrepreneurship"}
    topics.update(tab_topics[tab] for tab in signals["policy_tabs"] if tab in tab_topics)
    topics.update(goal for goal in ("civil_service", "postgrad_exam")
                  if any(term_in(key(term), signals["positive_text"]) for term in INTERVIEW_GOALS[goal]))
    if "civil_service" in topics:
        topics.add("xuandiao")
    cards = [{k: v for k, v in row.items() if k != "topic"} for row in interview_policy_cards(data.policies) if row["topic"] in topics]
    representatives = {}
    for row in [*directions, *directions_by_major]:
        if row.direction_id not in signals["downweight_direction_ids"]:
            representatives.setdefault(row.domain_group, row)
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
    catalog = catalog_reply(data, chosen.major_id, signals, report=True, goals=goals)
    cards = [*(card.copy() for card in catalog.policy_cards), *cards]
    extra = enrich(data, catalog, grade=grade, major=chosen.major_name, note=notes, context=focus,
                   hours=intake.weekly_hours, pace=intake.academic_pace, level=level, known=known,
                   signals=signals, directions=directions, outlets=outlets, competitions=selected_competitions,
                   policies=cards, stage=INTERVIEW_STAGE_ADVICE[grade - 1], report=True)
    summary += "\n" + diagnosis_detail(extra, known, intake.academic_pace)
    if competition_intent and selected_competitions:
        summary += "\n" + competition_schedule(selected_competitions)
    fresh_grad = bool(FRESH_GRAD_CUE.search(signals["positive_text"]))
    portal_sources = []
    if outlets and fresh_grad:
        summary += "\n" + outlet_guidance(outlets[0], {}, False, fresh_grad=True)
        portal_sources = fresh_grad_citations(outlets[0])
    if fresh_grad and (not outlets or not any(fresh_grad_query(signals["positive_text"])) and key(outlets[0].title) not in signals["positive_text"]):
        summary += "\n" + FRESH_GRAD_PROMPT
    questions = [f"我的{chosen.major_name}培养方案中，哪些课可以作为下一步的基础？",
                 "怎样把推荐的竞赛或课题组安排到这个学期？"]
    if outlets:
        questions.insert(0, f"我想了解「{outlets[0].title}」，应该先补哪项技能？")
    summary += "".join(f"\n{card['title']}：{card['official_policy_text']}" for card in cards if card.get("official_policy_text"))
    # As in chat, catalog records were checked at load time with field-aware tuition rules.
    records = {k: extra.pop(k) for k in ("matched_companies", "matched_graduate_programs", "matched_playbook")}
    safe, output_passed = sanitize_advisor_output(guardrail, {
        **extra, "extracted_updates": updates, "reply": summary, "follow_up_questions": questions, "policy_cards": cards,
        "cited_sources": [source.model_dump() for source in [*competition_citations(selected_competitions), *portal_sources, *catalog.cited_sources]],
        "top_three_actions": grounded_takeaways(directions=directions, labs=selected_labs,
                                               competitions=selected_competitions if competition_intent else (), policies=cards, outlets=outlets),
        "understood_signals": signals["understood_signals"], "excluded_notes": signals["gentle_notes"],
        "skill_gap_summary": skill_gap(known, intake.prior_achievements, selected_labs, grade),
    }, major_names=major_names)
    return AdvisorInterviewResponse(
        intake=intake, completed=True, diagnosis_summary=safe["reply"], **records, **safe,
        intent_mode="undecided_explore_all" if undecided else "targeted_recommendation", show_all_directions_picker=undecided,
        recommended_directions=list(representatives.values()) if undecided else directions,
        recommended_outlets=outlets, recommended_labs=selected_labs[:4], recommended_competitions=selected_competitions,
        guardrail_passed=passed and output_passed,
    )
