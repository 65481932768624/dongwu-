"""Deterministic query expansion using the local campus taxonomy."""

import re
from collections import Counter
from collections.abc import Sequence
from functools import lru_cache

from ..data_loader import DataSnapshot
from ..schemas import CatalogMajorItem
from .recommender import COMPETITION_ALIASES, DIRECTION_ALIASES, ascii_term, key, term_in

DISCIPLINE_BUCKETS = {
    "文学": "文学外语传媒", "历史学": "历史哲学", "哲学": "历史哲学",
    "教育学": "教育学与体育", "艺术学": "艺术学与音乐",
}
SOFTWARE_MAJORS = {
    "人工智能", "数据科学与大数据技术", "计算机科学与技术", "软件工程",
    "物联网工程", "网络工程", "网络空间安全",
}
MATERIALS_MAJORS = {
    "化学工程与工艺", "材料科学与工程", "高分子材料与工程", "环境工程", "纳米材料与技术",
    "功能材料", "建筑环境与能源应用工程", "新能源材料与器件", "能源与动力工程", "纺织工程",
    "服装设计与工程", "非织造材料与工程", "轻化工程", "冶金工程", "金属材料工程",
    "生物制药", "建筑学", "城乡规划", "风景园林", "历史建筑保护工程",
}
POLICY_PATTERNS = {
    "military_service": r"二等功|当兵|入伍|参军|应征|征兵|兵役|退役|退伍|士兵专项|家庭优待金|退役金|女兵|直招军官|直招军士|人武部|武装部",
    "financial_aid": r"助学金|助学贷款|贫补|资助体系|经济支持|家庭经济困难|困难认定|困难补助|勤工|绿色通道|学费补偿|贷款代偿",
    "scholarships": r"奖学金|国奖|评奖评优|国励",
    "curriculum_credit_rules": r"通识|美育|选课|退选|补选|新生研讨|劳育",
    "party_youth_league": r"入党|入团|团推优|团籍|团组织|智慧团建",
    "study_abroad": r"留学|海外|交换生|校际交换|出国|访学|csc",
    "entrepreneurship": r"大创|双创|创新创业|孵化",
    "opc_startup": r"(?<![a-z0-9])opc(?![a-z0-9])|一人公司|休学创业|算力券|词元券",
    "postgrad_recommendation": r"推免|保研|研支团|夏令营",
    "exams": r"考研|硕士研究生招生|考公|公务员|选调|西部计划|三支一扶|军队文职",
    "all_advancement": r"转专业|辅修|书院|双学位|学业预警|补考|重修|微专业",
}
MODULE_PATTERNS = {
    "graduate_programs": r"408|研究生(?:招生)?(?:专业)?(?:目录|全库)|研究生招生专业|研招|硕士(?:招生目录|专业目录)",
    "yrd_companies": r"(?:江浙沪|长三角|苏州(?!大学)|上海|杭州|南京|园区).{0,16}(?:实习|公司|企业|就业|工作)|实习(?:企业|公司|单位)(?:库)?",
    "ai_risk": r"高冲击岗位|ai\s*(?:冲击|风险|替代|取代)|高冲击预警|中度重构|低冲击高壁垒",
    "career_playbooks": r"天坑专业|冷门专业怎么办|冷门专业.{0,10}(?:求职|就业|找工作|出路)|冷门(?:求职|就业)|分学科.{0,8}(?:求职|攻略)|求职攻略",
}
# Keep these expressions portable. The static export consumes this same rule table.
SUPPLEMENT_RULES = {
    "composite": r"课题组|实验室|进组|竞赛|比赛|学习方向|学什么|路线|政策|奖学金|助学|入伍|入党|本科直通|面试|推荐.{0,6}岗位|求职岗位|学业规划",
    "levels": [
        [r"零基础|没(?:有)?基础|不会|小白|刚起步|没经验|新手", "零基础"],
        [r"有实习或科研经验|有实习经验|有科研经验|实习过", "有实习或科研经验"],
        [r"做过课程项目|做过项目|课程大作业", "做过课程项目"],
        [r"有(?:一些|点|一定|一点)?基础|略懂|入过门", "有一些基础"],
    ],
    "labels": {
        "primary_goals": "新增主线", "known_skills": "已会技能", "prior_achievements": "已有成果",
        "interest_areas": "兴趣方向", "work_styles": "做事方式", "excluded_preferences": "识别避坑偏好",
        "academic_pace": "学业节奏", "weekly_hours": "每周可投入", "special_concerns": "重点关切", "skill_level": "当前基础",
    },
    "grade": r"(?:大|本科)(?:学)?([一二三四五1-5])|([一二三四五1-5])年级|新生(?!研讨)|刚入学|毕业班|研前",
    "identity": r"我是|我读|我学|就读|本人|专业(?:是|为|:)|大[一二三四五1-5]|[一二三四五1-5]年级|刚入学|新生|毕业班|研前",
    "target": r"跨考|转去|转入|想学|打算学|想做|考虑|感兴趣|专业方向|想转|准备学|想考|喜欢|不想|已过|证书|擅长|会用|我会",
    "skill": r"^(?:我(?:现在|目前)?|已经|还|也|稍微|目前|以前|之前|只|比较|有点|已)*(?:会用|会写|已?会技能|掌握了?|熟悉|熟练使用|熟练|接触过|使用过|用过|学过|懂|会(?!计|被|不|影响|有))\s*(?:一点点?|一些|点儿?|了|的)?\s*[:：=]?\s*",
    "interest": r"(?:想(?:要)?(?:学(?:习)?|做|搞|研究|试试|探索|往)|打算学|准备学|希望(?:往|学|做|向)|对(.+?)(?:很?感兴趣|有兴趣)|喜欢|偏爱|感兴趣(?:的方向)?(?:是)?|倾向于|热爱|更偏向)",
    "achievement": r"^(?:我)?(?:过了?|已过|通过|拿过|考过|取得|获得|参与过|主持过|带过|做过|获奖|曾获|拿到|参加过|担任过|发表过)|证书|获奖|[一二三]等奖|[国省校]奖|立项|结项|[四六]级|四六级|cet[- ]?[46]|雅思|托福|教资|计算机二级|普通话|大创|实习|论文|软著|专利|班委|队长|学生干部",
    "past": r"已|过|拿到|获得|担任|发表|有过|曾|做了|当了|带队|获奖|证书|[一二三]等奖|[四六]级通过|实习经历|雅思\s*\d|托福\s*\d",
    "future": r"想|考虑|希望|打算|准备|怎么|如何|计划|纠结|申请|需要|拟|感兴趣|要考|能否|吗|没|未|不|怕|找|推荐|关心|关注",
    "negative": r"不想|不要|不考虑|不喜欢|不打算|不愿|不学|不写|避开|排除|怕做|讨厌|没学过|没做过|还没|没过|未通过",
    "skip_skill": r"^(?:我|也|还|但|以后|将来|未来|接下来|我还|我也|我以后|目前|现在|之后|然后|另外|接着|并且|同时|自己|我现在|比较|非常|特别|很|更|主要|个人)$|不|想|希望|喜欢|怕|感兴趣|打算|准备|每天|每周|小时|[0-9]h|年级|大[一二三四五]|预算|关注|目标|基础$|考虑|挂科|压力|有点|纠结|迷茫|^\[|[？?]|专业$|^我叫|学号|手机|姓名|邮箱|政策|[奖助]学金|入党|入伍",
    "split": r"[、，,。；;！!？?\n]|但是|不过|(?:并且|同时|还|也|但)?(?<!不)(?=想学|打算学|准备学|希望往|我会|喜欢|不想|避开)",
    "separator": r"\s*(?:以及|还有|和|与|(?<!\+)\+(?!\+)|/)\s*",
    "hour": r"(?:(每天|每日|一周|每周|每星期|一天|周末)(?:可(?:以)?|大概|约|能|只有|只能|只(?!有|能)|有|抽出?|投入|挤出|用|学习|安排|不到|\s)*)?(\d{1,2}(?:\.\d+)?|[一二两三四五六七八九十]{1,3}|半)\s*(?:[-~～—–到至]\s*(\d{1,2}(?:\.\d+)?|[一二两三四五六七八九十]{1,3}))?\s*个?\s*(?:小时|钟头|h(?:ours?)?(?![a-z]))\s*(以上|以内|以下)?",
    "job": r"工程师|开发岗|[前后]端|产品经理|游戏策划|数据分析师|求职|应聘|工作|就业|校招|岗位|企业|公司|大厂|实习|秋招|春招|设计师|做运营|职业|去(?:苏州|杭州|上海|南京)|苏州工业园区",
    "grad": r"408|考研|跨考|保研|推免|读研|研招|研究生|升学|学硕|专硕|硕士|深造",
    "plan": r"小时|每周|每天|一周|怎么排|安排|时间预算|本周计划|行动计划|排.{0,8}行动|路线图|下一步",
    "reference": r"第([一二三四五1-5])(?:个|项|条|家|场|组)?|上面(?:的)?(?:那个|这个|那项)?|刚才(?:的)?(?:那个|这个)?|(?:这个|那个)(?!学期|星期|周|月|年)",
    "change": r"换成|换个|避开|不考虑|排除|不写代码|不想写|不要硬件|不要高冲击",
    "extras": {
        "direct_employment": r"不想读研|只想直接工作|早点就业|想入职",
        "postgrad_exam": r"408|读研|研招|研究生|升学|专硕|学硕",
        "research_lab": r"竞赛|比赛|参赛|发论文|实验室|进组|挑战杯",
        "undecided": r"纠结|犹豫|没方向|不清楚",
    },
    "concerns": {"financial_aid": 0, "scholarships": 1, "party_youth_league": 2,
                 "entrepreneurship": 4, "curriculum_credit_rules": 5, "military_service": 6},
    "constraints": {
        "no_heavy_coding": ["不写代码", "不想编程", "避开编程", "不要写代码", "不想天天卷底层代码"],
        "no_wet_lab_or_nightshift": ["怕做湿实验", "避开湿实验", "不做湿实验"],
        "weak_math": ["数学不太好", "高数挂了"], "weak_english": ["英语弱"],
        "low_budget": ["经济困难", "没钱报班", "家庭困难"],
        "no_postgrad_exam": ["不想读研", "不考虑考研", "不考研"],
    },
    "additional_constraints": [
        {"constraint_id": "no_hardware", "label": "避开硬件",
         "trigger_phrases": ["不想卷纯硬件", "不想卷硬件", "不想做硬件", "不想搞硬件", "不要硬件", "不考虑硬件", "不想硬件", "避开硬件", "避开纯硬件"],
         "downweight_direction_ids": ["mcu_embedded_hardware", "fpga_ic_design", "robotics_embodied_ai", "mech_cad_cae_plc"],
         "downweight_keywords": ["硬件", "单片机", "嵌入式", "FPGA", "PCB", "芯片"],
         "recommended_direction_ids": ["ai_office_nocode_coze_dify", "pm_ui_ux_design", "data_science_ba"],
         "gentle_note": "已避开硬件方向，优先比较软件工具、数据分析和产品设计。"},
        {"constraint_id": "no_high_ai_risk", "label": "避开高冲击岗位",
         "trigger_phrases": ["不考虑高冲击", "不要高冲击", "排除高冲击", "避开高冲击", "不想做高冲击"],
         "downweight_direction_ids": [], "downweight_keywords": [], "recommended_direction_ids": [],
         "gentle_note": "已排除标注为高冲击预警的岗位，请继续对照其中需要独立判断的任务。"},
    ],
    "exclude_directions": {
        "no_heavy_coding": ["python_eng_fullstack", "frontend_ts_fullstack", "mobile_app_dev",
                            "unity_game_dev", "unreal_engine_3d", "mcu_embedded_hardware"],
    },
    "situations": {
        "failed_course_gpa_recovery": r"低绩点|低gpa|挂了科|绩点不理想",
        "financial_aid_zero_cost": r"经济困难|家庭困难|助学金|贫困|没钱",
        "dilemma_grad_vs_job": r"(?:考研|读研|保研).{0,10}(?:就业|工作)|(?:就业|工作).{0,10}(?:考研|读研|保研)|纠结",
        "niche_major_breakthrough": r"冷门专业|专业冷门",
        "ai_impact_anxiety": r"ai.{0,5}(?:冲击|取代|替代|抢)|高冲击",
        "suda_kaoyan_408": r"408|跨考|研招",
        "yrd_city_internship": r"(?:苏州(?!大学)|上海|杭州|南京|园区|江浙沪).{0,12}(?:实习|就业|工作|企业|公司)",
        "time_crunch_anti_burnout": r"课业太重|时间紧|太忙|课业压力",
        "military_service_plan": r"当兵|入伍|征兵",
        "civil_service_party_xuandiao": r"入党|选调",
    },
}

