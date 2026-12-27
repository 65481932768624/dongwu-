"""Catalog queries, resource ranking, email drafting, and pathway recommendations."""
import re

from ..data.provenance import UNKNOWN, normalized_college, strings
from ..data.repository import DataSnapshot
from ..schemas import (
    CompetitionItem,
    DirectionDetailResponse,
    DirectionItem,
    DirectionsCatalogResponse,
    EmailDraftRequest,
    EmailDraftResponse,
    LabItem,
    OutletItem,
    OutletResourcesResponse,
    PathwayRecommendRequest,
    PathwayRecommendResponse,
    PoliciesBundle,
    RecommendedCompetition,
    RecommendedLab,
    SkillGapItem,
)
from .text_matching import (
    BROAD_TERMS,
    COMPETITION_ALIASES,
    DIRECTION_ALIASES,
    GOAL_POLICY_TERMS,
    GRADE_LABELS,
    LAB_SKILL_ALIASES,
    POLICY_SECTIONS,
    all_lab_skills,
    contains,
    exclusion_penalty,
    fresh_grad_search_fields,
    is_general_course,
    key,
    lab_search_fields,
    major_fit,
    major_match,
    outlet_required_skills,
    outlet_skills,
    skill_matches,
    skill_tokens,
    term_in,
)

OUTLET_RESOURCE_SUBJECTS = {
    "公共管理与体制内": re.compile(r"公务员|选调|公共管理|公共政策|社会治理|基层治理|城市治理|地方政府|数字政府|政府改革|政务"),
    "外语与国际业务": re.compile(r"翻译|口译|笔译|本地化|外语|英语|跨文化|跨境|国际传播|catti|trados"),
    "语言服务与本地化": re.compile(r"翻译|口译|笔译|本地化|外语|英语|跨文化|跨境|国际传播|catti|trados"),
    "视觉与体验设计": re.compile(
        r"视觉(?:传达|设计|创意)|品牌|字体|包装|动效|动画|艺术设计|交互设计|ui/ux|"
        r"工业设计|数字媒体艺术|美术|广告艺术|产品设计|设计学|服装设计|剪辑"
    ),
    "AI与算法": re.compile(
        r"人工智能|机器学习|深度学习|推荐算法|数据科学|大数据|多模态|自然语言|数据智能|"
        r"算法|计算机视觉|(?<![a-z0-9])(?:ai(?!\s*办公)|pytorch|tensorflow|kaggle)(?![a-z0-9])"
    ),
}
BIOMEDICAL_SUBJECT = re.compile(r"生物信息|生物医学|医学|医药|生命科学|肿瘤|测序|bioinformatics")


def direction_matches(message, directions, *, semantic_ids=(), alternative_ids=(), excluded_ids=(), excluded_keywords=()):
    ranked = []
    for row in directions:
        name = key(row.name)
        aliases = DIRECTION_ALIASES.get(row.direction_id, ())
        exact = term_in(name, message) or term_in(row.direction_id, message)
        selected = f"「{name}」" in message or f"“{name}”" in message
        score = 100 if selected else 35 if exact else 0
        score += sum(5 + min(len(term), 9) for term in aliases if term_in(term, message))
        terms = set(map(key, [
            *row.recommended_skills, *row.languages_and_tools, *row.suitable_majors,
            *row.related_comp_keywords, *row.related_lab_keywords, *row.related_outlet_keywords,
        ]))
        score += min(12, sum(3 for term in terms - BROAD_TERMS - set(aliases) if term_in(term, message)))
        score += 7 * (row.direction_id in semantic_ids) + 12 * (row.direction_id in alternative_ids)
        if not selected:
            score -= 36 * (row.direction_id in excluded_ids)
            score -= exclusion_penalty(excluded_keywords, row.name, *terms)
        if score >= 3:
            ranked.append((score, row))
    ranked.sort(key=lambda entry: -entry[0])
    return [row for score, row in ranked if score >= max(3, ranked[0][0] * 0.28)][:3]


