"""Deterministic query expansion using the local campus taxonomy."""

import re
from collections import Counter
from collections.abc import Sequence
from functools import lru_cache

from ..data_loader import DataSnapshot
from ..schemas import CatalogMajorItem
from .recommender import COMPETITION_ALIASES, ascii_term, key, term_in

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
    "military_service": r"当兵|入伍|参军|应征|征兵|兵役|退役|退伍|士兵专项|家庭优待金|退役金|女兵|直招军官|直招军士|人武部|武装部",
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
    "graduate_programs": r"研究生招生目录|研究生招生专业|研究生专业全库|研招(?:目录|专业)|硕士(?:招生目录|专业目录)",
    "yrd_companies": r"(?:江浙沪|长三角).{0,8}实习|实习(?:企业|公司|单位)(?:库)?",
    "ai_risk": r"ai\s*(?:冲击|风险|替代|取代)|高冲击预警|中度重构|低冲击高壁垒",
    "career_playbooks": r"冷门专业.{0,10}(?:求职|就业|找工作|出路)|冷门(?:求职|就业)|分学科.{0,8}(?:求职|攻略)|求职攻略",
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
    for entry in taxonomy.get("negative_constraints", []):
        phrases = [key(term) for term in [entry["label"], *entry["trigger_phrases"]]]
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
        "keywords": collect(entries, "keywords"), "direction_ids": collect(entries, "direction_ids"),
        "policy_tabs": tabs, "catalog_modules": catalog_modules, "competition_ids": competition_ids, "competition_tracks": tracks,
        "career_filters": career_filters, "excluded_career_filters": excluded_career_filters, "interview_prep": interview_prep,
        "excluded_tags": [row["constraint_id"] for row in constraints],
        "downweight_direction_ids": excluded_ids, "downweight_keywords": collect(constraints, "downweight_keywords"),
        "recommended_direction_ids": alternatives, "gentle_notes": [row["gentle_note"] for row in constraints],
        "understood_signals": signals, "positive_text": masked.strip(),
    }
