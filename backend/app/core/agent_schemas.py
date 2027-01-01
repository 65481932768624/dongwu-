from __future__ import annotations
from typing import Annotated, Any, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from .catalog_schemas import (
    ActionRoadmapItem, CareerPlaybookItem, ChatMessage, CitedSource,
    CompetitionItem, DirectionItem, GoalType, GraduateProgramItem,
    LabItem, OutletItem, AdvisorModuleLink, YrdCompanyItem,
)

AgentBackendMode = Literal["cloud_proxy", "cloud_api", "local_gguf", "direct_api", "offline_hybrid"]
AgentActionType = Literal["clarify", "call_tools", "direct_answer", "refuse"]
CriticStatus = Literal["passed", "patched_locally", "repaired_by_llm", "fallback_evidence"]
GuideChipKind = Literal["direction", "lab", "competition", "course", "policy"]
CandidateScope = Literal["official_major_track", "research_interest"]
ActionProposalKind = Literal[
    "weekly_plan", "outreach_email", "credit_checklist",
    "competition_ics", "compare_add", "tool_shortcut",
]


class SessionMemoryState(BaseModel):
    major_id: str = ""
    grade: Optional[int] = Field(default=None, ge=1, le=5)
    goals: list[GoalType] = Field(default_factory=list, max_length=9)
    known_skills: list[str] = Field(default_factory=list, max_length=24)
    interests: list[str] = Field(default_factory=list, max_length=16)
    excluded_preferences: list[str] = Field(default_factory=list, max_length=12)
    weekly_hours: str = Field(default="", max_length=40)
    academic_pace: str = Field(default="", max_length=60)
    special_concerns: list[str] = Field(default_factory=list, max_length=12)
    active_topic: str = ""
    active_goals: list[str] = Field(default_factory=list)
    active_interests: list[str] = Field(default_factory=list)
    active_query_terms: list[str] = Field(default_factory=list, max_length=12)
    active_campus: str = ""
    excluded_terms: list[str] = Field(default_factory=list, max_length=12)
    open_to_cross_majors: bool | None = None
    top_k: int | None = Field(default=None, ge=1, le=5)

    @field_validator("active_query_terms", "excluded_terms", "active_interests", "known_skills", mode="before")
    @classmethod
    def bounded_terms(cls, value, info):
        import re
        from unicodedata import normalize
        limit = {"known_skills": 24, "active_interests": 16}.get(info.field_name, 12)
        clean = {}
        for raw in value if isinstance(value, list) else ():
            if isinstance(raw, str):
                term = " ".join(normalize("NFKC", raw).split())
                if re.fullmatch(r"[\u3400-\u9fffA-Za-z0-9 .+#/_-]{1,48}", term):
                    clean.setdefault(term.lower(), term)
        return list(clean.values())[-limit:]

    @field_validator("active_campus")
    @classmethod
    def campus_name(cls, value):
        return value.strip() if value.strip() in ("未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区") else ""

    last_shown_entities: list[dict] = Field(default_factory=list, max_length=8)
    weekly_hours_num: int | None = Field(default=None, strict=True, ge=1, le=84)
    asked_slots: list[str] = Field(default_factory=list, max_length=3)
    skipped_slots: list[str] = Field(default_factory=list, max_length=3)
    clarify_rounds_used: int = Field(default=0, ge=0, le=3)


class FollowUpOption(BaseModel):
    option_id: str = Field(max_length=48)
    label: str = Field(max_length=80)
    slot_patch: dict[str, Any] = Field(default_factory=dict)
    prompt_text: str = Field(max_length=200)


class FollowUpCard(BaseModel):
    card_id: str = Field(max_length=48)
    question: str = Field(max_length=180)
    reason: str = Field(default="", max_length=160)
    target_slot: str = Field(default="", max_length=48)
    allow_custom_input: bool = True
    options: list[FollowUpOption] = Field(default_factory=list, max_length=5)


class DecisionTradeoff(BaseModel):
    option_title: str = Field(max_length=80)
    fit_for: str = Field(max_length=180)
    upside: str = Field(max_length=220)
    risk_warning: str = Field(max_length=220)
    evidence_ids: list[str] = Field(default_factory=list, max_length=6)


