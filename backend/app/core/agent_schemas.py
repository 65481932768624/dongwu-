from __future__ import annotations
from typing import Annotated, Any, Literal, Optional
from pydantic import BaseModel, Field, StringConstraints
from .catalog_schemas import (
    ActionRoadmapItem, CareerPlaybookItem, ChatMessage, CitedSource,
    CompetitionItem, DirectionItem, GoalType, GraduateProgramItem,
    LabItem, OutletItem, AdvisorModuleLink, YrdCompanyItem,
)

AgentBackendMode = Literal["cloud_proxy", "cloud_api", "local_gguf", "direct_api", "offline_hybrid"]
AgentActionType = Literal["clarify", "call_tools", "direct_answer", "refuse"]
CriticStatus = Literal["passed", "patched_locally", "repaired_by_llm", "fallback_evidence"]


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
    stage: Literal["guardrail_in", "planner", "tool_exec", "hybrid_rerank", "synthesizer", "critic"]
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
    # 与现有卡片组件 100% 复用的结构化证据集合
    top_three_actions: list[str] = Field(default_factory=list)
    follow_up_questions: list[str] = Field(default_factory=list)
    understood_signals: list[str] = Field(default_factory=list)
    excluded_notes: list[str] = Field(default_factory=list)
    cited_sources: list[CitedSource] = Field(default_factory=list)
    recommended_directions: list[DirectionItem] = Field(default_factory=list)
    recommended_outlets: list[OutletItem] = Field(default_factory=list)
    recommended_labs: list[LabItem] = Field(default_factory=list)
    recommended_competitions: list[CompetitionItem] = Field(default_factory=list)
    matched_companies: list[YrdCompanyItem] = Field(default_factory=list)
    matched_graduate_programs: list[GraduateProgramItem] = Field(default_factory=list)
    matched_playbook: CareerPlaybookItem | None = None
    policy_cards: list[dict[str, str]] = Field(default_factory=list)
    module_links: list[AdvisorModuleLink] = Field(default_factory=list)
    action_roadmap: list[ActionRoadmapItem] = Field(default_factory=list)
