"""
Pydantic v2 data & API contracts for 东吴学途参谋 (SooPath Advisor).

All backend engines, FastAPI routers, data loaders, and frontend TypeScript types
MUST adhere strictly to these contracts.
"""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, HttpUrl, StringConstraints, TypeAdapter, ValidationError, field_validator
from pydantic_core import PydanticCustomError

ConfidenceStatus = Literal["已核实", "待核实", "未检索到"]
GoalType = Literal[
    "direct_employment",
    "postgrad_exam",
    "postgrad_recommend",
    "study_abroad",
    "civil_service",
    "research_lab",
    "major_transfer",
    "scholarship",
    "entrepreneurship",
]
CourseNodeStatus = Literal["completed", "unlocked", "locked_by_prereq"]
CompetitionTier = Literal["T0", "T1", "T2", "T3"]
RecognitionLevel = Literal["极高", "高", "中", "基础", "入门"]


class ProvenanceMixin(BaseModel):
    source_url: str = Field(default="未检索到公开信息")
    collected_at: str = Field(default="2026-12-19")
    confidence_status: ConfidenceStatus = Field(default="待核实")
    stale_warning: bool = Field(default=False)


# ---------------------------------------------------------------------------
# 1. Curriculum & Transfer Rules
# ---------------------------------------------------------------------------


class ModuleRequirement(BaseModel):
    module_id: str = ""
    module_name: str
    required_credits: float = 0.0
    listed_credits: float = 0.0
    description: str = ""


class CourseItem(BaseModel):
    course_id: str
    name: str
    credits: float = 2.0
    recommended_semester: int = Field(default=1, ge=1, le=10)
    module: str = "专业核心"
    course_type: str = ""
    prerequisites: List[str] = Field(default_factory=list)
    is_core: bool = True
    skills_gained: List[str] = Field(default_factory=list)
    description: str = ""
    gpa_bearing: bool | None = None


class TransferEquivalence(BaseModel):
    source_course_id: str = ""
    source_course_name: str
    target_course_id: str = ""
    target_course_name: str
    credit_ratio: float = 1.0
    note: str = ""


class TransferRules(BaseModel):
    gpa_requirement: str = "未检索到公开信息"
    assessment_method: str = "未检索到公开信息"
    common_equivalences: List[TransferEquivalence] = Field(default_factory=list)
    tips: List[str] = Field(default_factory=list)


class MajorPlan(ProvenanceMixin):
    major_id: str
    major_name: str
    college: str
    college_url: str = ""
    degree: str = ""
    duration_years: int = 4
    has_detailed_dag: bool = True
    credits_note: str = ""
    major_core_skills: list[str] = Field(default_factory=list)
    curriculum_highlights: list[str] = Field(default_factory=list)
    curriculum_requirements: Optional[Dict[str, Any]] = None
    core_courses_by_stage: Dict[str, List[str]] = Field(default_factory=dict)
    postgrad_exam_focus: str = ""
    recommended_career_keywords: List[str] = Field(default_factory=list)
    total_credits_required: float = 160.0
    modules: List[ModuleRequirement] = Field(default_factory=list)
    courses: List[CourseItem] = Field(default_factory=list)
    transfer_rules: Optional[TransferRules] = None


class MajorSummary(ProvenanceMixin):
    major_id: str
    major_name: str
    college: str
    college_url: str = ""
    degree: str = ""
    total_credits_required: float = 160.0
    course_count: int = 0
    has_detailed_dag: bool = True


class CatalogMajorItem(ProvenanceMixin):
    major_id: str
    major_name: str
    major_code: str = ""
    college: str
    college_url: str = ""
    discipline_category: str = ""
    degree: str = ""
    duration_years: int = 4
    first_class_level: str = ""
    has_detailed_dag: bool = False
    total_credits_reference: float = 0
    module_credits: Dict[str, float] = Field(default_factory=dict)
    semester_course_plan: list[dict[str, Any]] = Field(default_factory=list)
    major_core_skills: list[str] = Field(default_factory=list)
    curriculum_highlights: list[str] = Field(default_factory=list)
    credits_note: str = ""
    core_courses_by_stage: Dict[str, List[str]] = Field(default_factory=dict)
    postgrad_exam_focus: str = ""
    recommended_career_keywords: List[str] = Field(default_factory=list)
    transfer_notes: str = ""


