import re
from unicodedata import normalize

from ..data_loader import DataSnapshot, UNKNOWN, strings
from ..schemas import (
    DirectionDetailResponse, DirectionItem, DirectionsCatalogResponse, EmailDraftRequest, EmailDraftResponse,
    LabItem, PathwayRecommendRequest, PathwayRecommendResponse,
    PoliciesBundle, RecommendedCompetition, RecommendedLab, SkillGapItem,
)

GRADE_LABELS = ("大一", "大二", "大三", "大四", "大五")
GOAL_LABELS = {
    "direct_employment": "就业", "postgrad_exam": "考研", "postgrad_recommend": "保研",
    "civil_service": "考公与选调", "research_lab": "科研进组", "major_transfer": "转专业",
    "scholarship": "奖学金与综测", "entrepreneurship": "创新创业", "study_abroad": "海外留学",
}
POLICY_SECTIONS = {
    "postgrad_recommendation": "保研", "postgrad_entrance_exam": "考研",
    "civil_service_and_xuandiao": "考公与选调", "student_work_and_volunteer_strategy": "学生工作与志愿服务",
    "dachuang_program": "大学生创新创业训练计划", "innovation_credits": "双创学分",
    "incubation_and_spaces": "创业孵化", "micro_major": "双创微专业",
}
GOAL_POLICY_TERMS = {
    "postgrad_recommend": ("保研", "推免"), "postgrad_exam": ("考研",),
    "civil_service": ("考公", "选调"), "scholarship": ("奖学金", "奖评", "志愿"),
    "entrepreneurship": ("创新创业", "双创", "大创", "孵化"), "major_transfer": ("转专业",),
    "study_abroad": ("留学", "交换", "境外升学", "CSC"),
}

DIRECTION_ALIASES = {
    "cpp_systems_perf": ("c++", "cpp", "c语言", "linux系统", "高性能"),
    "python_eng_fullstack": ("python", "fastapi", "自动化脚本", "爬虫"),
    "java_enterprise_backend": ("java", "spring", "jvm", "企业级后端"),
    "go_cloud_native": ("go", "golang", "云原生", "kubernetes", "grpc", "后端"),
    "rust_systems_infra": ("rust", "wasm", "webassembly", "内存安全"),
    "frontend_ts_fullstack": ("前端", "typescript", "ts", "react", "vue", "node.js", "全栈"),
    "mobile_app_dev": ("移动端", "app开发", "android", "ios", "flutter", "swift", "kotlin", "跨端", "鸿蒙"),
    "cybersecurity_pentest": ("网安", "网络安全", "信息安全", "渗透", "ctf", "密码学"),
    "software_qa_sdet": ("软件测试", "测开", "qa", "sdet", "自动化测试", "playwright"),
    "deep_learning_multimodal": ("ai", "人工智能", "深度学习", "机器学习", "多模态", "计算机视觉", "pytorch", "cv"),
    "llm_ai_agent_dev": ("大模型", "llm", "ai agent", "智能体", "rag", "自然语言处理", "nlp"),
    "data_science_ba": ("数据科学", "数据分析", "数据挖掘", "数据可视化", "商业分析", "sql", "大数据"),
    "unity_game_dev": ("unity", "游戏", "游戏开发", "c#", "游戏策划"),
    "unreal_engine_3d": ("unreal", "ue5", "ue4", "虚幻引擎", "3a游戏", "实时三维", "数字孪生"),
    "computer_graphics_rendering": ("图形学", "opengl", "shader", "vulkan", "渲染", "glsl", "光线追踪"),
    "mcu_embedded_hardware": ("单片机", "stm32", "esp32", "嵌入式", "freertos", "pcb", "物联网", "硬件"),
    "fpga_ic_design": ("fpga", "verilog", "数字ic", "集成电路", "芯片", "risc-v", "微电子"),
    "robotics_embodied_ai": ("ros", "ros2", "机器人", "具身智能", "slam", "无人机"),
    "math_modeling_or": ("数学建模", "运筹", "美赛", "mcm", "matlab", "优化模型"),
    "physics_math_research": ("理论物理", "物理", "数学科研", "量子", "凝聚态", "光电"),
    "materials_chem_energy": ("纳米", "材料", "材化", "化学", "新能源", "储能", "电池", "催化"),
    "biomed_lifesci_research": ("生医", "生物医药", "生物医学", "生物", "药学", "医药", "生命科学", "生信"),
    "quant_finance_fe": ("量化", "金融工程", "量化投研", "量化金融", "回测"),
    "ib_equity_research": ("投行", "行研", "投资银行", "商业金融", "财务分析", "估值", "金融"),
    "law_practice_compliance": ("法学", "法条", "律所", "律师", "合规", "知识产权", "模拟法庭", "法律实务"),
    "civil_service_jiangsu_xuandiao": ("考公", "选调", "公务员", "行测", "申论", "公文写作"),
    "new_media_brand_storytelling": ("新媒体", "传媒", "数字叙事", "短视频", "视频剪辑", "运营", "广告", "新闻"),
    "pm_ui_ux_design": ("产品", "产品经理", "用户研究", "ux", "ui", "figma", "交互设计"),
    "overseas_grad_study": ("留学", "出国深造", "海外读研", "雅思", "托福", "套磁"),
    "innovation_entrepreneurship_dachuang": ("大创", "双创", "创新创业", "创业", "项目孵化", "路演"),
}