COMPETITION_SHORTCUTS = {
    "临床技能": ("临床", "技能"), "蓝桥": ("蓝桥杯",), "电赛": ("电子设计竞赛",),
    "天梯": ("天梯赛",), "码蹄": ("码蹄杯",), "打acm": ("icpc",),
    "工训": ("工训赛",), "无人机": ("无人机", "创新设计"),
    "西门子杯": ("西门子杯",), "智能车": ("智能汽车竞赛",), "crc": ("中国机器人大赛",),
    "中国机器人大赛": ("中国机器人大赛",), "码蹄杯": ("码蹄杯",), "百度之星": ("百度之星",),
    "集创赛": ("集成电路创新创业大赛",), "嵌入式": ("嵌入式芯片与系统设计竞赛",), "工训赛": ("工训赛",),
}
COMPETITION_EDITIONS = {
    "comp_nuedc_even_ti": "comp_nuedc",
    "comp_smartcar_outdoor": "comp_smartcar",
}
T0_COMPETITION_PATTERN = re.compile(r"(?<![a-z0-9])t0(?![a-z0-9])|硬核(?:竞赛|比赛|赛事|国赛)|顶尖硬核")
CAREER_FILTER_CUES = {
    "degree_preference": {
        "本科直通": r"本科直通", "本硕兼收（本科可冲）": r"本硕兼收|本科可冲", "建议读研深造": r"建议读研(?:深造)?",
    },
    "cross_major_difficulty": {
        "跨专业友好": r"跨专业友好|跨专业转入友好", "需补核心基础": r"需补核心基础", "强专业壁垒": r"强专业壁垒",
    },
    "suzhou_ecosystem_fit": {
        "苏州优势集群": r"苏州(?:工业)?园区|苏州优势集群", "长三角高需求": r"长三角高需求", "全国通用岗": r"全国通用岗",
    },
}
CAREER_NEGATION = re.compile(r"(?:不考虑|不要|不想|排除|避开|不选|不推荐)\s*(?:考虑|选择|推荐|要|找|看|推|筛选)?\s*(?:标为|属于|偏向|要求)?\s*[「“\"]?\s*$")
CAREER_LIST_JOIN = re.compile(r"\s*(?:岗位|方向|类型|职类)?\s*[」”\"]?\s*(?:[、/]|和|或|以及|及)\s*[「“\"]?\s*")
INTERVIEW_PREP_PATTERN = re.compile(r"面试(?:真题|模拟题|练习题|题)|校招面试")
EXPLORE_PATTERN = re.compile(r"能(?:干|做)(?:啥|什么)|想做点什么|不知道|没想好|迷茫")


