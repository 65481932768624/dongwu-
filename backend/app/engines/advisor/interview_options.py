"""Per-major dynamic interview options, discipline priorities, and skill/lab helpers."""
import json
import re

from ..intent_nlu import clause_features, discipline_skill_bucket
from ..text_matching import is_general_course, key, major_fit, outlet_required_skills, skill_tokens
from .policy_index import POLICY_LABELS, POLICY_TERMS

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
SPECIAL_CONCERNS = (
    "贫困助学金与资助", "奖学金", "入团入党", "转专业", "大创", "通识与美育学分",
    POLICY_LABELS["military_service"],
)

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


def options(values):
    return [{"value": value, "label": value} for value in values]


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
    gaps = list(dict.fromkeys(
        skill for lab in labs for skill in lab.missing_skills
        if skill not in matched and not owned & skill_tokens(skill)
    ))
    return {
        "known_skills": list(known), "prior_achievements": list(achievements),
        "top_matched_skills": matched[:6], "priority_gap_skills": gaps[:6],
        "starting_stage_advice": INTERVIEW_STAGE_ADVICE[grade - 1],
    }


def major_ranked_directions(data, major):
    if not major:
        return data.directions.directions
    plan = data.majors.get(major.major_id)
    course_skills = [
        skill for course in (plan.courses if plan else ())
        if course.is_core and not is_general_course(course.module) for skill in course.skills_gained
    ]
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
    raw.extend(skill_pool.get("groups", {}).get(bucket, [])[:10])
    for d in directions[:4]:
        raw.extend(d.languages_and_tools[:4])
        raw.extend(d.recommended_skills[:4])
    raw.extend(s for s in chosen.major_core_skills if not re.search(r"(?:医师|律师|机关|管理岗|代理)$", s))
    matched_outlets = sorted(
        (o for o in data.outlets if major_fit(o.related_majors, chosen.major_id, chosen.major_name) >= 2),
        key=lambda o: -major_fit(o.related_majors, chosen.major_id, chosen.major_name),
    )
    for o in matched_outlets[:5]:
        raw.extend(outlet_required_skills(o)[:4])
    if plan:
        for course in plan.courses:
            if course.is_core and not is_general_course(course.module):
                raw.extend(course.skills_gained)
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