# Very broad catalog terms are supporting signals, such as “软件” in a competition title.
BROAD_TERMS = {"人工智能", "软件", "网络", "数据", "视觉", "电子", "控制", "设计", "工程", "创新", "应用", "交叉",
               "科研", "前沿", "挑战杯", "国创赛", "互联网+", "统计", "技术", "python", "c++", "linux", "git"}

LAB_SKILL_ALIASES = {"c/c++": ("c++", "c语言", "c/c++"), "unity": ("unity", "虚拟现实", "实时交互"),
                     "图形学": ("图形学", "opengl", "渲染"), "法条": ("法条", "法律", "法学"),
                     "生物医药": ("生物医药", "生物", "药学", "医学")}


def key(text: str) -> str:
    return normalize("NFKC", text).strip().casefold()


def contains(query: str, *values: str) -> bool:
    return not query or any(key(query) in key(value) for value in values)


def term_in(term: str, text: str) -> bool:
    if re.fullmatch(r"[a-z0-9+#. -]+", term):
        return bool(re.search(r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])", text))
    return term in text


def list_directions(data: DataSnapshot, domain_group: str = "", q: str = "") -> DirectionsCatalogResponse:
    directions = [row for row in data.directions.directions if (not domain_group or key(domain_group) == key(row.domain_group))
                  and contains(q, row.name, row.direction_id, row.domain_group, row.tagline, row.summary,
                               *row.languages_and_tools, *row.recommended_skills, *DIRECTION_ALIASES.get(row.direction_id, ()),
                               *[entry for entries in row.what_to_learn.model_dump().values() for entry in entries])]
    return data.directions.model_copy(update={"directions": directions, "total": len(directions)})