def discipline_skill_bucket(major: CatalogMajorItem) -> str:
    name = re.split(r"[（(]", major.major_name)[0]
    if name in {"应用心理学", "运动康复"}:
        return "教育学与体育"
    discipline = major.discipline_category
    if discipline == "工学":
        if name in SOFTWARE_MAJORS:
            return "工学-计算机软件"
        if name in MATERIALS_MAJORS:
            return "工学-化工材料建筑纺织"
        return "工学-硬件机械制造"
    return DISCIPLINE_BUCKETS.get(discipline, discipline)


@lru_cache(maxsize=8192)
def phrase_pattern(phrase: str):
    return ascii_term(phrase) if phrase.isascii() else re.compile(re.escape(phrase))


def competition_matches(message: str, data: DataSnapshot, hits=(), tracks=()):
    ranked = []
    named = set()
    top_tier = T0_COMPETITION_PATTERN.search(message)
    fallback_tracks = Counter()
    for row in data.competitions:
        if (top_tier and row.tier != "T0") or (tracks and row.hard_tech_track not in tracks):
            continue
        name = key(row.name)
        fragments = {name, key(re.split(r"[（(]", row.name, maxsplit=1)[0].strip("“”"))}
        fragments.update(key(term) for term in re.findall(r'[（(“]([^）)”]+)[）)”]', row.name))
        aliases = {key(term) for term in (*row.aliases, *COMPETITION_ALIASES.get(row.comp_id, ()))}
        fragments.update(aliases)
        explicit_score = max((20 + min(25, len(term)) for term in fragments
                              if (len(term) >= 3 or term in aliases and len(term) == 2 and not term.isascii())
                              and term_in(term, message)), default=0)
        # Literal names and aliases outrank catalog terms inferred from a broader nickname.
        score = 2 * explicit_score
        for trigger, intent in hits:
            canonical = key(intent["canonical"])
            if any(term_in(term, canonical) for term in fragments if len(term) >= 3):
                score = max(score, 36)
            elif term_in(trigger, name):
                score = max(score, 32)
        shortcut = any(term_in(alias, message) and all(term_in(term, name) for term in terms)
                       for alias, terms in COMPETITION_SHORTCUTS.items())
        if shortcut:
            score = max(score, 30) if row.tier != "T0" else max(score, 44) + 14
        if explicit_score or shortcut:
            named.add(row.comp_id)
        if row.hard_tech_track and term_in(key(row.hard_tech_track), message):
            score = max(score, 10)
        if score:
            ranked.append((-score, -explicit_score, row.tier, row.comp_id))
        elif top_tier:
            # Spread a general T0 shortlist across tracks while keeping named matches first.
            ranked.append((fallback_tracks[row.hard_tech_track], 0, row.tier, row.comp_id))
            fallback_tracks[row.hard_tech_track] += 1
    ranked_ids = [row_id for _, _, _, row_id in sorted(ranked, key=lambda entry: entry[:3])]
    family = lambda row_id: COMPETITION_EDITIONS.get(row_id, row_id)
    families = {family(row_id) for row_id in named}
    if not families:
        return ranked_ids[:5]
    # The limit counts families. Keep qualifying alternate editions with the named family.
    primary = {}
    for row_id in ranked_ids:
        if family(row_id) in families:
            primary.setdefault(family(row_id), row_id)
    remaining = [row_id for row_id in ranked_ids if family(row_id) not in families]
    extra = max(0, max(6, len(families)) - len(primary))
    return [*primary.values(), *(row_id for row_id in ranked_ids if family(row_id) in primary
                                 and row_id != primary[family(row_id)]), *remaining[:extra]]