class AllMajorsCatalogResponse(BaseModel):
    version: str = "4.0"
    university: str = "苏州大学"
    collected_at: str = ""
    total: int = 0
    colleges: List[str] = Field(default_factory=list)
    discipline_categories: List[str] = Field(default_factory=list)
    academy_system_notes: Dict[str, Any] = Field(default_factory=dict)
    university_wide_credit_rules_summary: Dict[str, Any] = Field(default_factory=dict)
    majors: List[CatalogMajorItem] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 2. Research Labs & Advisors
# ---------------------------------------------------------------------------


class PaperItem(BaseModel):
    title: str
    venue: str = ""
    year: Optional[int] = None
    url: str = ""


class LabRequiredSkills(BaseModel):
    core_tech: List[str] = Field(default_factory=list)
    programming_and_tools: list[str] = Field(default_factory=list)
    math_and_theory: list[str] = Field(default_factory=list)
    research_and_soft_skills: list[str] = Field(default_factory=list)
    nice_to_have: List[str] = Field(default_factory=list)
    freshman_prep_advice: str = ""


class LabItem(ProvenanceMixin):
    lab_id: str
    lab_name: str
    college: str
    campus: str = ""
    secondary_campuses: list[str] = Field(default_factory=list)
    department: str = ""
    open_to_cross_majors: bool = True
    match_score: int | None = None
    matched_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    match_reason: str = ""
    match_mode: str = ""
    related_majors: List[str] = Field(default_factory=list)
    advisor_name: str
    advisor_title: str = ""
    research_directions: List[str] = Field(default_factory=list)
    achievements: List[str] = Field(default_factory=list)
    representative_papers: List[PaperItem] = Field(default_factory=list)
    required_skills: LabRequiredSkills = Field(default_factory=LabRequiredSkills)
    public_email: str = "未检索到公开信息"
    homepage_url: str = ""


# ---------------------------------------------------------------------------
# 3. Tiered Competitions & 84 Whitelist
# ---------------------------------------------------------------------------


class CrossMajorRole(BaseModel):
    role: str
    recommended_majors: List[str] = Field(default_factory=list)
    responsibilities: str = ""


class CompetitionItem(ProvenanceMixin):
    comp_id: str
    name: str
    aliases: list[str] = Field(default_factory=list)
    registration_window: str = ""
    school_selection_window: str = ""
    preliminary_window: str = ""
    final_window: str = ""
    frequency: str = ""
    timeline_months: dict[str, list[int]] = Field(default_factory=dict)
    cross_major_team_blueprint: list[str] = Field(default_factory=list)
    tier: CompetitionTier = "T1"
    tier_label: str = "国家级高含金量"
    hard_tech_track: str = ""
    tier_reason: str = ""
    in_84_whitelist: bool = True
    in_cahe_whitelist: bool = False
    suitable_majors: list[str] = Field(default_factory=list)
    schedule: str = ""
    prep_strategy: str = ""
    suda_bonus_reference: str = ""
    official_url: str = ""
    organizer: str = ""
    related_majors: List[str] = Field(default_factory=list)
    enterprise_recognition: str = "高"
    postgrad_recognition: str = "高"
    suitable_grades: List[str] = Field(default_factory=list)
    typical_schedule: str = ""
    required_skills: List[str] = Field(default_factory=list)
    cross_major_roles: List[CrossMajorRole] = Field(default_factory=list)
    suda_prep_tips: str = ""


class WhitelistSummaryItem(BaseModel):
    index: int
    name: str
    category: str = ""
    organizer: str = ""
    suitable_disciplines: List[str] = Field(default_factory=list)


class WhitelistCatalogMeta(ProvenanceMixin):
    edition: str = "全国普通高校大学生竞赛分析报告（84项）"
    total_count: int = 84
    items: List[WhitelistSummaryItem] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 4. Salary-Free Multi-Direction Career Pathways
# ---------------------------------------------------------------------------


class RoadmapStage(BaseModel):
    stage: str  # e.g. "大一" / "大二" / "大三" / "大四"
    focus: str = ""
    topics: List[str] = Field(default_factory=list)
    deliverables: List[str] = Field(default_factory=list)


class InterviewQuestionItem(BaseModel):
    q: str
    tip: str = ""


class InterviewRoundItem(BaseModel):
    round: str
    focus: str = ""
    sample_questions: List[InterviewQuestionItem] = Field(default_factory=list)