def list_directions(data: DataSnapshot, domain_group: str = "", q: str = "") -> DirectionsCatalogResponse:
    directions = [
        row for row in data.directions.directions
        if (not domain_group or key(domain_group) == key(row.domain_group))
        and contains(
            q, row.name, row.direction_id, row.domain_group, row.tagline, row.summary,
            *row.languages_and_tools, *row.recommended_skills, *DIRECTION_ALIASES.get(row.direction_id, ()),
            *[entry for entries in row.what_to_learn.model_dump().values() for entry in entries],
        )
    ]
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
            parts = tuple(key(part) for part in fields(item))
            score = 0
            for term in terms | skills:
                weight = 1 if term in BROAD_TERMS else 3 if term in terms else 2
                if len(parts) == 3:
                    headline, detail_text, background = parts
                    score += weight * (5 if term_in(term, headline) else 2 if term_in(term, detail_text) else 1 if term_in(term, background) else 0)
                else:
                    emphasis, background = parts
                    score += weight * (3 if term_in(term, emphasis) else 1 if term_in(term, background) else 0)
            if score:
                scored.append((score, item))
        return [item for _, item in sorted(scored, key=lambda entry: -entry[0])[:8]]

    return DirectionDetailResponse(
        direction=direction,
        matched_labs=rank(data.labs, lambda lab: (
            " ".join([lab.lab_name, *lab.research_directions]),
            " ".join(all_lab_skills(lab)),
            " ".join([lab.college, *lab.achievements]),
        ), lab_terms),
        matched_competitions=rank(data.competitions, lambda item: (
            " ".join([item.name, *item.required_skills]), item.suda_prep_tips,
        ), comp_terms),
        matched_outlets=rank(data.outlets, lambda item: (
            " ".join([item.title, item.role_summary, *item.must_have_skills]),
            " ".join(item.bonus_skills + item.jd_core_requirements),
        ), lab_terms | comp_terms),
    )


def recommend_labs(data: DataSnapshot, *, major_id=None, mode="all", known_skills=(), completed_skills=(),
                   interests=(), college=None, campus: str = "", q=None, excluded_keywords=(),
                   preferred_lab_ids=()) -> list[LabItem]:
    major = data.majors.get(major_id)
    current = [*known_skills, *completed_skills]
    inferred = bool(major and (mode == "undecided_major_infer" or mode == "all" and not current))
    if inferred:
        current.extend(major.major_core_skills)
        current.extend(
            skill for course in major.courses
            if course.is_core and not is_general_course(course.module)
            for skill in course.skills_gained
        )
    owned = frozenset().union(*(skill_tokens(value) for value in current))
    interest_tokens = frozenset().union(*(skill_tokens(value) for value in interests))
    specific_interests = (interest_tokens - BROAD_TERMS) or interest_tokens
    preferred_rank = {lab_id: rank for rank, lab_id in enumerate(preferred_lab_ids)}
    targeted_topic = not inferred and bool(specific_interests or preferred_rank)
    results = []
    for lab in data.labs:
        if (not contains(college or "", lab.college) or not contains(q or "", *lab_search_fields(lab))
                or not contains(campus, lab.campus, *lab.secondary_campuses)):
            continue
        same_college = bool(major and normalized_college(lab.college) == normalized_college(major.college))
        major_aligned = bool(major_id and major_match(lab.related_majors, major_id, major.major_name if major else major_id))
        if mode == "all" and major_id and not (major_aligned or same_college and not lab.related_majors):
            continue
        if mode == "all" and not (current or interests or major_id):
            results.append(lab)
            continue
        skills = all_lab_skills(lab)
        matched = [skill for skill in skills if owned & skill_tokens(skill)]
        gaps = [
            skill for skill in dict.fromkeys([*lab.required_skills.core_tech, *lab.required_skills.programming_and_tools])
            if skill not in matched
        ]
        topic_tokens = skill_tokens(" ".join([lab.lab_name, *lab.research_directions]))
        topic_hits = len(specific_interests & topic_tokens)
        dir_bonus = max(12, 28 - 2 * preferred_rank[lab.lab_id]) if lab.lab_id in preferred_rank else 0
        interest_hits = sum(bool(specific_interests & skill_tokens(skill)) for skill in skills if skill not in matched)
        if targeted_topic:
            matched_specific = sum(bool((owned & skill_tokens(skill)) - BROAD_TERMS) for skill in matched)
            matched_generic = len(matched) - matched_specific
            score = (
                min(44, topic_hits * 18) + dir_bonus
                + min(22, matched_specific * 7 + matched_generic * 3)
                + min(14, interest_hits * 5)
                + 8 * major_aligned + 4 * same_college
            )
        else:
            score = round(75 * (len(matched) + 0.45 * interest_hits) / max(1, len(skills)))
            score += (22 if inferred else 12) * major_aligned + 8 * same_college
        if major and not same_college and not lab.open_to_cross_majors:
            score -= 15
        score = max(0, min(100, score - exclusion_penalty(excluded_keywords, *lab_search_fields(lab))))
        evidence = "、".join(matched[:4])
        if inferred:
            reason = (
                f"{major.major_name}培养方案中的{evidence}对应该组技能。" if evidence
                else f"{major.major_name}培养方案与该组暂无明确的技能重合，可对照入门要求。"
            )
            if not same_college:
                reason += (
                    "属于跨学院匹配，可向团队确认进组要求。" if lab.open_to_cross_majors
                    else "属于跨学院匹配，团队标注暂不开放跨专业。"
                )
        elif topic_hits or dir_bonus:
            matched_dirs = [d for d in lab.research_directions if specific_interests & skill_tokens(d)][:2]
            dir_label = "、".join(matched_dirs or lab.research_directions[:2])
            reason = f"研究方向（{dir_label}）高度契合你的目标方向" + (f"，并与已有技能{evidence}重合。" if evidence else "，可按待补技能起步。")
        elif evidence:
            reason = f"已有或已修技能与课题组的{evidence}重合。"
        elif interest_hits:
            reason = "你感兴趣的主题与课题组要求有交集，可从待补技能入手。"
        else:
            reason = "可先对照课题组的核心技术和工具要求。"
        results.append(lab.model_copy(update={
            "match_score": score, "matched_skills": matched[:6], "missing_skills": gaps[:6],
            "match_reason": reason, "match_mode": mode,
        }))
    return sorted(results, key=lambda lab: -(lab.match_score or 0)) if mode != "all" else results


