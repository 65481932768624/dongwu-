import re
from unicodedata import normalize

from ..data_loader import DataSnapshot, UNKNOWN, strings
from ..schemas import (
    EmailDraftRequest, EmailDraftResponse, LabItem, PathwayRecommendRequest, PathwayRecommendResponse,
    PoliciesBundle, RecommendedCompetition, RecommendedLab, SkillGapItem,
)

GRADE_LABELS = ("大一", "大二", "大三", "大四")
GOAL_LABELS = {
    "direct_employment": "就业", "postgrad_exam": "考研", "postgrad_recommend": "保研",
    "civil_service": "考公与选调", "research_lab": "科研进组", "major_transfer": "转专业",
    "scholarship": "奖学金与综测", "entrepreneurship": "创新创业",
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
}


def key(text: str) -> str:
    return normalize("NFKC", text).strip().casefold()


def contains(query: str, *values: str) -> bool:
    return not query or any(key(query) in key(value) for value in values)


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
            and contains(skill, *lab.required_skills.core_tech, *lab.required_skills.nice_to_have)
            and contains(q, lab.lab_name, lab.advisor_name, lab.college, lab.advisor_title,
                         *lab.research_directions, *lab.achievements)]


def filter_outlets(data: DataSnapshot, major_id: str = "", category: str = "", q: str = ""):
    major = data.majors.get(major_id)
    matches = [outlet for outlet in data.outlets
               if major_match(outlet.related_majors, major_id, major.major_name if major else major_id)
               and contains(category, outlet.category)
               and contains(q, outlet.title, outlet.role_summary, outlet.category, *outlet.must_have_skills,
                            *outlet.bonus_skills, *outlet.recommended_projects)]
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