def match_direction_resources(direction: DirectionItem, data: DataSnapshot) -> DirectionDetailResponse:
    primary = {key(term) for term in DIRECTION_ALIASES.get(direction.direction_id, ()) if len(term) > 1}
    skills = {key(term) for term in direction.recommended_skills if len(term) > 1}
    lab_terms = primary | {key(term) for term in direction.related_lab_keywords}
    comp_terms = primary | {key(term) for term in direction.related_comp_keywords}
    if direction.direction_id == "mobile_app_dev":
        lab_terms.update(("人机交互", "嵌入式", "移动机器人", "移动通信", "移动互联网", "物联网"))

    def rank(entries, fields, terms):
        scored = []
        for item in entries:
            emphasis, background = (key(part) for part in fields(item))
            score = 0
            for term in terms | skills:
                weight = 1 if term in BROAD_TERMS else 3 if term in terms else 2
                score += weight * (3 if term_in(term, emphasis) else 1 if term_in(term, background) else 0)
            if score:
                scored.append((score, item))
        return [item for _, item in sorted(scored, key=lambda entry: -entry[0])[:8]]

    return DirectionDetailResponse(
        direction=direction,
        matched_labs=rank(data.labs, lambda lab: (
            " ".join([lab.lab_name, *lab.research_directions, *lab.required_skills.core_tech]),
            " ".join([lab.college, *lab.required_skills.nice_to_have, *lab.achievements]),
        ), lab_terms),
        matched_competitions=rank(data.competitions, lambda item: (
            " ".join([item.name, *item.required_skills]), item.suda_prep_tips,
        ), comp_terms),
        matched_outlets=rank(data.outlets, lambda item: (
            " ".join([item.title, item.role_summary, *item.must_have_skills]),
            " ".join(item.bonus_skills + item.jd_core_requirements),
        ), lab_terms | comp_terms),
    )


def major_match(related: list[str], major_id: str, major_name: str) -> bool:
    return not major_id or bool({key(major_id), key(major_name), "全学科", "全专业", "不限"}
                                & {key(value) for value in related if value.strip()})


def skill_matches(skill: str, current: list[str]) -> bool:
    aliases = {key(skill), *[key(part) for part in re.split(r"[/／、]", skill) if part.strip()]}
    return any(key(value) in aliases for value in current if value.strip())


def filter_labs(data: DataSnapshot, college: str = "", major_id: str = "", skill: str = "", q: str = "") -> list[LabItem]:
    major = data.majors.get(major_id)
    return [lab for lab in data.labs if contains(college, lab.college)
            and (major_match(lab.related_majors, major_id, major.major_name if major else major_id)
                 or (major and not lab.related_majors and contains(lab.college, major.college)))
            and any(contains(value, *lab.required_skills.core_tech, *lab.required_skills.nice_to_have, *lab.research_directions)
                    for value in LAB_SKILL_ALIASES.get(key(skill), (skill,)))
            and contains(q, lab.lab_name, lab.advisor_name, lab.college, lab.advisor_title,
                         *lab.research_directions, *lab.achievements)]


def outlet_skills(outlet):
    return [*outlet.must_have_skills, *outlet.bonus_skills,
            *(skill for skills in outlet.hard_skills_matrix.values() for skill in skills)]


def filter_outlets(data: DataSnapshot, major_id: str = "", category: str = "", q: str = "",
                   industry_sector: str = "", skill: str = ""):
    major = data.majors.get(major_id) or next((row for row in data.majors.values()
                                              if key(major_id) in (key(row.major_id), key(row.major_name))), None)
    matches = [outlet for outlet in data.outlets
               if major_match(outlet.related_majors, major.major_id if major else major_id, major.major_name if major else major_id)
               and contains(category, outlet.category)
               and contains(industry_sector, outlet.industry_sector)
               and contains(skill, *outlet_skills(outlet))
               and contains(q, outlet.title, outlet.outlet_id, outlet.role_summary, outlet.category, outlet.industry_sector,
                            *outlet_skills(outlet), *outlet.related_majors, *outlet.jd_core_requirements,
                            *outlet.recommended_projects, *outlet.typical_employers)]
    return sorted(matches, key=lambda outlet: not contains(q, outlet.title))


def filter_competitions(data: DataSnapshot, tier: str = "", major_id: str = "", q: str = ""):
    major = data.majors.get(major_id)
    return [competition for competition in data.competitions
            if (not tier or key(tier) == key(competition.tier))
            and major_match(competition.related_majors, major_id, major.major_name if major else major_id)
            and contains(q, competition.name, competition.organizer, *competition.required_skills,
                         competition.tier_label, competition.suda_prep_tips)]