class ToolTraceStep(BaseModel):
    step_index: int = Field(ge=1)
    stage: Literal["guardrail_in", "planner", "tool_exec", "hop2_expand", "hybrid_rerank", "synthesizer", "critic"]
    tool_name: str = Field(default="", max_length=64)
    summary: str = Field(max_length=240)
    arguments_preview: dict[str, Any] = Field(default_factory=dict)
    hit_count: int = Field(default=0, ge=0)
    latency_ms: int = Field(default=0, ge=0)
    status: Literal["ok", "fallback", "skipped", "repaired"] = "ok"


class GroundingIssue(BaseModel):
    code: Literal[
        "FABRICATED_EMAIL", "UNGROUNDED_ADVISOR", "INVENTED_ADVISOR",
        "UNGROUNDED_ENTITY", "UNVERIFIED_POLICY", "UNVERIFIED_NUMBER", "INVALID_CITATION", "COMPLIANCE_REDACTED",
    ]
    severity: Literal["minor", "major", "critical"]
    span: str = Field(max_length=120)
    action_taken: str = Field(max_length=160)


class GroundingAudit(BaseModel):
    status: CriticStatus = "passed"
    critic_latency_ms: float = Field(default=0.0, ge=0.0)
    extra_llm_calls: int = Field(default=0, ge=0, le=1)
    checked_evidence_count: int = Field(default=0, ge=0)
    issues: list[GroundingIssue] = Field(default_factory=list)
    guardrail_passed: bool = True


class DynamicGuideChip(BaseModel):
    chip_id: str = Field(max_length=64)
    label: str = Field(max_length=96)
    prompt_text: str = Field(max_length=240)
    kind: GuideChipKind
    reason: str = Field(default="", max_length=180)
    candidate_id: str = Field(default="", max_length=64)
    entity_id: str = Field(default="", max_length=96)
    evidence_ids: list[str] = Field(default_factory=list, max_length=6)
    source_url: str = Field(default="", max_length=512)
    collected_at: str = Field(default="", max_length=32)


class ControlledCandidate(BaseModel):
    candidate_id: str = Field(max_length=64)
    kind: GuideChipKind
    scope: CandidateScope = "research_interest"
    scope_label: str = Field(default="研究兴趣/技能方向", max_length=48)
    label: str = Field(max_length=96)
    subtitle: str = Field(default="", max_length=200)
    entity_id: str = Field(max_length=96)
    prompt_text: str = Field(default="", max_length=240)
    source_url: str = Field(default="", max_length=512)
    collected_at: str = Field(default="", max_length=32)
    semester: Optional[int] = None
    credits: Optional[float] = None
    campus: str = Field(default="", max_length=40)
    advisor_name: str = Field(default="", max_length=48)


class MajorCurriculumSummary(BaseModel):
    confidence_status: str = ""
    stale_warning: bool = False
    total_credits_required: float = 0.0
    course_count: int = 0
    has_detailed_dag: bool = False
    has_prerequisites: bool = False
    current_semester: int = 1
    stage_core_courses: list[dict[str, Any]] = Field(default_factory=list)
    major_core_skills: list[str] = Field(default_factory=list)
    official_tracks: list[str] = Field(default_factory=list)


class MajorGuideResponse(BaseModel):
    major_id: str
    major_name: str
    college: str
    grade: int = Field(default=1, ge=1, le=5)
    duration_years: int = 4
    catalog_version: str = ""
    collected_at: str = ""
    source_url: str = ""
    plan_verified: bool = True
    missing_plan_notice: str = ""
    curriculum_summary: MajorCurriculumSummary = Field(default_factory=MajorCurriculumSummary)
    starter_chips: list[DynamicGuideChip] = Field(default_factory=list, max_length=4)
    controlled_candidates: list[ControlledCandidate] = Field(default_factory=list)


class ActionProposal(BaseModel):
    proposal_id: str = Field(max_length=64)
    kind: ActionProposalKind
    title: str = Field(max_length=120)
    summary: str = Field(max_length=280)
    entity_ids: list[str] = Field(default_factory=list, max_length=16)
    evidence_ids: list[str] = Field(default_factory=list, max_length=8)
    catalog_version: str = Field(default="6.0", max_length=32)
    parameters: dict[str, Any] = Field(default_factory=dict)
    preview: dict[str, Any] = Field(default_factory=dict)
    requires_confirmation: bool = True