class RecruitmentSourceLink(BaseModel):
    name: str
    url: str


class FreshGradRequirements(BaseModel):
    cohort_scope: str = ""
    target_grad_profile: str = ""
    campus_exam_format: str = ""
    must_pass_core: List[str] = Field(default_factory=list)
    resume_plus_points: List[str] = Field(default_factory=list)
    not_required_for_fresh_grad: List[str] = Field(default_factory=list)
    recruitment_sources: List[str] = Field(default_factory=list)
    recruitment_source_links: List[RecruitmentSourceLink] = Field(default_factory=list)


AIRiskLevel = Literal["高冲击预警", "中度重构", "低冲击高壁垒"]


class AIImpactWarning(BaseModel):
    risk_level: AIRiskLevel
    risk_score: int = Field(ge=1, le=5, strict=True)
    summary: str = Field(min_length=1)
    replaceable_tasks: list[str] = Field(min_length=1)
    human_moat: list[str] = Field(min_length=1)
    ai_augmented_skills: list[str] = Field(min_length=1)
    fresh_grad_action: str = Field(min_length=1)
    evidence_source: str = Field(min_length=1)


class OutletItem(ProvenanceMixin):
    outlet_id: str
    title: str
    category: str = "就业方向"
    industry_sector: str = ""
    hard_skills_matrix: Dict[str, List[str]] = Field(default_factory=dict)
    typical_employers: List[str] = Field(default_factory=list)
    related_majors: List[str] = Field(default_factory=list)
    role_summary: str = ""
    jd_core_requirements: List[str] = Field(default_factory=list)
    learning_roadmap: List[RoadmapStage] = Field(default_factory=list)
    must_have_skills: List[str] = Field(default_factory=list)
    bonus_skills: List[str] = Field(default_factory=list)
    recommended_projects: List[str] = Field(default_factory=list)
    recommended_certs_or_tools: List[str] = Field(default_factory=list)
    internship_timeline: str = ""
    degree_preference: str = ""
    degree_note: str = ""
    cross_major_difficulty: str = ""
    cross_major_bridge: str = ""
    suzhou_ecosystem_fit: str = ""
    suzhou_cluster_note: str = ""
    daily_workflow: List[str] = Field(default_factory=list)
    interview_rounds: List[InterviewRoundItem] = Field(default_factory=list)
    resume_star_examples: List[str] = Field(default_factory=list)
    career_ladder: List[str] = Field(default_factory=list)
    reality_check_pitfalls: List[str] = Field(default_factory=list)
    portfolio_checklist: List[str] = Field(default_factory=list)
    fresh_grad_requirements: Optional[FreshGradRequirements] = None
    ai_impact_warning: Optional[AIImpactWarning] = None


class GraduateProgramItem(ProvenanceMixin):
    program_id: str
    college: str
    program_code: str
    program_name: str
    degree_type: Literal["学术学位", "专业学位"]
    study_mode: Literal["全日制", "非全日制", "全日制与非全日制"]
    duration_years: str
    discipline_category: str
    preliminary_subjects: list[str] = Field(min_length=1)
    uses_national_408: bool
    math_level: str
    reexam_subjects_or_focus: str
    research_directions: list[str]
    tuition_note: str
    exemption_baoyan_note: str
    cross_major_requirements: str
    recent_scoreline_note: str
    related_undergrad_majors: list[str]


class DoctoralDisciplineItem(BaseModel):
    discipline_code: str
    discipline_name: str
    degree_type: str
    college: str
    note: str


class GraduateProgramsResponse(ProvenanceMixin):
    version: str = ""
    university: str = ""
    authority: str = ""
    official_url: str = ""
    overview: dict[str, Any] = Field(default_factory=dict)
    doctoral_disciplines_overview: list[DoctoralDisciplineItem] = Field(default_factory=list)
    total: int = 0
    colleges: list[str] = Field(default_factory=list)
    programs: list[GraduateProgramItem] = Field(default_factory=list)


class YrdCompanyItem(ProvenanceMixin):
    company_id: str
    company_name: str
    short_name: str
    city: str
    district_or_park: str
    company_type: str
    industry_sector: str
    discipline_clusters: list[str] = Field(min_length=1)
    suited_majors: list[str]
    typical_intern_roles: list[str]
    company_profile: str
    public_highlights: list[str]
    internship_mechanism: str
    application_windows: list[str]
    commute_from_suda_note: str
    official_careers_url: str
    public_channels: list[str]


