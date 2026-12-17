"""Frozen Pydantic v2 data and API contracts for dongwu_xuetu (Plan 5++)."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


ConfidenceStatus = Literal["已核实", "待核实", "未检索到"]
GoalType = Literal[
    "direct_employment",
    "postgrad_exam",
    "postgrad_recommend",
    "civil_service",
    "research_lab",
    "major_transfer",
]
CourseNodeStatus = Literal["completed", "unlocked", "locked_by_prereq"]


class ModuleRequirement(BaseModel):
    module_id: str
    module_name: str
    min_credits: float = Field(ge=0)
    note: str = ""


class CourseItem(BaseModel):
    course_id: str
    course_name: str
    credits: float = Field(gt=0)
    semester_suggested: int = Field(ge=1, le=8)
    module_id: str
    difficulty_load: int = Field(default=3, ge=1, le=5)
    prerequisites: List[str] = Field(default_factory=list)
    skills_covered: List[str] = Field(default_factory=list)
    is_core: bool = True


class TransferEquivalence(BaseModel):
    source_course_keyword: str
    target_course_id: str
    equivalent: bool
    reason: str


class MajorPlan(BaseModel):
    major_id: str
    major_name: str
    college_name: str
    college_url: str
    plan_year: str
    total_credits_required: float = Field(gt=0)
    source_url: str
    collected_at: str
    confidence_status: ConfidenceStatus
    disclaimer: str = "仅供参考，最终学分与毕业审核以苏州大学教务处及学院最新培养方案为准"
    module_requirements: List[ModuleRequirement]
    courses: List[CourseItem]
    transfer_equivalences: List[TransferEquivalence] = Field(default_factory=list)


class MajorSummary(BaseModel):
    major_id: str
    major_name: str
    college_name: str
    college_url: str
    plan_year: str
    course_count: int
    total_credits_required: float
    confidence_status: ConfidenceStatus
    source_url: str
    collected_at: str


class PaperItem(BaseModel):
    title: str
    venue_or_source: str
    year: int
    db_source: str
    retrieved_at: str


class LabItem(BaseModel):
    lab_id: str
    lab_name: str
    college_name: str
    majors: List[str]
    research_summary_plain: str
    keywords: List[str] = Field(default_factory=list)
    advisor_name: str
    advisor_title: str
    public_work_email: str
    recent_papers: List[PaperItem] = Field(default_factory=list)
    required_skills: List[str] = Field(default_factory=list)
    recruitment_info: str
    suitable_grades: str
    cross_major_friendly: bool = True
    source_url: str
    collected_at: str
    confidence_status: ConfidenceStatus
    verified_by: str = "未人工复核"
    stale_warning: Optional[str] = None
    disclaimer: str = "以上信息均整理自公开网页，以苏州大学及各学院官网最新公布信息为准"


class CrossMajorRole(BaseModel):
    major_id: str
    role_suggestion: str


class CompetitionItem(BaseModel):
    comp_id: str
    whitelist_rank_index: Optional[int] = None
    name: str
    organizer: str
    category: str
    registration_window: str
    competition_window: str
    recognition_level: str
    registration_fee: str
    recommended_majors: List[str]
    cross_major_team_roles: List[CrossMajorRole] = Field(default_factory=list)
    suda_notice_channel: str
    suda_notice_url: str
    suda_qq_group: str
    skills_boosted: List[str] = Field(default_factory=list)
    prep_weeks_recommended: int = Field(default=6, ge=1)
    source_url: str
    collected_at: str
    confidence_status: ConfidenceStatus
    stale_warning: Optional[str] = None
    disclaimer: str = "比赛时间、费用及校内群号可能随届次变动，以官方最新通知为准"


class WhitelistSummaryItem(BaseModel):
    whitelist_rank_index: int
    name: str
    category: str
    recommended_majors: List[str] = Field(default_factory=list)


class WhitelistCatalogMeta(BaseModel):
    whitelist_source: str
    whitelist_version_year: str
    snapshot_date: str
    total_count: int
    source_url: str
    items: List[WhitelistSummaryItem] = Field(default_factory=list)


class OutletItem(BaseModel):
    """Strictly salary-free pathway/job direction schema."""

    outlet_id: str
    title: str
    goal_type: GoalType
    suitable_majors: List[str]
    typical_responsibilities: str
    core_competencies: List[str]
    in_school_courses_mapped: List[str]
    extra_skills_to_learn: List[str]
    cert_comp_internship_advice: str
    related_lab_ids: List[str] = Field(default_factory=list)
    related_comp_ids: List[str] = Field(default_factory=list)


# ---------- Academic Evaluation ----------

class AcademicEvaluateRequest(BaseModel):
    major_id: str
    completed_course_ids: List[str] = Field(default_factory=list)
    target_transfer_major_id: Optional[str] = None


class CourseTreeNode(BaseModel):
    course_id: str
    course_name: str
    credits: float
    semester_suggested: int
    module_id: str
    difficulty_load: int
    prerequisites: List[str]
    skills_covered: List[str]
    status: CourseNodeStatus
    blocked_by: List[str] = Field(default_factory=list)
    unlocks_count: int = 0


class ModuleGapItem(BaseModel):
    module_id: str
    module_name: str
    min_credits: float
    earned_credits: float
    gap_credits: float
    status: Literal["satisfied", "gap"]


class TransferDiffResult(BaseModel):
    target_major_id: str
    target_major_name: str
    recognized_courses: List[Dict[str, str]]
    recognized_credits: float
    missing_core_courses: List[Dict[str, str]]
    additional_credits_needed: float
    delay_risk_warnings: List[str]


class AcademicEvaluateResponse(BaseModel):
    major_id: str
    major_name: str
    total_credits_required: float
    earned_credits: float
    remaining_credits: float
    course_tree: List[CourseTreeNode]
    module_gaps: List[ModuleGapItem]
    graduation_warnings: List[str]
    skills_acquired: List[str]
    transfer_diff: Optional[TransferDiffResult] = None
    disclaimer: str


# ---------- Pathways, Labs & Competitions Recommendation ----------

class PathwayRecommendRequest(BaseModel):
    major_id: str
    grade: int = Field(default=2, ge=1, le=4)
    goal_type: GoalType = "research_lab"
    completed_course_ids: List[str] = Field(default_factory=list)
    interests: List[str] = Field(default_factory=list)


class SkillGapItem(BaseModel):
    skill: str
    status: Literal["covered_by_completed", "planned_in_curriculum", "extra_learning_needed"]


class RecommendedLab(BaseModel):
    lab: LabItem
    match_score: int
    match_reasons: List[str]
    skill_gaps: List[SkillGapItem]


class RecommendedCompetition(BaseModel):
    competition: CompetitionItem
    match_score: int
    match_reasons: List[str]


class PathwayRecommendResponse(BaseModel):
    major_id: str
    grade: int
    goal_type: GoalType
    outlets: List[OutletItem]
    skill_gaps: List[SkillGapItem]
    recommended_labs: List[RecommendedLab]
    recommended_competitions: List[RecommendedCompetition]
    whitelist_meta: Dict[str, str]
    disclaimer: str


# ---------- Three-Tier Task Planner & Multi-round Adjustment ----------

class TaskItem(BaseModel):
    task_id: str
    horizon: Literal["semester", "month", "week"]
    period_label: str
    category: Literal["course", "lab_prep", "paper_reading", "competition", "skill_build", "outreach"]
    title: str
    detail: str
    estimated_hours: float = Field(ge=0.5)
    completed: bool = False
    priority: Literal["high", "medium", "low"] = "medium"


class PlannerGenerateRequest(BaseModel):
    major_id: str
    grade: int = Field(default=2, ge=1, le=4)
    goal_type: GoalType = "research_lab"
    completed_course_ids: List[str] = Field(default_factory=list)
    selected_lab_id: Optional[str] = None
    selected_comp_id: Optional[str] = None
    selected_outlet_id: Optional[str] = None
    weekly_hours_budget: float = Field(default=10.0, ge=2.0, le=40.0)
    constraints_text: str = ""


class PlannerResponse(BaseModel):
    plan_summary: str
    semester_load_note: str
    tasks: List[TaskItem]
    advisor_email_draft: Optional[str] = None
    llm_mode: Literal["live", "offline_fallback"]
    guardrail_notes: List[str] = Field(default_factory=list)
    pii_masked: bool = False


class PlannerAdjustRequest(BaseModel):
    major_id: str
    current_tasks: List[TaskItem]
    user_message: str
    weekly_hours_budget: float = Field(default=10.0, ge=2.0, le=40.0)


# ---------- Correction Feedback ----------

class CorrectionRequest(BaseModel):
    target_type: Literal["lab", "competition", "major_plan"]
    target_id: Optional[str] = None
    description: str = Field(min_length=5)
    source_url: str = Field(min_length=8)


class CorrectionResponse(BaseModel):
    ticket_id: str
    status: Literal["待核实"] = "待核实"
    message: str
