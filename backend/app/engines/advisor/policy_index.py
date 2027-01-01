"""Policy tree indexing, destination routing, matching, and grounded action takeaways."""
import re

from ...core.guardrail import Guardrail
from ...data.provenance import PROVENANCE, is_http_url
from ...schemas import PoliciesBundle
from ..text_matching import key, term_in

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
    "all_advancement": ("升学", "全政策", "二次选拔", "书院", "敬文", "唐文治", "转专业", "辅修", "双学位", "微专业", "双千", "分流",
                        "拔尖", "卓越班", "英才班", "毕业", "结业", "肄业", "学士学位", "学业预警", "学业警示", "退学", "缓退", "试读",
                        "补考", "重修", "四六级", "cet-4", "cet-6", "教资", "法考", "cpa", "软考", "执业药师", "普通话",
                        "aigc", "查重", "学位法", "学术不端", "预警期刊", "carsi", "图书馆", "心理", "心理中心", "12356", "校医院",
                        "数智学工", "智慧学工", "云中苏大", "网上事务中心", "成绩单", "自助机", "webvpn", "实验安全"),
    "postgrad_recommendation": ("推免", "保研", "500分制", "发展素质", "研支团", "支教团", "行政保研", "辅导员专项", "国优计划", "直博", "硕博连读",
                                "夏令营", "预推免", "九推", "首修"),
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
    # Extended bundles have sources but no standalone legacy DOM anchors.
    if section_id in {"transfer_minor_honors", "academic_rules_and_portals",
                      "certs_and_academic_integrity", "baoyan_rules_and_campus_support"}:
        section_id = ""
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


def startup_policy_cards(policies: PoliciesBundle):
    groups = policies.entrepreneurship
    for section, section_key, field in (
        ("campus_startup_support", "academic_leave_and_flexible_system", "key_rules"),
        ("suzhou_opc_and_city_policies", "opc_space_compute_and_tools", "items"),
    ):
        row = groups.get(section, {}).get(section_key, {})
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
        yield {
            "title": row["title"], "summary": summary, **policy_destination("opc_startup", section),
            **{f: row[f] for f in ("source_url", "confidence_status", "collected_at")},
        }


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
            (value[name] for name in (
                "title", "name", "policy_name", "stage_name", "scenario", "region",
                "regulation_name", "type", "stage", "period", "step", "major", "grade", "role",
                "section_title", "category_name", "module_name", "module_title",
            ) if isinstance(value.get(name), str)), "",
        )
        fields = (*SUMMARY_FIELDS[:2], "key_point", *SUMMARY_FIELDS[2:]) if extended else SUMMARY_FIELDS
        facts = [text for name in fields for text in _text_parts(value.get(name))]
        if tab == "military_service":
            facts = ["。".join(row["title"] for row in value.get("policy_highlights", []) if row.get("title"))]
            facts.extend(_text_parts(value.get("application_timeline")))
        elif extended:
            facts = list(dict.fromkeys(facts or _text_parts({
                name: child for name, child in value.items()
                if name not in ("title", "module_title", "name")
            })))
        source = locate_policy_source(value) or parent_source or value
        if field == "party_membership":
            stages = " → ".join(
                row["stage_name"] for row in value.get("five_stages", [])
                if isinstance(row, dict) and isinstance(row.get("stage_name"), str)
            )
            if stages:
                facts.insert(0, stages)
        if field == "innovation_credits" and type(value.get("max_credits")) is int:
            facts.insert(0, f"最高可认定 {value['max_credits']} 学分，按当年认定条例与学院通知申请。")
        if title and facts:
            aliases = [alias for fragment, terms in POLICY_ALIASES.items() if fragment in title for alias in terms]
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

    legacy_tabs = {
        "postgrad_recommendation": "postgrad_recommendation", "postgrad_entrance_exam": "exams",
        "civil_service_and_xuandiao": "exams", "student_work_and_volunteer_strategy": "student_work_and_volunteer_strategy",
    }
    for field, tab in legacy_tabs.items():
        walk(policies.advancement.get(field), tab, field, section_id=field)
    walk(policies.advancement.get("items"), "all_advancement", "items")
    advanced_tabs = {
        "baoyan_tuimian": "postgrad_recommendation", "domestic_kaoyan": "exams",
        "public_sector_and_grassroots": "exams", "hk_macau_tw_and_joint_master": "study_abroad",
    }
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
    # v24.0 expanded campus knowledge bases (indexed concisely to keep BM25 within gzip budget)
    for bundle_attr, tab_name in (
        ("transfer_minor_honors", "all_advancement"),
        ("academic_rules_and_portals", "all_advancement"),
        ("certs_and_academic_integrity", "all_advancement"),
        ("baoyan_rules_and_campus_support", "postgrad_recommendation"),
    ):
        bundle = getattr(policies, bundle_attr, None)
        if not isinstance(bundle, dict) or not bundle:
            continue
        root_source = locate_policy_source(bundle) or bundle
        walk(bundle, tab_name, bundle_attr, section_id=bundle_attr, extended=True, parent_source=root_source)
    return entries


def _query_words(text: str) -> set[str]:
    words = set(re.findall(r"[a-z][a-z0-9+#.-]+", text))
    for phrase in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(phrase[i:i + 2] for i in range(len(phrase) - 1))
    return words - WORD_STOP