class CareerPlaybookItem(ProvenanceMixin):
    playbook_id: str
    title: str
    subtitle: str
    market_reality_tag: str
    covered_colleges: list[str]
    covered_major_examples: list[str]
    why_standard_tech_flow_fails: str
    core_graduation_paths: list[dict[str, Any]]
    four_year_custom_timeline: list[dict[str, Any]]
    cold_or_niche_major_breakthrough: dict[str, Any]
    key_certifications_or_portfolios: list[str]
    recommended_yrd_cities_and_hubs: list[str]
    anti_anxiety_reality_check: str


class CareerPlaybooksResponse(ProvenanceMixin):
    version: str = ""
    university: str = ""
    overview: str = ""
    major_to_playbook_map: dict[str, str] = Field(default_factory=dict)
    playbooks: list[CareerPlaybookItem] = Field(default_factory=list)
    matched_playbook: CareerPlaybookItem | None = None


class DirectionWhatToLearn(BaseModel):
    extracurricular_core: List[str] = Field(default_factory=list)
    campus_foundations: List[str] = Field(default_factory=list)
    advanced_topics: List[str] = Field(default_factory=list)
    extracurricular_skills: list[str] = Field(default_factory=list)
    recommended_resources: list[str] = Field(default_factory=list)


class DirectionItem(ProvenanceMixin):
    direction_id: str
    name: str
    domain_group: str
    tagline: str = ""
    not_limited_to_major: bool = True
    suitable_for: str = ""
    suitable_majors: list[str] = Field(default_factory=list)
    suitable_disciplines: list[str] = Field(default_factory=list)
    related_outlet_keywords: list[str] = Field(default_factory=list)
    summary: str = ""
    languages_and_tools: List[str] = Field(default_factory=list)
    what_to_learn: DirectionWhatToLearn = Field(default_factory=DirectionWhatToLearn)
    what_to_do: List[str] = Field(default_factory=list)
    recommended_skills: List[str] = Field(default_factory=list)
    related_comp_keywords: List[str] = Field(default_factory=list)
    related_lab_keywords: List[str] = Field(default_factory=list)


class DirectionsCatalogResponse(BaseModel):
    version: str = "3.0"
    collected_at: str = ""
    total: int = 0
    domain_groups: List[str] = Field(default_factory=list)
    directions: List[DirectionItem] = Field(default_factory=list)


class DirectionDetailResponse(BaseModel):
    direction: DirectionItem
    matched_labs: List[LabItem] = Field(default_factory=list)
    matched_competitions: List[CompetitionItem] = Field(default_factory=list)
    matched_outlets: List[OutletItem] = Field(default_factory=list)


class OutletResourcesResponse(BaseModel):
    outlet: OutletItem
    matched_competitions: List[CompetitionItem] = Field(default_factory=list)
    matched_labs: List[LabItem] = Field(default_factory=list)
    matched_directions: List[DirectionItem] = Field(default_factory=list)
    matched_companies: list[YrdCompanyItem] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 5. Policies: Advancement (保研/考研/考公/学生工作/志愿), Scholarships, Entrepreneurship
# ---------------------------------------------------------------------------


class PolicyItem(ProvenanceMixin):
    policy_id: str
    title: str
    category: str
    summary: str = ""
    requirements: List[str] = Field(default_factory=list)
    bonus_rules: List[str] = Field(default_factory=list)
    timeline: str = ""
    tips: List[str] = Field(default_factory=list)
    extra: Dict[str, Any] = Field(default_factory=dict)