def career_preferences(message: str):
    cues = sorted((match.start(), match.end(), field, value)
                  for field, options in CAREER_FILTER_CUES.items() for value, pattern in options.items()
                  for match in re.finditer(pattern, message))
    included, excluded, positive = {}, {}, []
    previous_end = 0
    previous_negative = False
    for start, end, field, value in cues:
        gap = message[previous_end:start]
        negative = bool(CAREER_NEGATION.search(gap) or (previous_negative and CAREER_LIST_JOIN.fullmatch(gap)))
        if negative:
            excluded.setdefault(field, [])
            if value not in excluded[field]:
                excluded[field].append(value)
        else:
            positive.append((field, value))
        previous_end, previous_negative = end, negative
    for field, value in positive:
        if value not in excluded.get(field, ()):
            included.setdefault(field, value)
    return included, excluded


def understand_query(message: str, data: DataSnapshot, *, major_id: str | None = None,
                     excluded_preferences: Sequence[str] = ()) -> dict:
    taxonomy = data.intent_taxonomy
    text = key(message)
    selected = {key(value) for value in excluded_preferences}
    constraints = []
    masked = text
    for entry in [*taxonomy.get("negative_constraints", []), *SUPPLEMENT_RULES["additional_constraints"]]:
        extra = SUPPLEMENT_RULES["constraints"].get(entry["constraint_id"], [])
        phrases = sorted(map(key, [entry["label"], *entry["trigger_phrases"], *extra]), key=len, reverse=True)
        if not ({key(entry["constraint_id"]), *phrases} & selected or any(term_in(term, text) for term in phrases)):
            continue
        constraints.append(entry)
        for phrase in phrases:
            masked = phrase_pattern(phrase).sub(lambda match: " " * len(match[0]), masked)

    occupied = bytearray(len(text))
    hits = []
    synonyms = sorted(taxonomy.get("colloquial_synonyms", {}).items(), key=lambda pair: -len(pair[0]))
    for phrase, entry in synonyms:
        trigger = key(phrase)
        # A grade calculation is an academic question, not an achievement signal.
        if trigger in {"绩点", "gpa"} and re.search(r"怎么算|如何算|计算|换算|折算|算法|公式", text):
            continue
        # Explicit aid needs and negative phrases still expand on the original text.
        haystack = text if entry["intent"] == "negative" or re.search(POLICY_PATTERNS["financial_aid"], key(entry["canonical"])) else masked
        matched = False
        for match in phrase_pattern(trigger).finditer(haystack):
            start, end = match.span()
            if not any(occupied[start:end]):
                occupied[start:end] = b"\1" * (end - start)
                matched = True
        if matched:
            hits.append((trigger, entry))

    tabs = []
    for trigger, entry in hits:
        if entry["intent"] in {"policy", "exam"}:
            for evidence in (trigger, key(entry["canonical"]), key(" ".join(entry.get("keywords", [])))):
                inferred = [tab for tab, pattern in POLICY_PATTERNS.items() if re.search(pattern, evidence)]
                if inferred:
                    tabs.extend(inferred)
                    break
            else:
                if entry["intent"] == "exam":
                    tabs.append("exams")
    if any(row["constraint_id"] == "low_budget" for row in constraints):
        tabs.append("financial_aid")
    tabs.extend(tab for tab, pattern in POLICY_PATTERNS.items() if re.search(pattern, masked))
    tabs = list(dict.fromkeys(tabs))

    def collect(rows, field):
        return list(dict.fromkeys(value for row in rows for value in row.get(field, [])))

    entries = [entry for _, entry in hits]
    excluded_ids = collect(constraints, "downweight_direction_ids")
    alternatives = [direction_id for direction_id in collect(constraints, "recommended_direction_ids")
                    if direction_id not in excluded_ids]
    signals = ["识别到资助/贫困助学金需求"] if "financial_aid" in tabs else []
    if major := data.majors.get(major_id):
        signals.append(f"当前专业：{major.major_name}")
    signals.extend(f"识别到负向偏好：{row['label']}" for row in constraints)
    if alternatives:
        available = {row.direction_id: row.name for row in data.directions.directions}
        names = [available[direction_id] for direction_id in alternatives if direction_id in available]
        if names:
            signals.append("匹配替代方向：" + "、".join(names[:3]))
    competition_text = masked
    for direction in data.directions.directions:
        label = key(direction.name)
        for left, right in (("「", "」"), ("“", "”")):
            competition_text = competition_text.replace(left + label + right, " ")
    if not re.search("竞赛|比赛|赛程|参赛|赛事|t0", competition_text):
        # A previous role can share a nickname with a hardware contest.
        if any(row["constraint_id"] in ("no_hardware", "no_heavy_coding") for row in constraints):
            competition_text = competition_text.replace("嵌入式", " ").replace("智能车", " ")
    tracks = {row.hard_tech_track for row in data.competitions if term_in(key(row.hard_tech_track), competition_text)}
    competition_ids = competition_matches(competition_text, data, [
        (trigger, row) for trigger, row in hits if row["intent"] == "competition" and term_in(trigger, competition_text)
    ], tracks)
    if competition_ids:
        names = {row.comp_id: row.name for row in data.competitions}
        signals.append("识别到竞赛：" + "、".join(names[comp_id] for comp_id in competition_ids[:3]))
    career_filters, excluded_career_filters = career_preferences(masked)
    interview_prep = bool(INTERVIEW_PREP_PATTERN.search(masked))
    signals.extend(f"岗位筛选：{value}" for value in career_filters.values())
    signals.extend(f"排除岗位：{value}" for values in excluded_career_filters.values() for value in values)
    if interview_prep:
        signals.append("识别到校招面试备考需求")
    canonicals = list(dict.fromkeys(entry["canonical"] for entry in entries if entry["intent"] != "negative"))
    signals.extend(f"识别到：{label}" for label in canonicals[:5])
    catalog_modules = [module for module, pattern in MODULE_PATTERNS.items() if re.search(pattern, masked)]
    return {
        "intents": list(dict.fromkeys([*(entry["intent"] for entry in entries),
                                      *(["competition"] if competition_ids else []),
                                      *(["career"] if career_filters or excluded_career_filters or interview_prep else []),
                                      *(["exploration"] if EXPLORE_PATTERN.search(text) else [])])),
        "canonical_intents": canonicals, "matched_phrases": [trigger for trigger, _ in hits],
        "subject_ids": collect([row for row in entries if row["intent"] in ("direction", "learning", "outlet")], "direction_ids"),
        "keywords": collect(entries, "keywords"), "direction_ids": collect(entries, "direction_ids"),
        "policy_tabs": tabs, "catalog_modules": catalog_modules, "competition_ids": competition_ids, "competition_tracks": tracks,
        "career_filters": career_filters, "excluded_career_filters": excluded_career_filters, "interview_prep": interview_prep,
        "excluded_tags": [row["constraint_id"] for row in constraints],
        "downweight_direction_ids": excluded_ids, "downweight_keywords": collect(constraints, "downweight_keywords"),
        "recommended_direction_ids": alternatives, "gentle_notes": [row["gentle_note"] for row in constraints],
        "understood_signals": signals, "positive_text": masked.strip(),
    }