def generate_lab_email_draft(request: EmailDraftRequest, lab: LabItem) -> EmailDraftResponse:
    directions = "、".join(lab.research_directions[:3])
    greeting = f"{lab.advisor_name}老师，您好！" if lab.advisor_name != UNKNOWN else "课题组老师，您好！"
    interest = f"我对课题组在{directions}方向的研究很感兴趣，想了解本科生可以从哪些基础任务开始。" if directions else (
        "我想了解课题组目前的研究方向，以及本科生可以参与的基础训练。"
    )
    preparation = []
    if request.completed_courses:
        preparation.append("已修课程包括" + "、".join(request.completed_courses[:6]))
    if request.student_skills:
        preparation.append("目前接触过" + "、".join(request.student_skills[:6]))
    background = "；".join(preparation) + "。" if preparation else "我愿意先按建议补齐相关基础。"
    checklist = ["核对课程、技能与项目描述，保留可以说明或展示的内容。",
                 "署上真实姓名和方便接收回复的校内联系邮箱，按需附一页简历。"]
    if request.student_note:
        checklist.append("从自己的备注中挑选一项与研究方向相关的经历，补充可核验的细节。")
    if lab.public_email == UNKNOWN:
        checklist.append("请通过学院官网的师资或课题组页面查询公开联系渠道。")
    return EmailDraftResponse(
        lab_id=lab.lab_id, advisor_name=lab.advisor_name, public_email=lab.public_email,
        subject=f"{GRADE_LABELS[request.student_grade - 1]}{request.student_major}本科生科研学习自荐",
        body=f"{greeting}\n\n我是{request.student_major}专业{GRADE_LABELS[request.student_grade - 1]}学生。"
             f"{interest}\n\n{background}如果课题组有适合本科生的训练机会，我愿意从文献阅读、"
             "基础复现或老师建议的入门任务做起。若您方便，想请教近期可以优先准备哪些内容。\n\n"
             "感谢您抽空阅读，祝工作顺利！\n\n学生：[姓名]", checklist=checklist,
    )


def policy_entries(policies: PoliciesBundle):
    for group in (policies.advancement, policies.entrepreneurship):
        for section, value in group.items():
            for record in ([value] if isinstance(value, dict) else value if isinstance(value, list) else []):
                if isinstance(record, dict):
                    title = str(record.get("title") or record.get("policy_name") or record.get("name")
                                or POLICY_SECTIONS.get(section, section))
                    yield title, record
    for row in policies.scholarships:
        yield str(row.get("title") or row.get("name") or "奖学金"), row


def policy_excerpt(record: dict, major_name: str = "") -> str:
    subjects = record.get("subjects_by_major")
    if isinstance(subjects, dict) and major_name:
        for title, value in subjects.items():
            if major_name in title:
                return "；".join(strings(value)[:2])[:180]
    for field in ("summary", "requirements", "basic_eligibility", "eligibility", "timeline", "academic_threshold",
                  "typical_schedule", "prep_timeline", "workflow", "application_cycles", "tracks", "tips",
                  "moral_score_and_volunteer_rules", "target_audience", "platforms"):
        entries = strings(record.get(field))
        if entries:
            return "；".join(entries[:2])[:180]
    return "请查阅当年发布的正式通知并核对适用条件。"