class PoliciesBundle(BaseModel):
    advancement: Dict[str, Any] = Field(default_factory=dict)
    scholarships: List[Dict[str, Any]] = Field(default_factory=list)
    entrepreneurship: Dict[str, Any] = Field(default_factory=dict)
    all_advancement: Dict[str, Any] = Field(default_factory=dict)
    party_youth_league: Dict[str, Any] = Field(default_factory=dict)
    study_abroad: Dict[str, Any] = Field(default_factory=dict)
    curriculum_credit_rules: Dict[str, Any] = Field(default_factory=dict)
    scholarships_note: str = ""
    financial_aid: dict[str, Any] = Field(default_factory=dict)
    military_service: dict[str, Any] = Field(default_factory=dict)
    policy_decoders: dict[str, Any] = Field(default_factory=dict)
    campus_calendar: dict[str, Any] = Field(default_factory=dict)
    scholarships_meta: dict[str, Any] = Field(default_factory=dict)
    graduate_programs: dict[str, Any] = Field(default_factory=dict)
    transfer_minor_honors: dict[str, Any] = Field(default_factory=dict)
    academic_rules_and_portals: dict[str, Any] = Field(default_factory=dict)
    certs_and_academic_integrity: dict[str, Any] = Field(default_factory=dict)
    baoyan_rules_and_campus_support: dict[str, Any] = Field(default_factory=dict)
    extended_metadata: Dict[str, ProvenanceMixin] = Field(default_factory=dict)
    metadata: Dict[str, ProvenanceMixin] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# 6. Academic Evaluate, Pathway Recommend, Planner, Email Draft, Counselor View
# ---------------------------------------------------------------------------


class AcademicEvaluateRequest(BaseModel):
    major_id: str
    current_semester: int = Field(default=1, ge=1, le=10)
    completed_course_ids: List[str] = Field(default_factory=list)
    target_transfer_major_id: Optional[str] = None


class CourseTreeNode(BaseModel):
    course_id: str
    name: str
    credits: float
    recommended_semester: int
    module: str
    course_type: str = ""
    prerequisites: List[str]
    is_core: bool
    skills_gained: List[str]
    status: CourseNodeStatus
    missing_prereqs: List[str] = Field(default_factory=list)


class ModuleGapItem(BaseModel):
    module_name: str
    required_credits: float
    completed_credits: float
    remaining_credits: float
    completion_pct: float


class TransferDiffResult(BaseModel):
    target_major_id: str
    target_major_name: str
    gpa_requirement: str = "未检索到公开信息"
    assessment_method: str = "未检索到公开信息"
    recognized_courses: List[str] = Field(default_factory=list)
    recognized_credits: float = 0.0
    required_makeup_courses: List[str] = Field(default_factory=list)
    makeup_credits: float = 0.0
    tips: List[str] = Field(default_factory=list)


class AcademicEvaluateResponse(BaseModel):
    major_id: str
    major_name: str
    college: str
    current_semester: int
    total_credits_required: float
    completed_credits: float
    completion_pct: float
    course_nodes: List[CourseTreeNode]
    module_gaps: List[ModuleGapItem]
    unlocked_next_courses: List[CourseTreeNode]
    acquired_skills: List[str]
    transfer_diff: Optional[TransferDiffResult] = None
    provenance: ProvenanceMixin
    has_detailed_dag: bool = True
    has_credit_table: bool = True
    major_core_skills: list[str] = Field(default_factory=list)
    curriculum_highlights: list[str] = Field(default_factory=list)


class PathwayRecommendRequest(BaseModel):
    major_id: str
    grade: int = Field(default=1, ge=1, le=5)
    goals: List[GoalType] = Field(default_factory=lambda: ["postgrad_recommend", "research_lab"])
    current_skills: List[str] = Field(default_factory=list)
    gpa_rank_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    preferred_directions: List[str] = Field(default_factory=list)


class SkillGapItem(BaseModel):
    skill: str
    priority: Literal["核心必备", "进阶加分"]
    status: Literal["已具备", "待补齐"]
    suggested_action: str


class RecommendedLab(BaseModel):
    lab: LabItem
    match_score: int = Field(ge=0, le=100)
    matched_skills: List[str] = Field(default_factory=list)
    missing_skills: List[str] = Field(default_factory=list)
    match_reason: str = ""


class RecommendedCompetition(BaseModel):
    competition: CompetitionItem
    match_score: int = Field(ge=0, le=100)
    match_reason: str = ""


class PathwayRecommendResponse(BaseModel):
    major_id: str
    grade: int
    goals: List[GoalType]
    matched_outlets: List[OutletItem]
    recommended_labs: List[RecommendedLab]
    recommended_competitions: List[RecommendedCompetition]
    skill_gaps: List[SkillGapItem]
    policy_highlights: List[str] = Field(default_factory=list)
    disclaimer: str = (
        "本系统基于苏州大学公开信息与开源资料整理，严禁虚构事实与薪资信息；具体保研、转专业、奖学金及竞赛认定请以教务处、学生工作处及学院最新正式通知为准。"
    )