def direct_aid_matches(message: str, index: list[dict]) -> list[dict]:
    if re.search(r"当兵.*(?:学费|多少钱)|入伍.*学费|退役.*补偿", message):
        return [
            row for row in index
            if row["policy_tab"] == "military_service" and row["policy_section_id"] == "financial_and_tuition_benefits"
        ]
    if re.search(r"多少钱|多少元|金额|奖学金标准|国奖.*国励|国励.*国奖", message):
        return [
            row for row in index
            if row["policy_tab"] == "scholarships"
            and row["policy_section_id"] in ("sch_national", "sch_national_励志")
            and any(term_in(key(alias), message) for alias in row["aliases"])
        ]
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
        regional = [
            row for score, row in ranked if score >= 14 and " · " in row["title"]
            and any(term_in(alias, message) for alias in row["aliases"])
        ]
        chosen.extend(row for row in regional if row not in chosen)
    chosen.extend(row for row in relevant if row not in chosen)
    return chosen[:6 if len(scopes["study_abroad"]) >= 3 else 4]


def related_policy_rows(directions, index, limit=2):
    topics = {
        "升学体制与留学": "大创 立项" if "dachuang" in directions[0].direction_id else "苏大交换生 留学",
        "经管与法政": "考公 选调" if "civil_service" in directions[0].direction_id else "大创 立项",
        "理工科研": "大创 立项",
    }
    return policy_matches(topics.get(directions[0].domain_group, "大创 双创学分"), index)[:limit]


def action_takeaways(week: str, semester: str, watch: str) -> list[str]:
    return [f"本周行动：{week}", f"本学期主攻：{semester}", f"重点盯防：{watch}"]


def grounded_takeaways(*, directions=(), labs=(), competitions=(), policies=(), outlets=()) -> list[str]:
    if any(card["policy_tab"] == "military_service" for card in policies):
        return action_takeaways(
            "向学校人武部核对当年报名窗口和保留学籍材料。",
            "和辅导员梳理在校入伍及退役复学的学业衔接安排。",
            "记录学费补偿和退役复学的办理期限，核对当年官方通知。",
        )
    watch = (
        f"核对「{policies[0]['title']}」的适用条件与截止日。" if policies
        else "每周检查核心课与通识学分进度，给课外项目留出余量。"
    )
    if competitions:
        lead = competitions[0]
        focus = "、".join(lead.required_skills[:2]) or "作品演示与答辩"
        return action_takeaways(
            f"打开「{lead.name}」当年通知，核对报名和校内选拔。",
            f"围绕{focus}做一个可演示的参赛作品。",
            watch if policies else "标记报名截止日和决赛周，提前核对组队资格。",
        )
    if directions:
        lead = directions[0]
        focus = "、".join(lead.recommended_skills[:2]) or lead.name
        return action_takeaways(
            f"从「{lead.name}」选一个入门练习并记录结果。",
            f"集中练习{focus}，整理一份可展示的成果。",
            watch,
        )
    if policies:
        return action_takeaways(
            f"打开「{policies[0]['title']}」的官方通知，列出待核对的问题。",
            "按适用条件补齐证明材料，在日历上预留提交时间。",
            watch,
        )
    if labs:
        lead = labs[0]
        focus = "、".join((lead.missing_skills or lead.required_skills.core_tech)[:2]) or "课题组的公开研究方向"
        return action_takeaways(
            f"查阅「{lead.lab_name}」的公开项目与进组要求。",
            f"围绕{focus}做一次可复现的小练习。",
            "联系前确认导师的公开渠道与本科生招募安排。",
        )
    if outlets:
        lead = outlets[0]
        focus = "、".join(lead.must_have_skills[:2]) or "岗位要求中的一项核心技能"
        return action_takeaways(
            f"对照「{lead.title}」的要求做一份技能差距表。",
            f"练习{focus}并把结果整理成作品。",
            "提前核对实习投递与课程考试的时间冲突。",
        )
    return action_takeaways(
        "选一个感兴趣的方向，用一小时完成入门练习。",
        "每两周做一个小项目，用成果比较两个方向。",
        watch,
    )


def interview_policy_cards(policies, indexed_policies=None):
    advanced = policies.all_advancement.get("sections", {})
    public_rows = advanced.get("public_sector_and_grassroots", {}).get("items", [])
    credit = policies.curriculum_credit_rules.get("general_education_electives", {})
    categories = credit.get("mandatory_category_requirements")
    art = next((row for row in categories if isinstance(row, dict) and row.get("is_hard_requirement")), {}) if isinstance(categories, list) else {}
    seminar = policies.curriculum_credit_rules.get("freshman_seminar", {})
    cards = [
        {
            "topic": topic, "title": title, "summary": str(summary), "policy_tab": tab,
            **policy_destination(tab),
            "source_url": source.get("source_url", ""), "confidence_status": source.get("confidence_status", "待核实"),
            "collected_at": source.get("collected_at", ""),
        }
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
    destinations = {
        "financial_aid": "national_grants",
        "scholarship": "national_standard_update_2024_2026",
        "military_service": "financial_and_tuition_benefits",
    }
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