class AgentTurnRequest(BaseModel):
    major_id: str = ""
    grade: int = Field(default=1, ge=1, le=5)
    goals: list[GoalType] = Field(default_factory=list)
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    history: list[ChatMessage] = Field(default_factory=list, max_length=30)
    profile_context: str = Field(default="", max_length=6000)
    session_memory: SessionMemoryState = Field(default_factory=SessionMemoryState)
    selected_option_id: Optional[str] = Field(default=None, max_length=48)
    target_slot: Literal["goals", "weekly_hours", "academic_pace"] | None = None
    force_skip_clarify: bool = False
    model_name: Optional[str] = Field(default=None, max_length=120)
    completed_course_ids: list[str] = Field(default_factory=list, max_length=120)
    guide_mode: bool = False
    selected_candidate_id: str | None = Field(None, max_length=256)


class AgentLabItem(LabItem):
    retrieval_hop: Literal[1, 2] = 1
    matched_field: str = ""
    matched_excerpt: str = ""


class AgentTurnResponse(BaseModel):
    action_taken: AgentActionType
    reply: str
    backend_mode: AgentBackendMode
    model_used: str
    guardrail_passed: bool = True
    updated_memory: SessionMemoryState
    tool_trace: list[ToolTraceStep] = Field(default_factory=list)
    follow_up_cards: list[FollowUpCard] = Field(default_factory=list, max_length=2)
    decision_tradeoffs: list[DecisionTradeoff] = Field(default_factory=list, max_length=4)
    grounding_audit: GroundingAudit = Field(default_factory=GroundingAudit)
    dynamic_chips: list[DynamicGuideChip] = Field(default_factory=list, max_length=6)
    action_proposals: list[ActionProposal] = Field(default_factory=list, max_length=6)
    # 与现有卡片组件 100% 复用的结构化证据集合
    top_three_actions: list[str] = Field(default_factory=list)
    follow_up_questions: list[str] = Field(default_factory=list)
    understood_signals: list[str] = Field(default_factory=list)
    excluded_notes: list[str] = Field(default_factory=list)
    cited_sources: list[CitedSource] = Field(default_factory=list)
    recommended_directions: list[DirectionItem] = Field(default_factory=list)
    recommended_outlets: list[OutletItem] = Field(default_factory=list)
    recommended_labs: list[AgentLabItem] = Field(default_factory=list)
    recommended_competitions: list[CompetitionItem] = Field(default_factory=list)
    matched_companies: list[YrdCompanyItem] = Field(default_factory=list)
    matched_graduate_programs: list[GraduateProgramItem] = Field(default_factory=list)
    matched_playbook: CareerPlaybookItem | None = None
    policy_cards: list[dict[str, str]] = Field(default_factory=list)
    module_links: list[AdvisorModuleLink] = Field(default_factory=list)
    action_roadmap: list[ActionRoadmapItem] = Field(default_factory=list)


AgentArtifactKind = Literal["weekly_plan", "outreach_email", "academic_checklist", "gpa_diagnostic", "decision_matrix"]


class AgentArtifact(BaseModel):
    artifact_id: str = Field(min_length=1, max_length=128)
    kind: AgentArtifactKind
    title: str
    version: int = Field(default=1, ge=1)
    summary: str = ""
    updated_at: str = ""
    revision_note: str = ""
    data: dict[str, Any] = Field(default_factory=dict)
    evidence_ids: list[str] = Field(default_factory=list)
    source_urls: list[str] = Field(default_factory=list)


class RedlineNotice(BaseModel):
    code: str
    severity: str
    message: str
    action_taken: str


class RedlineAudit(BaseModel):
    status: Literal["passed", "sanitized", "warning"] = "passed"
    notices: list[RedlineNotice] = Field(default_factory=list)
    guardrail_passed: bool = True
    checked_evidence_count: int = Field(default=0, ge=0)
    latency_ms: float = Field(default=0, ge=0)


class AgentHistoryMessage(ChatMessage):
    content: str = Field(max_length=4000)


AcademicSkillId = Literal[
    "baoyan_checkup", "lab_outreach", "transfer_eval", "credit_audit",
    "competition_gantt", "research_onboarding", "public_sector", "decision_compare",
]
ClarificationField = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,63}$")]


class PinnedEntityRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entity_type: Literal["lab", "major", "competition", "policy", "artifact"]
    entity_id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=200)