def stated_grade(text):
    match = re.search(SUPPLEMENT_RULES["grade"], key(text))
    if not match:
        return None
    if token := match[1] or match[2]:
        return "一二三四五12345".index(token) % 5 + 1
    return 4 if match[0] in ("研前", "毕业班") else 1


def stated_major(text, data, *, enrollment=False, college=""):
    """Keep a transfer target, desired field or certificate out of the enrolment slot."""
    rules = SUPPLEMENT_RULES
    aliases = data.intent_taxonomy.get("major_aliases", {})
    majors = [m for m in data.majors_catalog.majors if not college or m.college == college]
    for part in re.split(r"[,。;、!?\n]", key(text)):
        if not part or (not enrollment and not re.search(rules["identity"], part) and "_2025" not in part):
            continue
        part = re.split(rules["target"], part, maxsplit=1)[0]
        part = re.sub(r"计算机二级|英语[四六]级|英语四六级|没规划|怎么规划|做规划|学业规划|苏州大学", "", part)
        fragment = re.sub(rules["identity"], "", part).strip(" :的")
        candidates = []
        for major in majors:
            for priority, terms in enumerate(([major.major_name], [major.major_id], aliases.get(major.major_id, []))):
                for term in terms:
                    name = key(term)
                    if term_in(name, part):
                        candidates.append((name != fragment, priority, -len(name), major))
        if candidates:
            return min(candidates, key=lambda row: row[:3])[-1]
        if len(fragment) >= 2:
            matches = [m for m in majors if key(m.major_name).startswith(fragment)]
            if len(matches) == 1:
                return matches[0]
    return None