def filter_labs(data: DataSnapshot, college: str = "", major_id: str = "", skill: str = "", q: str = "", *,
                campus: str = "", mode="all", known_skills=(), completed_skills=(), interests=()) -> list[LabItem]:
    labs = recommend_labs(
        data, college=college, campus=campus, major_id=major_id, q=q, mode=mode,
        known_skills=known_skills, completed_skills=completed_skills, interests=interests,
    )
    if not skill:
        return labs
    return [
        lab for lab in labs
        if any(contains(value, *all_lab_skills(lab), *lab.research_directions)
               for value in LAB_SKILL_ALIASES.get(key(skill), (skill,)))
    ]


def filter_outlets(data: DataSnapshot, major_id: str = "", category: str = "", q: str = "",
                   industry_sector: str = "", skill: str = "", degree_preference: str = "",
                   cross_major_difficulty: str = "", suzhou_ecosystem_fit: str = "", *,
                   ai_risk: str = "", prioritize_major_id: str = "") -> list[OutletItem]:
    major = next((row for row in data.majors_catalog.majors
                  if key(major_id) in (key(row.major_id), key(row.major_name))), None) or data.majors.get(major_id)
    matches = [
        outlet for outlet in data.outlets
        if major_match(outlet.related_majors, major.major_id if major else major_id, major.major_name if major else major_id)
        and contains(category, outlet.category)
        and contains(industry_sector, outlet.industry_sector)
        and (not key(skill) or skill_matches(skill, outlet_skills(outlet)))
        and (not key(degree_preference) or key(degree_preference) == key(outlet.degree_preference))
        and (not key(cross_major_difficulty) or key(cross_major_difficulty) == key(outlet.cross_major_difficulty))
        and (not key(suzhou_ecosystem_fit) or key(suzhou_ecosystem_fit) == key(outlet.suzhou_ecosystem_fit))
        and (not ai_risk or outlet.ai_impact_warning and outlet.ai_impact_warning.risk_level == ai_risk)
        and contains(
            q, outlet.title, outlet.outlet_id, outlet.role_summary, outlet.category, outlet.industry_sector,
            outlet.degree_note, outlet.suzhou_cluster_note, *outlet.daily_workflow, *outlet.career_ladder,
            *outlet_skills(outlet), *outlet.related_majors, *outlet.jd_core_requirements,
            *outlet.recommended_projects, *outlet.typical_employers, *fresh_grad_search_fields(outlet),
        )
    ]
    priority = data.majors.get(prioritize_major_id)
    return sorted(matches, key=lambda outlet: (
        -major_fit(outlet.related_majors, prioritize_major_id, priority.major_name if priority else prioritize_major_id)
        if prioritize_major_id else 0,
        not contains(q, outlet.title),
    ))