class EmailDraftRequest(BaseModel):
    lab_id: str
    student_major: str
    student_grade: int = Field(default=1, ge=1, le=5)
    student_skills: List[str] = Field(default_factory=list)
    completed_courses: List[str] = Field(default_factory=list)
    student_note: str = Field(default="", max_length=1500)


class EmailDraftResponse(BaseModel):
    lab_id: str
    advisor_name: str
    public_email: str
    subject: str
    body: str
    checklist: List[str] = Field(default_factory=list)
    guardrail_passed: bool = True


class TaskItem(BaseModel):
    task_id: str
    horizon: Literal["semester", "month", "week"]
    title: str
    category: Literal["课程与绩点", "科研进组", "竞赛冲刺", "就业实战", "奖学金与综测", "志愿与双创"]
    estimated_hours: float = Field(default=2.0, ge=0, allow_inf_nan=False)
    deadline_hint: str = ""
    detail: str = ""
    completed: bool = False


class PlannerGenerateRequest(BaseModel):
    major_id: str
    grade: int = Field(default=1, ge=1, le=5)
    goals: List[GoalType] = Field(default_factory=lambda: ["postgrad_recommend", "research_lab"])
    current_skills: List[str] = Field(default_factory=list)
    weekly_available_hours: float = Field(default=14.0, ge=2.0, le=45.0)
    target_lab_id: Optional[str] = None
    target_comp_ids: List[str] = Field(default_factory=list)
    target_outlet_id: Optional[str] = None
    custom_note: str = Field(default="", max_length=1500)
    model_name: Optional[str] = None


class PlannerResponse(BaseModel):
    plan_id: str
    summary: str
    weekly_planned_hours: float
    overload_warning: Optional[str] = None
    tasks: List[TaskItem]
    advisor_reply: str
    model_used: str = "offline-deterministic-v2"
    guardrail_passed: bool = True


class PlannerAdjustRequest(BaseModel):
    plan_id: str
    current_tasks: List[TaskItem]
    instruction: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    weekly_available_hours: float = Field(default=14.0, ge=2.0, le=45.0)
    model_name: Optional[str] = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=6000)


class AdvisorChatRequest(BaseModel):
    major_id: str
    grade: int = Field(default=1, ge=1, le=5)
    goals: List[GoalType] = Field(default_factory=list)
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    history: List[ChatMessage] = Field(default_factory=list, max_length=30)
    profile_context: str = Field(default="", max_length=6000)
    model_name: Optional[str] = None


class CitedSource(BaseModel):
    title: str
    url: str
    status: str
    collected_at: str


class AdvisorModuleLink(BaseModel):
    module: str
    label: str
    url: str


class SupplementResponseItem(BaseModel):
    playbook_id: str
    topic: str
    user_cue: str
    diagnosis_angle: str
    concrete_advice: str
    immediate_step: str
    recommended_module: str


class ActionRoadmapItem(BaseModel):
    horizon: str
    time_budget: str
    title: str
    detail: str


class AdvisorChatResponse(BaseModel):
    extracted_updates: list[str] = Field(default_factory=list)
    supplement_responses: list[SupplementResponseItem] = Field(default_factory=list)
    action_roadmap: list[ActionRoadmapItem] = Field(default_factory=list)
    matched_companies: list[YrdCompanyItem] = Field(default_factory=list)
    matched_graduate_programs: list[GraduateProgramItem] = Field(default_factory=list)
    matched_playbook: CareerPlaybookItem | None = None
    reasoning_trace: list[str] = Field(default_factory=list)
    reply: str
    cited_sources: List[CitedSource] = Field(default_factory=list)
    suggested_actions: List[str] = Field(default_factory=list)
    top_three_actions: list[str] = Field(default_factory=list)
    model_used: str = "offline-deterministic-v2"
    guardrail_passed: bool = True
    intent_mode: Literal["targeted_recommendation", "undecided_explore_all", "policy_guidance", "general_guidance"] = "general_guidance"
    follow_up_questions: List[str] = Field(default_factory=list)
    show_all_directions_picker: bool = False
    recommended_directions: List[DirectionItem] = Field(default_factory=list)
    recommended_outlets: List[OutletItem] = Field(default_factory=list)
    recommended_labs: List[LabItem] = Field(default_factory=list)
    recommended_competitions: List[CompetitionItem] = Field(default_factory=list)
    module_links: list[AdvisorModuleLink] = Field(default_factory=list)
    policy_cards: List[Dict[str, str]] = Field(default_factory=list)
    understood_signals: list[str] = Field(default_factory=list)
    excluded_notes: list[str] = Field(default_factory=list)
    skill_gap_summary: dict[str, Any] = Field(default_factory=dict)