def _number(value):
    if value == "半":
        return 0.5
    if value[0].isdigit():
        return float(value)
    digits = "零一二三四五六七八九"
    value = value.replace("两", "二")
    if "十" in value:
        tens, _, units = value.partition("十")
        return (digits.find(tens) if tens else 1) * 10 + digits.find(units)
    return digits.find(value[0])


def triggered(mapping, text):
    return [label for label, terms in mapping.items()
            if any(term_in(key(term), text) for term in [label, *terms])]


def weekly_budget(text, taxonomy):
    mapping = taxonomy.get("pace_hour_triggers", {}).get("weekly_hours", {})
    labels = list(mapping) or ["3 小时以内", "3–6 小时", "7–12 小时", "12 小时以上"]
    text = key(text)
    if "每天半小时" in text:
        return labels[0]
    if re.search(r"周末(?:抽|花|有)?一(?:整)?天", text):
        return labels[2]
    matches = list(re.finditer(SUPPLEMENT_RULES["hour"], text))
    if matches:
        match = matches[-1]
        if not match[1] and re.search(r"志愿|学时|训练营|比赛", text[max(0, match.start()-8):match.start()]):
            return ""
        daily = match[1] in ("每天", "每日", "一天")
        hours = _number(match[3] or match[2]) * (7 if daily else 1)
        if hours == 12 and match[4] == "以上":
            return labels[3]
        return labels[0 if hours <= 3 else 1 if hours <= 6 else 2 if hours <= 12 else 3]
    return next(iter(triggered(mapping, text)), "")