def catalog_major_rank(data: DataSnapshot, major_id: str):
    major = data.majors.get(major_id)
    name = major.major_name if major else major_id
    labels = {key(row.major_name) for row in data.majors_catalog.majors if row.major_id != major_id}
    identity = {key(major_id), key(name)} - {""}

    def score(related):
        if not identity:
            return 0
        if related and key(related[0]) in identity:
            return 5
        if any(key(label) in identity for label in related):
            return 4
        # Keep informal aliases while respecting separate catalog entries such as the teacher-training track.
        return major_fit([label for label in related if key(label) not in labels], major_id, name)

    return score


def filter_graduate_programs(data: DataSnapshot, *, college="", degree_type="", study_mode="", discipline_category="",
                             uses_408=None, math_level="", major_id="", strict_major=False, q=""):
    rows = data.policies.graduate_programs.get("programs", [])
    fit = catalog_major_rank(data, major_id)
    matches = []
    for row in rows:
        if not all(not value or key(value) == key(row[field]) for field, value in (
            ("college", college), ("degree_type", degree_type), ("discipline_category", discipline_category),
            ("math_level", math_level),
        )):
            continue
        mode = key(row["study_mode"])
        if study_mode and key(study_mode) != mode and key(study_mode) not in mode.split("与"):
            continue
        if uses_408 is not None and uses_408 != row["uses_national_408"]:
            continue
        if not contains(q, row["program_name"], row["program_code"], row["program_id"], row["college"],
                        *row["preliminary_subjects"], *row["research_directions"], *row["related_undergrad_majors"]):
            continue
        score = fit(row["related_undergrad_majors"])
        if not (strict_major and major_id) or score:
            matches.append((score, row))
    return [row for _, row in sorted(matches, key=lambda match: -match[0])]


def filter_yrd_companies(data: DataSnapshot, *, city="", industry_sector="", company_type="", discipline_cluster="",
                         major_id="", strict_major=False, q=""):
    fit = catalog_major_rank(data, major_id)
    playbook_id = data.career_playbooks.get("major_to_playbook_map", {}).get(major_id, "") if major_id else ""
    matches = []
    for row in data.yrd_companies:
        if not all(not value or key(value) == key(getattr(row, field)) for field, value in (
            ("city", city), ("industry_sector", industry_sector), ("company_type", company_type),
        )):
            continue
        if discipline_cluster and key(discipline_cluster) not in {key(cluster) for cluster in row.discipline_clusters}:
            continue
        if not contains(q, row.company_name, row.short_name, row.company_id, row.city, row.district_or_park,
                        row.industry_sector, row.company_type, row.company_profile, *row.suited_majors,
                        *row.typical_intern_roles, *row.public_highlights):
            continue
        score = fit(row.suited_majors)
        if not score and playbook_id and key(playbook_id) in {key(cluster) for cluster in row.discipline_clusters}:
            score = 1
        if not (strict_major and major_id) or score:
            matches.append((score, row))
    return [row for _, row in sorted(matches, key=lambda match: -match[0])]


def filter_competitions(data: DataSnapshot, tier: str = "", major_id: str = "", q: str = "",
                        hard_tech_track: str = "") -> list[CompetitionItem]:
    major = next((row for row in data.majors_catalog.majors if row.major_id == major_id), None) or data.majors.get(major_id)
    return [
        competition for competition in data.competitions
        if (not tier or key(tier) == key(competition.tier))
        and (not key(hard_tech_track) or key(hard_tech_track) == key(competition.hard_tech_track))
        and major_match([*competition.related_majors, *competition.suitable_majors], major_id,
                        major.major_name if major else major_id)
        and contains(
            q, competition.name, competition.organizer, *competition.required_skills,
            *competition.suitable_majors, competition.tier_label, competition.suda_prep_tips,
            competition.hard_tech_track, competition.tier_reason, *competition.aliases,
            competition.registration_window, competition.school_selection_window,
            competition.preliminary_window, competition.final_window, competition.frequency,
            *COMPETITION_ALIASES.get(competition.comp_id, ()),
        )
    ]