SKILL_TAGS = frozenset(("Python Java JavaScript TypeScript C C++ C# Go Rust SQL MATLAB R Git Linux React Vue "
                        "Node.js PyTorch TensorFlow Docker Excel SPSS").split())
PROJECT_DOMAINS = frozenset(("人工智能 机器学习 深度学习 计算机视觉 自然语言处理 数据分析 软件开发 前端开发 后端开发 "
                             "数学建模 机器人 嵌入式 生物医药 金融 科研 竞赛").split())


class LocalAttachmentSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    doc_type: Literal["transcript", "resume"]
    course_count: int = Field(ge=0, le=2000)
    matched_course_ids: list[Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")]] = Field(max_length=512)
    estimated_credits: float | None = Field(ge=0, le=2000)
    estimated_gpa: float | None = Field(ge=0, le=4)
    skills: list[str] = Field(max_length=32)
    project_domains: list[str] = Field(max_length=32)
    redacted_count: int = Field(ge=0, le=204800)
    confirmed_by_user: bool

    @field_validator("matched_course_ids")
    @classmethod
    def safe_course_ids(cls, values):
        import re
        if any(re.search(r"\d{8}", v) for v in values):
            raise ValueError("课程标识无效")
        return values

    @field_validator("confirmed_by_user")
    @classmethod
    def confirmed(cls, value):
        if not value:
            raise ValueError("请先确认本地脱敏预览")
        return value

    @field_validator("skills", "project_domains")
    @classmethod
    def known_tags(cls, values, info):
        if not set(values).issubset(SKILL_TAGS if info.field_name == "skills" else PROJECT_DOMAINS):
            raise ValueError("仅允许本地解析器的标准标签")
        return values


MemoryCategory = Literal["academic", "goal", "preference", "experience"]
AgentPlanStepId = Literal["plan_context", "scout_retrieve", "strategist_reason", "deliver_canvas", "critic_audit"]
AgentPlanState = Literal["pending", "running", "completed", "skipped", "failed"]
SemanticStatus = Literal["not_required", "completed", "timeout", "unavailable", "failed"]


class MemoryFactInput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)
    id: str = Field(min_length=1, max_length=40, pattern=r"^m_[a-z0-9_-]{1,38}$")
    category: MemoryCategory
    text: str = Field(min_length=1, max_length=120)


class AgentStreamRequest(BaseModel):
    stream_protocol: Literal["v24", "v25"] = "v24"
    long_term_memory: list[MemoryFactInput] = Field(default_factory=list, max_length=12)
    pinned_entities: list[PinnedEntityRef] = Field(default_factory=list, max_length=5)
    active_skill_id: AcademicSkillId | None = None
    collaboration_mode: Literal["fast", "deep_multi_agent"] = "fast"
    attachment_summary: LocalAttachmentSummary | None = None
    clarification_round: int = Field(default=0, ge=0, le=2)
    resolved_clarification_fields: list[ClarificationField] = Field(default_factory=list, max_length=16)
    major_id: str = Field(default="", max_length=96)
    grade: int = Field(default=1, ge=1, le=5)
    goals: list[str] = Field(default_factory=list, max_length=9)
    known_skills: list[str] = Field(default_factory=list, max_length=24)
    completed_course_ids: list[str] = Field(default_factory=list, max_length=120)
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)]
    history: list[AgentHistoryMessage] = Field(default_factory=list, max_length=24)
    artifacts: list[AgentArtifact] = Field(default_factory=list, max_length=12)
    model_name: str | None = Field(default=None, max_length=120)

    @field_validator("long_term_memory")
    @classmethod
    def unique_memory_ids(cls, facts):
        if len({fact.id for fact in facts}) != len(facts):
            raise ValueError("记忆标识重复")
        return facts


class AgentStreamEvent(BaseModel):
    type: Literal["status", "plan_step", "tool_call", "tool_result", "artifact_upsert", "text_delta",
                  "guardrail_notice", "clarification_request", "agent_handoff", "critic_review", "done", "error"]
    payload: dict[str, Any] = Field(default_factory=dict, validate_default=True)
    seq: Optional[int] = Field(default=None, ge=1, exclude_if=lambda value: value is None)

    @field_validator("payload")
    @classmethod
    def done_defaults(cls, value, info):
        if info.data.get("type") == "done":
            return {"waiting_for_input": False, **value}
        return value