class AdvisorIntake(BaseModel):
    step: int = Field(default=1, ge=1, le=6)
    known_skills: list[str] = Field(default_factory=list)
    prior_achievements: list[str] = Field(default_factory=list)
    work_styles: list[str] = Field(default_factory=list)
    excluded_preferences: list[str] = Field(default_factory=list)
    academic_pace: str = ""
    weekly_hours: str = ""
    special_concerns: list[str] = Field(default_factory=list)
    grade: Optional[int] = Field(default=None, ge=1, le=5)
    major_id: Optional[str] = Field(default=None, max_length=150)
    major_name: Optional[str] = Field(default=None, max_length=150)
    college: Optional[str] = Field(default=None, max_length=150)
    primary_goals: List[str] = Field(default_factory=list, max_length=16)
    interest_areas: List[str] = Field(default_factory=list, max_length=24)
    skill_level: str = Field(default="", max_length=150)
    step_notes: dict[Literal["1", "2", "3", "4", "5", "6"], Annotated[str, Field(max_length=1200)]] = Field(default_factory=dict)
    # Six full answers, plus an optional pre-v5 note and separators.
    extra_notes: str = Field(default="", max_length=9606)


class AdvisorInterviewRequest(BaseModel):
    protocol_version: Literal[4, 5] = 5
    intake: AdvisorIntake = Field(default_factory=AdvisorIntake)
    user_input: str = Field(default="", max_length=1200)
    generate_now: bool = False


LabMatchText = Annotated[str, Field(max_length=160)]


class LabMatchRequest(BaseModel):
    mode: Literal["all", "skill_match", "undecided_major_infer"] = "all"
    major_id: LabMatchText = ""
    college: LabMatchText = ""
    campus: LabMatchText = ""
    skill: LabMatchText = ""
    q: str = Field(default="", max_length=1200)
    known_skills: list[LabMatchText] = Field(default_factory=list, max_length=256)
    completed_skills: list[LabMatchText] = Field(default_factory=list, max_length=256)
    interests: list[LabMatchText] = Field(default_factory=list, max_length=256)


class AdvisorInterviewResponse(AdvisorChatResponse):
    intake: AdvisorIntake
    completed: bool = False
    question: str = ""
    quick_options: Dict[str, List[Dict[str, str]]] = Field(default_factory=dict)
    diagnosis_summary: str = ""


class CorrectionRequest(BaseModel):
    target_type: Literal["major", "lab", "competition", "outlet", "policy", "other"]
    target_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    issue_description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]
    suggested_source_url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2083)] = ""

    @field_validator("suggested_source_url")
    @classmethod
    def validate_source_url(cls, value: str) -> str:
        if not value:
            return value
        if value.lower().startswith(("http://", "https://")):
            try:
                TypeAdapter(HttpUrl).validate_python(value)
                return value
            except ValidationError:
                pass
        raise PydanticCustomError("invalid_source_url", "请填写有效的 HTTP 或 HTTPS 链接。")


class CorrectionResponse(BaseModel):
    ticket_id: str
    status: Literal["recorded"] = "recorded"
    message: str
    guardrail_passed: bool = True


class CounselorOverviewResponse(BaseModel):
    role_scope: Literal["counselor_anonymized"] = "counselor_anonymized"
    generated_at: str
    anonymization_note: str
    total_simulated_students: int
    major_distribution: List[Dict[str, Any]]
    top_student_concerns: List[Dict[str, Any]]
    workload_alert_stats: Dict[str, Any]
    data_freshness_summary: Dict[str, Any]
    guardrail_audit_summary: Dict[str, Any]
    selected_college: str = ""
    colleges: list[str] = Field(default_factory=list)
    stale_review_items: list[dict[str, Any]] = Field(default_factory=list)
    prerequisite_bottlenecks: list[dict[str, Any]] = Field(default_factory=list)
    campus_research_gaps: list[dict[str, Any]] = Field(default_factory=list)
    governance_spec: dict[str, Any] = Field(default_factory=dict)