def recommend_pathways(request: PathwayRecommendRequest, data: DataSnapshot) -> PathwayRecommendResponse:
    major = data.majors[request.major_id]
    skills = request.current_skills
    labs = []
    for lab in data.labs:
        related = major_match(lab.related_majors, major.major_id, major.major_name)
        same_college = contains(lab.college, major.college)
        core = lab.required_skills.core_tech
        required = list(dict.fromkeys(core + lab.required_skills.nice_to_have))
        matched = [skill for skill in required if skill_matches(skill, skills)]
        priority = core or required
        hits = sum(skill_matches(skill, skills) for skill in priority)
        if related or same_college or matched:
            score = (55 if related else 35 if same_college else 20) + round(45 * hits / max(len(priority), 1))
            reason = "专业方向相关" if related else "院系方向相关" if same_college else "可跨专业尝试"
            labs.append(RecommendedLab(lab=lab, match_score=score, matched_skills=matched,
                                       missing_skills=[skill for skill in required if skill not in matched],
                                       match_reason=f"{reason}，已覆盖 {hits}/{len(priority)} 项重点技能。"))
    labs.sort(key=lambda item: -item.match_score)

    competitions = []
    grade = GRADE_LABELS[request.grade - 1]
    for comp in filter_competitions(data, major_id=request.major_id):
        required = comp.required_skills
        hits = sum(skill_matches(skill, skills) for skill in required)
        grade_fit = not comp.suitable_grades
        for entry in comp.suitable_grades:
            endpoints = [index for index, label in enumerate(GRADE_LABELS, 1) if label in entry]
            grade_fit |= grade in entry or (len(endpoints) >= 2 and min(endpoints) <= request.grade <= max(endpoints))
        tier_fit = 12 - 3 * int(comp.tier[-1]) if request.grade >= 3 else 3 + 3 * int(comp.tier[-1])
        score = 42 + (13 if grade_fit else 0) + tier_fit + round(30 * hits / max(len(required), 1))
        reason = f"{comp.tier}，覆盖 {hits}/{len(required)} 项技能。"
        reason += "年级匹配。" if grade_fit else "请核对年级限制后报名。"
        competitions.append(RecommendedCompetition(competition=comp, match_score=score, match_reason=reason))
    competitions.sort(key=lambda item: -item.match_score)

    outlets = filter_outlets(data, major_id=request.major_id)
    outlets.sort(key=lambda outlet: (
        -sum(contains(term, outlet.title, outlet.category, outlet.role_summary) for term in request.preferred_directions),
        -sum(skill_matches(skill, skills) for skill in outlet.must_have_skills) / max(len(outlet.must_have_skills), 1),
    ))
    core_skills = [skill for outlet in outlets[:3] for skill in outlet.must_have_skills]
    bonus_skills = [skill for outlet in outlets[:3] for skill in outlet.bonus_skills]
    if "research_lab" in request.goals:
        core_skills.extend(skill for item in labs[:2] for skill in item.lab.required_skills.core_tech)
        bonus_skills.extend(skill for item in labs[:2] for skill in item.lab.required_skills.nice_to_have)
    gaps = []
    seen = set()
    for group, priority in ((core_skills, "核心必备"), (bonus_skills, "进阶加分")):
        for skill in group:
            if key(skill) in seen:
                continue
            seen.add(key(skill))
            has_skill = skill_matches(skill, skills)
            gaps.append(SkillGapItem(skill=skill, priority=priority, status="已具备" if has_skill else "待补齐",
                                     suggested_action=f"用一份小项目记录{skill}的实际应用。" if has_skill
                                     else f"为{skill}安排一次入门练习，并记录可复现的结果。"))
    highlights = []
    for goal in request.goals:
        terms = GOAL_POLICY_TERMS.get(goal, ())
        relevant = [(title, row) for title, row in policy_entries(data.policies)
                    if any(term in title or term in str(row.get("category", "")) for term in terms)]
        for title, row in relevant[:2]:
            highlights.append(f"{title}（{row.get('confidence_status', '待核实')}）：{policy_excerpt(row, major.major_name)}")
    if "major_transfer" in request.goals and major.transfer_rules:
        highlights.append(f"转专业绩点条件（{major.confidence_status}）：{major.transfer_rules.gpa_requirement}")
    if request.gpa_rank_pct is not None and "postgrad_recommend" in request.goals:
        highlights.append(f"当前填报的绩点排名为前 {request.gpa_rank_pct:g}%，请与学院当年推免细则核对。")
    return PathwayRecommendResponse(
        major_id=request.major_id, grade=request.grade, goals=request.goals, matched_outlets=outlets,
        recommended_labs=labs, recommended_competitions=competitions, skill_gaps=gaps,
        policy_highlights=list(dict.fromkeys(highlights)),
        disclaimer="数据整理自公开资料。保研、转专业、奖学金及竞赛认定以学校与学院当年正式通知为准。",
    )