def clause_features(answer, step=0, legacy=False):
    """A learning intention carries across a list until a new verb changes its meaning."""
    rules = SUPPLEMENT_RULES
    skills, results, interests = [], [], []
    for sentence in re.split(r"[,，。;；!\n！？?]", answer):
        mode = "interest" if step == 4 or (step == 3 and legacy) else "skill" if step == 3 else ""
        for clause in re.split(rules["split"], sentence):
            clause = clause.strip()
            if not clause:
                continue
            desire = re.search(rules["interest"], clause)
            if re.search(rules["negative"], clause):
                mode = "negative"
                continue
            if desire:
                mode = "interest"
                phrase = desire[1] or clause[desire.end():] or clause[:desire.start()]
                if not re.search(r"不知道|没想好|没有", clause):
                    interests.append((clause, phrase.strip()))
                continue
            for item in re.split(rules["separator"], clause):
                item = item.strip()
                if not item:
                    continue
                skill = re.match(rules["skill"], item)
                if skill:
                    mode = "skill"
                if (re.search(rules["achievement"], item, re.I) and not re.search(rules["future"], item)
                        and (re.search(rules["past"], item) or step == 3 and mode == "skill")):
                    results.append(item[:100])
                elif mode == "skill":
                    token = item[skill.end():].strip() if skill else item
                    if token and not re.search(rules["skip_skill"], token, re.I):
                        skills.append(token[:100])
                elif mode == "interest" and not re.search(rules["skip_skill"], item, re.I):
                    interests.append((item, item))
    return skills, results, interests