def match_outlet_resources(outlet: OutletItem, data: DataSnapshot) -> OutletResourcesResponse:
    def tokens(fields):
        return set().union(*(skill_tokens(field) for field in fields)) - BROAD_TERMS

    topic = tokens((outlet.title, outlet.category))
    core = tokens(outlet_required_skills(outlet)) - topic
    supporting = tokens(outlet_skills(outlet)) - topic - core
    majors = {key(major) for major in outlet.related_majors if key(major)} - {"全专业", "全学科", "不限"}
    discipline = OUTLET_RESOURCE_SUBJECTS.get("语言服务与本地化" if "本地化" in topic else outlet.category)

    playbook_map = data.career_playbooks.get("major_to_playbook_map", {})
    if outlet.category == "公共管理与体制内" and not any(
        key(row.major_name) in majors for row in data.majors_catalog.majors
    ):
        # Government hiring has no company employer. Find related internships in governance and compliance.
        majors.update({"公共事业管理", "行政管理", "法学", "知识产权", "社会学", "社会工作"})
    clusters = {
        playbook_map[row.major_id] for row in data.majors_catalog.majors
        if row.major_id in playbook_map and {key(row.major_id), key(row.major_name)} & majors
    }
    sector = key(outlet.industry_sector)
    sector_tokens = tokens((outlet.industry_sector.replace("/", " ").replace("·", " "),))
    companies = []
    for company in data.yrd_companies:
        overlap = len(majors & {key(major) for major in company.suited_majors})
        cluster_fit = bool(clusters.intersection(company.discipline_clusters))
        sector_fit = bool(sector and contains(sector, company.industry_sector))
        role_tokens = tokens((company.industry_sector, *company.typical_intern_roles))
        subject_fit = bool(discipline and discipline.search(key(" ".join(
            (company.industry_sector, *company.typical_intern_roles)
        ))))
        score = (
            5 * min(3, overlap) + 5 * sector_fit + 4 * subject_fit
            + 3 * len(topic & role_tokens) + 2 * len(sector_tokens & role_tokens) + 2 * cluster_fit
        )
        if score:
            companies.append((score, company))

    def rank(rows, fields, limit, *, tiebreak=lambda row: 0):
        scored = []
        for row in rows:
            names, skills, related = fields(row)
            identity = key(" ".join(names))
            if outlet.category == "AI与算法" and BIOMEDICAL_SUBJECT.search(identity):
                continue
            discipline_fit = bool(discipline and discipline.search(identity))
            if discipline and not discipline_fit:
                continue
            subject = tokens(names)
            evidence = subject | tokens(skills)
            major_overlap = majors & {key(major) for major in related}
            if not (discipline_fit or (topic | core) & subject or major_overlap and (topic | core | supporting) & evidence
                    or core & evidence and supporting & evidence):
                continue
            score = (
                4 * discipline_fit + 5 * len(topic & subject) + 2 * len(topic & evidence) + 3 * len(core & evidence)
                + len(supporting & evidence) + 2 * min(3, len(major_overlap))
            )
            if score:
                scored.append((score, tiebreak(row), row))
        return [row for _, _, row in sorted(scored, key=lambda entry: (-entry[0], entry[1]))[:limit]]

    return OutletResourcesResponse(
        outlet=outlet,
        matched_competitions=rank(data.competitions, lambda row: (
            (row.name, row.hard_tech_track, *row.aliases), row.required_skills,
            (*row.related_majors, *row.suitable_majors),
        ), 6, tiebreak=lambda row: {"T0": 0, "T1": 1}.get(row.tier, 2)),
        matched_labs=rank(data.labs, lambda row: (
            (row.lab_name, *row.research_directions), all_lab_skills(row), row.related_majors,
        ), 6),
        matched_directions=rank(data.directions.directions, lambda row: (
            (row.name,),
            (*row.recommended_skills, *row.languages_and_tools, *row.related_outlet_keywords,
             *DIRECTION_ALIASES.get(row.direction_id, ())),
            row.suitable_majors,
        ), 4),
        matched_companies=[row for _, row in sorted(companies, key=lambda match: -match[0])[:6]],
    )


def generate_lab_email_draft(request: EmailDraftRequest, lab: LabItem) -> EmailDraftResponse:
    directions = "、".join(lab.research_directions[:3])
    greeting = f"{lab.advisor_name}老师，您好！" if lab.advisor_name != UNKNOWN else "课题组老师，您好！"
    interest = (
        f"我对课题组在{directions}方向的研究很感兴趣，想了解本科生可以从哪些基础任务开始。" if directions
        else "我想了解课题组目前的研究方向，以及本科生可以参与的基础训练。"
    )
    preparation = []
    if request.completed_courses:
        preparation.append("已修课程包括" + "、".join(request.completed_courses[:6]))
    if request.student_skills:
        preparation.append("目前接触过" + "、".join(request.student_skills[:6]))
    background = "；".join(preparation) + "。" if preparation else "我愿意先按建议补齐相关基础。"
    checklist = [
        "核对课程、技能与项目描述，保留可以说明或展示的内容。",
        "署上真实姓名和方便接收回复的校内联系邮箱，按需附一页简历。",
    ]
    if request.student_note:
        checklist.append("从自己的备注中挑选一项与研究方向相关的经历，补充可核验的细节。")
    if lab.public_email == UNKNOWN:
        checklist.append("请通过学院官网的师资或课题组页面查询公开联系渠道。")
    return EmailDraftResponse(
        lab_id=lab.lab_id, advisor_name=lab.advisor_name, public_email=lab.public_email,
        subject=f"{GRADE_LABELS[request.student_grade - 1]}{request.student_major}本科生科研学习自荐",
        body=(
            f"{greeting}\n\n我是{request.student_major}专业{GRADE_LABELS[request.student_grade - 1]}学生。"
            f"{interest}\n\n{background}如果课题组有适合本科生的训练机会，我愿意从文献阅读、"
            "基础复现或老师建议的入门任务做起。若您方便，想请教近期可以优先准备哪些内容。\n\n"
            "感谢您抽空阅读，祝工作顺利！\n\n学生：[姓名]"
        ),
        checklist=checklist,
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
    for field in (
        "summary", "requirements", "basic_eligibility", "eligibility", "timeline", "academic_threshold",
        "typical_schedule", "prep_timeline", "workflow", "application_cycles", "tracks", "tips",
        "moral_score_and_volunteer_rules", "target_audience", "platforms",
    ):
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
            labs.append(RecommendedLab(
                lab=lab, match_score=score, matched_skills=matched,
                missing_skills=[skill for skill in required if skill not in matched],
                match_reason=f"{reason}，已覆盖 {hits}/{len(priority)} 项重点技能。",
            ))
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
    required_by_outlet = {outlet.outlet_id: outlet_required_skills(outlet) for outlet in outlets}
    outlets.sort(key=lambda outlet: (
        -sum(contains(term, outlet.title, outlet.category, outlet.role_summary) for term in request.preferred_directions),
        -sum(skill_matches(skill, skills) for skill in required_by_outlet[outlet.outlet_id])
        / max(1, len(required_by_outlet[outlet.outlet_id])),
    ))
    core_skills = [skill for outlet in outlets[:3] for skill in required_by_outlet[outlet.outlet_id]]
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
            gaps.append(SkillGapItem(
                skill=skill, priority=priority, status="已具备" if has_skill else "待补齐",
                suggested_action=(
                    f"用一份小项目记录{skill}的实际应用。" if has_skill
                    else f"为{skill}安排一次入门练习，并记录可复现的结果。"
                ),
            ))
    highlights = []
    for goal in request.goals:
        terms = GOAL_POLICY_TERMS.get(goal, ())
        relevant = [
            (title, row) for title, row in policy_entries(data.policies)
            if any(term in title or term in str(row.get("category", "")) for term in terms)
        ]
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