def supplement_features(answer, data, goals, concerns, *, step=0, legacy=False, signals=None):
    rules = SUPPLEMENT_RULES
    taxonomy = data.intent_taxonomy
    signals = signals or understand_query(answer, data)
    text = key(answer)
    positive = signals["positive_text"]
    affirmations = " ".join(part for part in re.split(r"[,。;、!?\n]", positive)
                            if not re.search(rules["negative"], part))
    skills, results, phrases = clause_features(answer, step, legacy)
    subjects = []
    for clause, phrase in phrases:
        query = key(clause)
        semantic = {d for term, entry in taxonomy.get("colloquial_synonyms", {}).items()
                    if entry["intent"] in ("direction", "learning", "outlet") and term_in(key(term), query)
                    for d in entry.get("direction_ids", [])}
        matches = [row.name for row in data.directions.directions if row.direction_id not in signals["downweight_direction_ids"]
                   and (row.direction_id in semantic or any(term_in(key(term), query)
                        for term in (row.name, row.direction_id, *DIRECTION_ALIASES.get(row.direction_id, ())))) ]
        subjects.extend(matches)
        phrase = re.sub(r"^(?:我|对|比较|很|特别|有点|一点|一些|的|做|学)+|(?:方面|方向|发展|很|有兴趣|感兴趣)+$", "", phrase).strip()
        if (phrase and (not matches or "策划" in phrase or "独立" in phrase)
                and not re.search(r"基础|小白|入门|^\[|^[很非特别常点一有无的更太]+$|不|没|还|喜欢|怕|奖学金|入党|入伍|创业|考研|实习|保研|竞赛|节奏|小时", phrase)):
            subjects.append(phrase[:100])
    selected = []
    for goal, terms in goals.items():
        phrases = [*terms, *taxonomy.get("goal_trigger_phrases", {}).get(goal, [])]
        extra = rules["extras"].get(goal)
        if (any(term_in(key(term), affirmations) for term in phrases)
                or extra and re.search(extra, text if goal == "direct_employment" else affirmations)):
            selected.append(goal)
    if step == 2:
        if (re.search(rules["job"], affirmations) or "outlet" in signals["intents"]
                or any(term_in(key(row.title), affirmations) for row in data.outlets)
                or any(term_in(key(row.short_name), affirmations) for row in data.yrd_companies)
                or (subjects or signals["subject_ids"]) and not selected):
            selected.append("direct_employment")
        if signals["competition_ids"] or "competition" in signals["intents"]:
            selected.append("research_lab")
        if not selected and text:
            selected.append("undecided")
    if "no_postgrad_exam" in signals["excluded_tags"]:
        selected = [goal for goal in selected if goal != "postgrad_exam"]
    if "no_study_abroad" in signals["excluded_tags"]:
        selected = [goal for goal in selected if goal != "study_abroad"]
    level = next((value for pattern, value in rules["levels"] if re.search(pattern, answer)), "")
    pace = taxonomy.get("pace_hour_triggers", {})
    styles = [row["pref_id"] for row in taxonomy.get("work_style_preferences", [])
              if any(term_in(key(term), affirmations) for term in [row["label"], *taxonomy.get(
                  "work_style_triggers", {}).get(row["pref_id"], row.get("trigger_phrases", []))])]
    policies = triggered(pace.get("special_concerns", {}), text)
    policies.extend(concerns[index] for tab, index in rules["concerns"].items() if tab in signals["policy_tabs"])
    return {
        "primary_goals": selected, "known_skills": skills, "prior_achievements": results,
        "interest_areas": subjects, "work_styles": styles, "excluded_preferences": signals["excluded_tags"],
        "academic_pace": next(iter(triggered(pace.get("academic_pace", {}), text)), ""),
        "weekly_hours": weekly_budget(text, taxonomy), "special_concerns": policies, "skill_level": level,
    }
