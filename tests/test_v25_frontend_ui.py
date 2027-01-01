"""Wave 5B-2. SSR, export-compatibility, security & UI contract tests for v25 L5_UI."""
from pathlib import Path
import subprocess
import unittest

from scripts.check_architecture import collect_frontend_graph

if __package__:
    from .test_v22_frontend_agent import NODE_SETUP, HOOKS, SETUP
else:
    from test_v22_frontend_agent import NODE_SETUP, HOOKS, SETUP

ROOT = Path(__file__).resolve().parents[1]

UI_PREAMBLE = r"""
const { renderToStaticMarkup: render } = require("react-dom/server");
const React = require("react");
const makeSession = (overrides = {}) => ({
  sessions: [],
  currentSessionId: "s_test",
  turns: [],
  artifactHistory: { weekly_plan: [], outreach_email: [], academic_checklist: [], gpa_diagnostic: [], decision_matrix: [] },
  selectedVersions: {},
  activeArtifactKind: "weekly_plan",
  rightRailMode: "snapshot",
  canvasOpen: false,
  isStreaming: false,
  statusMessage: "",
  error: "",
  memoryChips: [],
  recentChipIds: [],
  memoryWarning: "",
  longTermMemory: { schema_version: 1, enabled: false, revision: 0, facts: [] },
  lastRedaction: null,
  storageWarning: false,
  collaborationMode: "fast",
  pinnedEntities: [],
  keepPins: false,
  activeSkillId: null,
  pendingAttachment: null,
  pendingClarification: undefined,
  clarificationRound: 0,
  resolvedClarificationFields: [],
  academicRevisionMode: "follow_profile",
  creditError: "",
  retryCredit() {},
  recalculateAcademicSnapshot() {},
  selectVersion() {},
  setRightRailMode() {},
  setCanvasOpen() {},
  setActiveArtifactKind() {},
  openArtifactKind() {},
  restoreArtifactVersion() { return { ok: true, version: 3 }; },
  toggleWeeklyTaskDone() {},
  moveWeeklyTaskDayHint() {},
  editOutreachDraft() {},
  saveDecisionWeights() {},
  rememberFact() { return true; },
  updateMemoryFact() { return true; },
  confirmMemoryCandidate() { return true; },
  dismissMemoryCandidate() {},
  removeMemoryFact() { return true; },
  clearLongTermMemory() { return true; },
  setLongTermMemoryEnabled() { return true; },
  dismissChip() {},
  setCollaborationMode() {},
  pinEntity() {},
  unpinEntity() {},
  setKeepPins() {},
  setActiveSkillId() {},
  setPendingAttachment() {},
  confirmAttachment() {},
  syncAttachmentCourses() {},
  submitClarificationAnswers() {},
  editAndResendTurn() {},
  regenerateTurn() {},
  setFeedback() {},
  switchSession() {},
  deleteSession() {},
  resetSession() {},
  sendMessage() {},
  stopStreaming() {},
  launchTask() {},
  requestArtifactRevision() {},
  ...overrides,
});
"""


class FrontendUiV25Tests(unittest.TestCase):
    def node(self, body, *, hooks=False):
        script = NODE_SETUP + (HOOKS if hooks else "") + SETUP + UI_PREAMBLE + "(async()=>{\n" + body
        run = subprocess.run(
            ["node", "-"],
            cwd=ROOT / "frontend",
            input=script + "\n})().catch(e=>{console.error(e);process.exitCode=1});",
            capture_output=True,
            encoding="utf8",
            timeout=90,
        )
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)

    def test_preserved_named_exports_and_decoupled_modules(self):
        self.node(r"""
const workbench = require("./src/components/agent/AgentChatWorkbench");
const canvas = require("./src/components/agent/ArtifactCanvasPanel");
const md = require("./src/components/agent/AgentMarkdown");
const timeline = require("./src/components/agent/ToolStepTimeline");
assert.equal(typeof workbench.AgentChatWorkbench, "function");
assert.equal(typeof canvas.ArtifactCanvasPanel, "function");
assert.equal(typeof md.AgentMarkdown, "function");
assert.equal(typeof md.EvidenceLink, "function");
assert.equal(typeof timeline.ToolStepTimeline, "function");
assert.equal(typeof timeline.CriticReviewCard, "function");
assert.equal(typeof timeline.RedlineAuditBadge, "function");
assert.equal(typeof timeline.formatSafeToolPreview, "function");

// New decoupled Wave 5B-2 modules
for (const [path, symbol] of [
  ["./src/components/agent/AgentEngineModal", "AgentEngineModal"],
  ["./src/components/agent/AgentMessageTurns", "UserTurn"],
  ["./src/components/agent/AgentMessageTurns", "Reply"],
  ["./src/components/agent/AgentMessageTurns", "GuardCard"],
  ["./src/components/agent/AgentMessageTurns", "WelcomeEmptyState"],
  ["./src/components/agent/AgentComposerBar", "AgentComposerBar"],
  ["./src/components/agent/AgentMemoryDrawer", "AgentMemoryDrawer"],
  ["./src/components/agent/AgentTransparencyModal", "AgentTransparencyModal"],
  ["./src/components/agent/EvidenceCitationPopover", "EvidenceCitationPopover"],
  ["./src/components/agent/canvases/WeeklyPlanCanvas", "WeeklyPlanCanvas"],
  ["./src/components/agent/canvases/OutreachCanvas", "OutreachCanvas"],
  ["./src/components/agent/canvases/AcademicChecklistCanvas", "AcademicChecklistCanvas"],
  ["./src/components/agent/canvases/GpaDiagnosticCanvas", "GpaDiagnosticCanvas"],
]) {
  assert.equal(typeof require(path)[symbol], "function", path + "." + symbol);
}
""")

    def test_citation_popover_markdown_safety_and_ask_routing(self):
        self.node(r"""
const { AgentMarkdown } = require("./src/components/agent/AgentMarkdown");
const { EvidenceCitationPopover } = require("./src/components/agent/EvidenceCitationPopover");
const { buildCitationAskTask } = require("./src/components/agent/agentUiTypes");

const verifiedEv = {
  eid: "E1", entity_type: "lab", entity_id: "lab_cv", lab_id: "lab_cv",
  title: "计算机视觉实验室", snippet: "证据摘要内容", matched_excerpt: "原句 <script>alert(1)</script> 命中",
  source_url: "https://cs.suda.edu.cn/lab", confidence_status: "已核实", collected_at: "2026-03-01",
  match_level: "exact", campus: "天赐庄校区",
};
const unverifiedEv = {
  eid: "E2", entity_type: "policy", entity_id: "policy_1",
  title: "待核实通知", snippet: "仅供核对 <img onerror=alert(1)>",
  source_url: "https://cs.suda.edu.cn/draft", confidence_status: "待核实", collected_at: "2026-03-02",
  match_level: "adjacent",
};

const mdHtml = render(React.createElement(AgentMarkdown, {
  text: "参考 [E1]、[E2]、缺失 [E99]、非法 [E0] 与行内代码 `[E1]`。",
  evidence: [verifiedEv, unverifiedEv],
  onCitationAsk() {},
  onOpenResource() {},
}));
assert.match(mdHtml, /aria-haspopup="dialog"/);
assert.match(mdHtml, /aria-expanded="false"/);
assert.match(mdHtml, /未找到本轮依据/);
assert.match(mdHtml, /非法 \[E0\]/);
assert.match(mdHtml, /<code>\[E1\]<\/code>/);
assert.doesNotMatch(mdHtml, /<script>/);

const popVerified = render(React.createElement(EvidenceCitationPopover, {
  item: verifiedEv, popoverId: "pop-1", triggerRef: { current: null }, onClose() {},
  onAsk() {}, onOpenResource() {},
}));
assert.match(popVerified, /role="dialog"/);
assert.match(popVerified, /原文直接命中/);
assert.match(popVerified, /已核实/);
assert.match(popVerified, /匹配原文/);
assert.match(popVerified, /查看核实原文/);
assert.match(popVerified, /target="_blank"/);
assert.match(popVerified, /rel="noopener noreferrer"/);
assert.match(popVerified, /referrer[Pp]olicy="no-referrer"/);
assert.match(popVerified, /查看校本详情/);
assert.match(popVerified, /以此继续追问/);
assert.doesNotMatch(popVerified, /<script>/);

const popUnverified = render(React.createElement(EvidenceCitationPopover, {
  item: unverifiedEv, popoverId: "pop-2", triggerRef: { current: null }, onClose() {},
}));
assert.match(popUnverified, /邻近方向扩展/);
assert.match(popUnverified, /待核实/);
assert.match(popUnverified, /证据摘要/);
assert.doesNotMatch(popUnverified, /查看核实原文|href="https:/);
assert.doesNotMatch(popUnverified, /<img/);

// Controlled citation follow-up: pin verified lab, never force-cast unsupported entity types like company/grad.
const labTask = buildCitationAskTask(verifiedEv);
assert.equal(labTask.collaboration_mode, "deep_multi_agent");
assert.deepEqual(labTask.pinned_entities, [{ entity_type: "lab", entity_id: "lab_cv", title: "计算机视觉实验室" }]);
const companyTask = buildCitationAskTask({ ...verifiedEv, entity_type: "company", entity_id: "c_1", title: "苏州某科技企业" });
assert.equal(companyTask.collaboration_mode, "deep_multi_agent");
assert.deepEqual(companyTask.pinned_entities, []);
assert.match(companyTask.message, /苏州某科技企业/);
""")

    def test_timeline_plan_checklist_whitelist_and_critic_semantic_status(self):
        self.node(r"""
const { ToolStepTimeline, CriticReviewCard, RedlineAuditBadge, formatSafeToolPreview } = require("./src/components/agent/ToolStepTimeline");
const secret = "SECRET_SENTINEL_20240000_RAW_ARG";
const turn = {
  id: 2, role: "assistant", content: "已完成规划 [E1]。",
  planSteps: [
    { step_id: "plan_context", state: "completed", label: "整理上下文", detail: "已装载学业画像", elapsed_ms: 12 },
    { step_id: "scout_retrieve", state: "completed", label: "校本查证", detail: "命中 3 条依据", elapsed_ms: 85 },
    { step_id: "strategist_reason", state: "running", label: "参谋推理", detail: "生成周计划" },
    { step_id: "deliver_canvas", state: "pending", label: "画布交付" },
    { step_id: "critic_audit", state: "skipped", label: "审校复核" },
  ],
  steps: [
    { step_index: 1, tool_call_id: "c1", tool_name: "search_suda_labs", status: "ok", latency_ms: 40, hit_count: 2,
      arguments: { query: secret, top_k: 3, campus: "未来校区" }, summary: "命中 2 条" },
    { step_index: 2, tool_call_id: "c2", tool_name: "evaluate_gpa_and_eligibility", status: "ok", latency_ms: 10, hit_count: 1,
      arguments: { current_gpa: 3.987, target_gpa: 4.0, advisor_notes: secret }, summary: "v1 · 已测算" },
    { step_index: 3, tool_call_id: "c3", tool_name: "draft_outreach_email", status: "ok", latency_ms: 15, hit_count: 1,
      arguments: { subject: secret, body: secret }, summary: "v1 · 草稿" },
    { step_index: 4, tool_call_id: "c4", tool_name: "request_student_clarification", status: "ok", latency_ms: 5, hit_count: 0,
      arguments: { title: secret }, summary: "待确认" },
    { step_index: 5, tool_call_id: "c5", tool_name: "build_decision_matrix", status: "ok", latency_ms: 8, hit_count: 1,
      arguments: { decision_question: secret }, summary: "v1 · 矩阵" },
  ],
  sources: [{ eid: "E1", title: "学院", url: "https://www.suda.edu.cn/", status: "已核实", collected_at: "2026-01-01" }],
  evidence: [{ eid: "E1", entity_type: "policy", entity_id: "p1", title: "学院", snippet: "摘要", source_url: "https://www.suda.edu.cn/", confidence_status: "已核实", collected_at: "2026-01-01" }],
  notices: [], suggestions: [],
  audit: { status: "passed", notices: [], guardrail_passed: true, checked_evidence_count: 1, latency_ms: 4 },
  criticReview: { status: "passed", semantic_status: "not_required", deterministic_checks: ["引用核验"], notes: [], latency_ms: 12 },
};

const html = render(React.createElement(ToolStepTimeline, { turn, context: { collaboration_mode: "deep_multi_agent" }, live: false }));
assert.match(html, /实时执行计划/);
assert.match(html, /规划/);
assert.match(html, /查证/);
assert.match(html, /分析与查证过程/);
assert.match(html, /top_k=3/);
assert.match(html, /已提供必要计算参数/);
assert.match(html, /生成待确认草稿/);
assert.doesNotMatch(html, /SECRET_SENTINEL_20240000_RAW_ARG|3\.987/);
assert.equal(formatSafeToolPreview("request_student_clarification", { title: secret }), "");
assert.equal(formatSafeToolPreview("build_decision_matrix", { title: secret }), "");

// CriticReviewCard structured semantic_status + legacy regex fallback
const timeoutCard = render(React.createElement(CriticReviewCard, {
  review: { status: "caution", semantic_status: "timeout", deterministic_checks: ["红线核验"], notes: ["保留规则结论"], latency_ms: 3000 },
}));
assert.match(timeoutCard, /语义复核超时/);
assert.match(timeoutCard, /data-passed="false"/);

const completedCard = render(React.createElement(CriticReviewCard, {
  review: { status: "passed", semantic_status: "completed", deterministic_checks: ["红线核验"], notes: [], latency_ms: 120 },
}));
assert.match(completedCard, /确定性规则与语义复核已通过/);
assert.match(completedCard, /data-passed="true"/);

const legacyTimeout = render(React.createElement(CriticReviewCard, {
  review: { status: "passed", deterministic_checks: ["红线核验"], notes: ["语义复核未完成"], latency_ms: 50 },
}));
assert.match(legacyTimeout, /自动语义复核未完成/);
assert.match(legacyTimeout, /data-passed="false"/);

// RedlineAuditBadge honest copy
const badge = render(React.createElement(RedlineAuditBadge, { audit: turn.audit, notices: [], sourceCount: 2 }));
assert.match(badge, /本轮规则核验未发现异常/);
assert.doesNotMatch(badge, /0 隐私\/薪资外泄/);
""")

    def test_workbench_memory_drawer_candidates_and_transparency(self):
        self.node(r"""
const { AgentChatWorkbench } = require("./src/components/agent/AgentChatWorkbench");
const { AgentMemoryDrawer } = require("./src/components/agent/AgentMemoryDrawer");
const { AgentTransparencyModal, DEMO_SCENARIOS } = require("./src/components/agent/AgentTransparencyModal");
const { AgentWorkspaceShell } = require("./src/components/agent/AgentWorkspaceShell");

const session = makeSession({
  longTermMemory: {
    schema_version: 1, enabled: true, revision: 2,
    facts: [{ id: "m_1", category: "academic", text: "目标 GPA 3.65", enabled: true, source: "confirmed_candidate",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
  },
  memoryWarning: "其他标签页已更改记忆，已刷新，请重新确认。",
  turns: [
    { id: 1, role: "user", content: "我目标 GPA 是 3.65", steps: [], sources: [], evidence: [], notices: [], suggestions: [] },
    { id: 2, role: "assistant", content: "已为你规划。", steps: [], sources: [], evidence: [], notices: [], suggestions: [],
      memoryCandidates: [{ category: "academic", text: "目标 GPA 3.65", canonical: { key: "target_gpa", value: 3.65 } }] },
  ],
});

const wbHtml = render(React.createElement(AgentChatWorkbench, {
  profile: { major: "ai_2025", grade: 2, competition: false, goals: [] },
  courses: [], completed: [], onProfile() {}, session,
}));
assert.match(wbHtml, /学业记忆/);
assert.match(wbHtml, /记住：<b>目标 GPA 3\.65<\/b>/);
assert.match(wbHtml, />记住<\/button>/);
assert.match(wbHtml, />忽略<\/button>/);

const drawerHtml = render(React.createElement(AgentMemoryDrawer, { open: true, session, onClose() {} }));
assert.match(drawerHtml, /长期记忆仅在本机持久保存。启用后，经过确认的必要事实会随本轮请求发送至当前选择的模型服务。可随时关闭或删除。/);
assert.match(drawerHtml, /目标 GPA 3\.65/);
assert.match(drawerHtml, /清空全部记忆/);
assert.match(drawerHtml, /其他标签页已更改记忆/);

const shellHtml = render(React.createElement(AgentWorkspaceShell));
assert.match(shellHtml, /透明舱/);

const transHtml = render(React.createElement(AgentTransparencyModal, { open: true, session, onClose() {} }));
assert.match(transHtml, /61 份数据及索引 JSON/);
assert.match(transHtml, /2,695 条检索文档/);
assert.match(transHtml, /11 项原生工具/);
assert.match(transHtml, /一、已支持能力/);
assert.match(transHtml, /二、当前服务配置/);
assert.match(transHtml, /三、本轮实际执行/);
assert.match(transHtml, /search_suda_labs/);
assert.match(transHtml, /request_student_clarification/);
assert.match(transHtml, /build_decision_matrix/);
assert.equal(DEMO_SCENARIOS.length, 3);
for (const sc of DEMO_SCENARIOS) {
  assert.ok(sc.task.message.includes("演示"));
  assert.ok(Array.isArray(sc.task.pinned_entities));
}
""")

    def test_canvas_diff_restore_pinpoints_gpa_slider_and_attachment(self):
        self.node(r"""
const { ArtifactCanvasPanel } = require("./src/components/agent/ArtifactCanvasPanel");
const { ArtifactDiffView } = require("./src/components/agent/ArtifactDiffView");
const { GpaDiagnosticCanvas, computeHypotheticalGpa } = require("./src/components/agent/canvases/GpaDiagnosticCanvas");
const { OutreachCanvas } = require("./src/components/agent/canvases/OutreachCanvas");
const { AcademicChecklistCanvas } = require("./src/components/agent/canvases/AcademicChecklistCanvas");
const { DecisionMatrixPanel } = require("./src/components/agent/DecisionMatrixPanel");
const { LocalAttachmentDialog } = require("./src/components/agent/LocalAttachmentDialog");
const { sudaGpaFromScore, evaluateGpaAndEligibility } = require("./src/lib/core/gpaEligibility");

const weeklyV1 = {
  artifact_id: "wp_1", kind: "weekly_plan", title: "学习周计划", version: 1, summary: "初稿",
  updated_at: "2026-01-01T00:00:00Z", revision_note: "初稿", evidence_ids: [], source_urls: [],
  data: { weekly_hours: 1, total_minutes: 60, focus_summary: "入门", tasks: [{ title: "阅读论文", category: "科研", minutes: 60, day_hint: "周一", deliverable: "笔记" }] },
};
const weeklyV4 = {
  ...weeklyV1, version: 4, revision_note: "扩充时间",
  data: { weekly_hours: 4, total_minutes: 240, focus_summary: "冲刺", tasks: [{ title: "阅读论文", category: "科研", minutes: 240, day_hint: "周三", deliverable: "笔记" }] },
};

// Arbitrary non-adjacent & reverse Diff
const diffForward = render(React.createElement(ArtifactDiffView, { stack: [weeklyV1, weeklyV4], version: 4, baseVersion: 1 }));
assert.match(diffForward, /基线版本/);
assert.match(diffForward, /比较版本/);
assert.match(diffForward, /⇄/);
assert.match(diffForward, /v1 → v4/);
assert.match(diffForward, /\+180 分钟/);

const diffReverse = render(React.createElement(ArtifactDiffView, { stack: [weeklyV1, weeklyV4], version: 1, baseVersion: 4 }));
assert.match(diffReverse, /v4 → v1/);
assert.match(diffReverse, /-180 分钟/);

// ArtifactCanvasPanel historical checkpoint restore + "最近 12 个版本" + weekly pinpoint controls
const histSession = makeSession({
  canvasOpen: true, rightRailMode: "canvas", activeArtifactKind: "weekly_plan",
  artifactHistory: { weekly_plan: [weeklyV1, weeklyV4], outreach_email: [], academic_checklist: [], gpa_diagnostic: [], decision_matrix: [] },
  selectedVersions: { weekly_plan: 1 },
});
const histHtml = render(React.createElement(ArtifactCanvasPanel, {
  session: histSession, major: "cs_2025", completed: [], courses: [], toggleCourse() {}, openCourses() {},
}));
assert.match(histHtml, /最近 12 个版本/);
assert.match(histHtml, /恢复此版为最新副本/);
assert.match(histHtml, /版本对比 Diff/);

const latestSession = makeSession({
  ...histSession, selectedVersions: { weekly_plan: 4 },
});
const latestHtml = render(React.createElement(ArtifactCanvasPanel, {
  session: latestSession, major: "cs_2025", completed: [], courses: [], toggleCourse() {}, openCourses() {},
}));
assert.match(latestHtml, /拆分更细/);
assert.match(latestHtml, /换轻松任务/);
assert.match(latestHtml, /移到周末/);

// Outreach pinpoint shortcuts
const outreachHtml = render(React.createElement(OutreachCanvas, {
  session: latestSession, readOnly: false,
  item: { artifact_id: "oe_1", kind: "outreach_email", title: "套磁", version: 1, summary: "", updated_at: "", revision_note: "", evidence_ids: [], source_urls: [],
    data: { advisor_name: "李教授", lab_name: "视觉组", recipient_email: "请以学院官网公开邮箱为准", subject: "主题", body: "正文", prep_checklist: ["准备简历"] } },
}));
assert.match(outreachHtml, /压至 250 字精炼版/);
assert.match(outreachHtml, /强化科研匹配段/);
assert.match(outreachHtml, /附英文版本/);

// AcademicChecklistCanvas restored snapshot banner
const snapHtml = render(React.createElement(AcademicChecklistCanvas, {
  session: makeSession({ academicRevisionMode: "restored_snapshot" }), readOnly: false,
  major: "cs_2025", completed: [], courses: [], toggleCourse() {}, openCourses() {},
  item: { artifact_id: "ac_1", kind: "academic_checklist", title: "学分单", version: 3, summary: "", updated_at: "", revision_note: "恢复自 v1",
    evidence_ids: [], source_urls: [], academicRevisionMode: "restored_snapshot",
    data: { major_id: "cs_2025", completed_credits: 0, total_credits_required: 160, remaining_credits: 160, completion_pct: 0, completed_course_ids: [], module_gaps: [], pending_core_courses: [], blocked_courses: [] } },
}));
assert.match(snapHtml, /此版本使用历史课程快照/);
assert.match(snapHtml, /按当前已修课程重新计算/);

// DecisionMatrixPanel pinpoint buttons
const matrixHtml = render(React.createElement(DecisionMatrixPanel, {
  session: latestSession, readOnly: false,
  item: { artifact_id: "dm_1", kind: "decision_matrix", title: "矩阵", version: 1, summary: "", updated_at: "", revision_note: "", evidence_ids: [], source_urls: [],
    data: {
      decision_question: "方向比较",
      criteria: [{ key: "time", label: "时间", weight: 3 }, { key: "fit", label: "契合", weight: 2 }],
      options: [
        { name: "保研", tagline: "稳健", fit_for: "绩点高", scores: { time: 4, fit: 5 }, pros: ["稳"], cons: ["难"], risks: ["波动"], evidence_ids: [] },
        { name: "考研", tagline: "冲刺", fit_for: "目标强", scores: { time: 3, fit: 4 }, pros: ["灵活"], cons: ["备考长"], risks: ["复试"], evidence_ids: [] },
      ],
    } },
}));
assert.match(matrixHtml, /补充对比维度/);
assert.match(matrixHtml, /新增备选方案/);

// GpaDiagnosticCanvas slider math + honest copy
const evalRes = evaluateGpaAndEligibility({ current_gpa: 3.4, completed_gpa_credits: 45, remaining_gpa_credits: 40, target_gpa: 3.65 }, 2, 4);
const gpaHtml = render(React.createElement(GpaDiagnosticCanvas, {
  session: latestSession, readOnly: false,
  item: { artifact_id: "gp_1", kind: "gpa_diagnostic", title: "GPA 诊断", version: 1, summary: "测算完成", updated_at: "", revision_note: "",
    evidence_ids: [], source_urls: [], data: { ...evalRes, advisor_notes: "稳步提升", priority_actions: ["攻克核心课"] } },
}));
assert.match(gpaHtml, /假设推演滑块/);
assert.match(gpaHtml, /假设剩余计绩课程均取得/);
assert.match(gpaHtml, /min="75".*max="98"/);
for (const score of [75, 85, 90, 95, 98]) {
  const sim = computeHypotheticalGpa(3.4, 45, 40, score);
  const expected = Math.round(((3.4 * 45 + sudaGpaFromScore(score) * 40) / 85 + Number.EPSILON) * 100) / 100;
  assert.equal(sim.projectedGpa, expected);
}

// LocalAttachmentDialog drag-and-drop dropzone
const attachHtml = render(React.createElement(LocalAttachmentDialog, { session: latestSession, courses: [], close() {} }));
assert.match(attachHtml, /aw-dropzone/);
assert.match(attachHtml, /拖入此处/);
assert.match(attachHtml, /课程代码/);
""")

    def test_move_weekly_task_day_hint_local_action(self):
        self.node(r"""
const { api } = require("./src/lib/api");
const { useAgentSession } = require("./src/lib/state/useAgentSession");
const renderHook = renderer(() => useAgentSession({ major: req.major_id, grade: 2, goals: [] }, []));
api.agentStream = async function*() {
  yield { type: "artifact_upsert", payload: { artifact: { artifact_id: "wp_local", kind: "weekly_plan", version: 1, title: "周计划", summary: "", updated_at: "", revision_note: "", evidence_ids: [], source_urls: [], data: { ...weekly, total_minutes: 60 } } } };
  yield { type: "done", payload: { reply: "完成" } };
};
renderHook();
await renderHook().sendMessage("生成计划");
renderHook().moveWeeklyTaskDayHint("wp_local", 0, "周末");
const latest = renderHook().artifactHistory.weekly_plan.at(-1);
assert.equal(latest.version, 1);
assert.equal(latest.data.tasks[0].day_hint, "周末");
assert.match(latest.data.markdown, /周末/);
""", hooks=True)

    def test_wave5b2_line_and_fanout_budgets(self):
        ts_graph, ts_layers = collect_frontend_graph(ROOT)
        wb_lines = len((ROOT / "frontend/src/components/agent/AgentChatWorkbench.tsx").read_text(encoding="utf-8").splitlines())
        cv_lines = len((ROOT / "frontend/src/components/agent/ArtifactCanvasPanel.tsx").read_text(encoding="utf-8").splitlines())
        wb_fanout = len(ts_graph["components/agent/AgentChatWorkbench"])
        cv_fanout = len(ts_graph["components/agent/ArtifactCanvasPanel"])

        self.assertLessEqual(wb_lines, 280, f"AgentChatWorkbench.tsx has {wb_lines} lines (> 280)")
        self.assertLessEqual(wb_fanout, 12, f"AgentChatWorkbench.tsx has fan-out {wb_fanout} (> 12)")
        self.assertLessEqual(cv_lines, 180, f"ArtifactCanvasPanel.tsx has {cv_lines} lines (> 180)")
        self.assertLessEqual(cv_fanout, 10, f"ArtifactCanvasPanel.tsx has fan-out {cv_fanout} (> 10)")

        for mod in [
            "components/agent/AgentEngineModal",
            "components/agent/AgentMessageTurns",
            "components/agent/AgentComposerBar",
            "components/agent/AgentMemoryDrawer",
            "components/agent/AgentTransparencyModal",
            "components/agent/EvidenceCitationPopover",
            "components/agent/canvases/WeeklyPlanCanvas",
            "components/agent/canvases/OutreachCanvas",
            "components/agent/canvases/AcademicChecklistCanvas",
            "components/agent/canvases/GpaDiagnosticCanvas",
        ]:
            self.assertEqual(ts_layers.get(mod), "L5_UI", f"{mod} not in L5_UI")

        # Zero dangerouslySetInnerHTML across agent components
        for tsx in (ROOT / "frontend/src/components/agent").rglob("*.tsx"):
            self.assertNotIn("dangerouslySetInnerHTML", tsx.read_text(encoding="utf-8"), str(tsx))

        # Proactive calendar mission uses launchTask + buildCalendarTask
        rsp_src = (ROOT / "frontend/src/components/agent/RightSnapshotPanel.tsx").read_text(encoding="utf-8")
        self.assertIn("buildCalendarTask", rsp_src)
        self.assertIn("session.launchTask", rsp_src)

    def test_wave5c_ui_css_portal_citations_and_boundary_regressions(self):
        # P0-2 & P2-4 CSS contracts
        css = (ROOT / "frontend/src/app/styles/agent-v22.css").read_text(encoding="utf-8")
        self.assertIn("@keyframes aw-msg-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }", css)
        self.assertIn("@keyframes aw-scroll-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }", css)
        self.assertIn("@keyframes aw-rail-in { from { opacity: 0.4; transform: translateX(18px); } to { opacity: 1; transform: none; } }", css)
        self.assertIn(".aw-cite-popover", css)
        self.assertIn("body:has(.aw-cite-popover)", css)
        self.assertIn(".aw-transparency button:disabled", css)
        self.assertIn(".aw-memory-drawer [role=\"alert\"]", css)

        # P0-2, P1-1, P1-2, P1-4, P1-11 source contracts
        pop_src = (ROOT / "frontend/src/components/agent/EvidenceCitationPopover.tsx").read_text(encoding="utf-8")
        self.assertIn("createPortal", pop_src)
        self.assertIn('addEventListener("keydown", handleKeyDown, true)', pop_src)
        self.assertIn('addEventListener("pointerdown", handlePointerDown)', pop_src)

        panel_src = (ROOT / "frontend/src/components/agent/ArtifactCanvasPanel.tsx").read_text(encoding="utf-8")
        self.assertIn("[canvasOpen, setRightRailMode]", panel_src)
        actions_src = (ROOT / "frontend/src/lib/state/useArtifactActions.ts").read_text(encoding="utf-8")
        self.assertNotIn('setCanvasOpen: (open: boolean) => setRightRailMode', actions_src)

        turns_src = (ROOT / "frontend/src/components/agent/AgentMessageTurns.tsx").read_text(encoding="utf-8")
        self.assertIn("session.editAndResendTurn(turn.id, draft)", turns_src)
        self.assertIn("setDraft(undefined)", turns_src)

        rsp_src = (ROOT / "frontend/src/components/agent/RightSnapshotPanel.tsx").read_text(encoding="utf-8")
        self.assertIn('matchMedia?.("(max-width: 1180px)").matches', rsp_src)
        trans_src = (ROOT / "frontend/src/components/agent/AgentTransparencyModal.tsx").read_text(encoding="utf-8")
        self.assertIn('api.agentStatus(true)', trans_src)
        self.assertIn('matchMedia?.("(max-width: 1180px)").matches', trans_src)

        # Runtime SSR & component regressions (P1-3, P1-8, P1-9, P1-10, P2-1, P2-4, P2-5)
        self.node(r"""
const { AgentMarkdown, EvidenceLink } = require("./src/components/agent/AgentMarkdown");
const { GpaDiagnosticCanvas, computeHypotheticalGpa } = require("./src/components/agent/canvases/GpaDiagnosticCanvas");
const { AcademicChecklistCanvas } = require("./src/components/agent/canvases/AcademicChecklistCanvas");
const { WeeklyPlanCanvas } = require("./src/components/agent/canvases/WeeklyPlanCanvas");
const { OutreachCanvas } = require("./src/components/agent/canvases/OutreachCanvas");
const { DecisionMatrixPanel } = require("./src/components/agent/DecisionMatrixPanel");
const { RightSnapshotPanel } = require("./src/components/agent/RightSnapshotPanel");
const { Reply } = require("./src/components/agent/AgentMessageTurns");
const { AgentTransparencyModal } = require("./src/components/agent/AgentTransparencyModal");
const { LocalAttachmentDialog } = require("./src/components/agent/LocalAttachmentDialog");
const { ArtifactDiffView } = require("./src/components/agent/ArtifactDiffView");
const { evaluateGpaAndEligibility } = require("./src/lib/core/gpaEligibility");

// P1-3: Two bold [E1] citations in the same paragraph receive distinct citeKeys
const ev1 = {
  eid: "E1", entity_type: "policy", entity_id: "pol_1", title: "苏大推免细则",
  snippet: "首修绩点要求", source_url: "https://www.suda.edu.cn/pol",
  confidence_status: "已核实", collected_at: "2026-03-01", match_level: "exact",
};
const react = require("react");
const origUseState = react.useState;
const origUseEffect = react.useEffect;
react.useState = (init) => [typeof init === "function" ? init() : init, () => {}];
react.useEffect = () => {};
const tree = AgentMarkdown({ text: "**要点一[E1]** 与 **要点二[E1]**", evidence: [ev1] });
react.useState = origUseState;
react.useEffect = origUseEffect;
const citeKeys = [];
const walk = (node) => {
  if (!node) return;
  if (Array.isArray(node)) { node.forEach(walk); return; }
  if (typeof node === "object") {
    if (node.type === EvidenceLink && node.props?.citeKey) citeKeys.push(node.props.citeKey);
    if (node.props?.children) walk(node.props.children);
  }
};
walk(tree);
assert.equal(citeKeys.length, 2);
assert.notEqual(citeKeys[0], citeKeys[1]);

// P1-9: GpaDiagnosticCanvas & AcademicChecklistCanvas resolve advisor_notes [E1] citations
const evalBoundary = evaluateGpaAndEligibility({
  current_gpa: 3.41, completed_gpa_credits: 45, remaining_gpa_credits: 40, target_gpa: 3.60,
}, 2, 4);
const gpaArtifact = {
  artifact_id: "gp_cite", kind: "gpa_diagnostic", title: "GPA 诊断", version: 1, summary: "测算完成",
  updated_at: "2026-01-01T00:00:00Z", revision_note: "", evidence_ids: ["E1"], source_urls: [ev1.source_url],
  data: { ...evalBoundary, advisor_notes: "请核对推免口径 [E1]。", priority_actions: [] },
};
const turnWithEv = {
  id: 2, role: "assistant", content: "已完成测算 [E1]。",
  steps: [], sources: [], evidence: [ev1], notices: [], suggestions: [],
  artifactRefs: [{ kind: "gpa_diagnostic", artifact_id: "gp_cite", version: 1 }],
};
const gpaCiteHtml = render(React.createElement(GpaDiagnosticCanvas, {
  session: makeSession({ turns: [turnWithEv] }), readOnly: false, item: gpaArtifact,
}));
assert.match(gpaCiteHtml, /aria-haspopup="dialog"/);
assert.doesNotMatch(gpaCiteHtml, /未找到本轮依据/);

// P2-1: Boundary rounding consistency (3.41, 45, 40, target 3.60, score 90 -> 3.5994... rounds to 3.60)
const sim90 = computeHypotheticalGpa(3.41, 45, 40, 90);
assert.equal(sim90.projectedGpa, 3.60);
assert(sim90.projectedRaw < 3.60);
assert.match(gpaCiteHtml, /略低于目标（差 &lt;0\.01）/);
assert.doesNotMatch(gpaCiteHtml, /达到目标 GPA|距目标差 0\.00/);

// AcademicChecklistCanvas fallback via citationSources
const checklistArtifact = {
  artifact_id: "ac_cite", kind: "academic_checklist", title: "学分单", version: 1, summary: "",
  updated_at: "2026-01-01T00:00:00Z", revision_note: "", evidence_ids: ["E1"], source_urls: [ev1.source_url],
  citationSources: [{ eid: "E1", title: ev1.title, url: ev1.source_url, status: "已核实", collected_at: "2026-03-01" }],
  data: { major_id: "ai_2025", completed_credits: 0, total_credits_required: 159, remaining_credits: 159, completion_pct: 0,
    completed_course_ids: [], module_gaps: [], pending_core_courses: [], blocked_courses: [], advisor_notes: "参考培养方案 [E1]。", priority_actions: [] },
};
const acCiteHtml = render(React.createElement(AcademicChecklistCanvas, {
  session: makeSession(), readOnly: false, major: "ai_2025", completed: [], courses: [],
  toggleCourse() {}, openCourses() {}, item: checklistArtifact,
}));
assert.match(acCiteHtml, /aria-haspopup="dialog"/);
assert.doesNotMatch(acCiteHtml, /未找到本轮依据/);

// P1-8: Canvas pinpoint buttons, workshop cards, and EvidenceActionCards disabled when pendingClarification is set
const clarifySession = makeSession({
  pendingClarification: { id: 9, role: "assistant", content: "", waitingForInput: true, steps: [], sources: [], evidence: [], notices: [], suggestions: [] },
});
const weeklyHtml = render(React.createElement(WeeklyPlanCanvas, {
  session: clarifySession, readOnly: false,
  item: { artifact_id: "wp_c", kind: "weekly_plan", title: "周计划", version: 1, summary: "", updated_at: "", revision_note: "",
    evidence_ids: [], source_urls: [], data: { total_minutes: 60, tasks: [{ title: "任务1", minutes: 60, category: "学业", day_hint: "周一", deliverable: "d" }] } },
}));
assert.match(weeklyHtml, /disabled=""[^>]*><svg[^>]*>[\s\S]*?<\/svg>拆分更细/);
const outreachDisabledHtml = render(React.createElement(OutreachCanvas, {
  session: clarifySession, readOnly: false,
  item: { artifact_id: "oe_c", kind: "outreach_email", title: "套磁", version: 1, summary: "", updated_at: "", revision_note: "",
    evidence_ids: [], source_urls: [], data: { subject: "s", body: "b", prep_checklist: [] } },
}));
assert.match(outreachDisabledHtml, /disabled=""[^>]*>压至 250 字精炼版/);
const matrixDisabledHtml = render(React.createElement(DecisionMatrixPanel, {
  session: clarifySession, readOnly: false,
  item: { artifact_id: "dm_c", kind: "decision_matrix", title: "矩阵", version: 1, summary: "", updated_at: "", revision_note: "",
    evidence_ids: [], source_urls: [], data: { decision_question: "q",
      criteria: [{ key: "a", label: "A", weight: 3 }, { key: "b", label: "B", weight: 2 }],
      options: [
        { name: "甲", tagline: "", fit_for: "", scores: { a: 4, b: 5 }, pros: [], cons: [], risks: [], evidence_ids: [] },
        { name: "乙", tagline: "", fit_for: "", scores: { a: 3, b: 4 }, pros: [], cons: [], risks: [], evidence_ids: [] },
      ] } },
}));
assert.match(matrixDisabledHtml, /disabled=""[^>]*><svg[^>]*>[\s\S]*?<\/svg>补充对比维度/);
const snapDisabledHtml = render(React.createElement(RightSnapshotPanel, {
  profile: { major: "ai_2025", grade: 2, competition: false, goals: [] }, majorName: "人工智能",
  completed: [], session: clarifySession, onAsk() {}, onOpenResource() {},
}));
assert.match(snapDisabledHtml, /class="aw-workshop-card"[^>]*disabled=""/);
const replyDisabledHtml = render(React.createElement(Reply, {
  turn: { id: 4, role: "assistant", content: "看课题组 [E1]", steps: [], sources: [],
    evidence: [{ ...ev1, entity_type: "lab", lab_id: "lab_1", advisor_name: "李教授" }],
    notices: [], suggestions: ["追问1"] },
  session: clarifySession, context: undefined, live: false, status: "", busy: false,
  onAsk() {}, onOpenResource() {},
}));
assert.match(replyDisabledHtml, /class="aw-ev-btn aw-ev-btn-primary" disabled=""/);

// P1-10: AgentTransparencyModal separates Section II (live config) from Section III (lastAssistant.mode)
const { saveSessionLlmConfig, clearSessionLlmConfig } = require("./src/lib/llmClient");
global.window = global.window || {};
global.window.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
saveSessionLlmConfig({
  enabled: true, agentMode: "direct_api", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", apiKey: "sk-123",
});
const transSplitHtml = render(React.createElement(AgentTransparencyModal, {
  open: true, onClose() {},
  session: makeSession({
    turns: [{ id: 2, role: "assistant", content: "离线结果", mode: "offline_hybrid", steps: [], sources: [], evidence: [], notices: [], suggestions: [] }],
  }),
}));
clearSessionLlmConfig();
const sec2Idx = transSplitHtml.indexOf("二、当前服务配置");
const sec3Idx = transSplitHtml.indexOf("三、本轮实际执行");
assert(sec2Idx > 0 && sec3Idx > sec2Idx);
assert.match(transSplitHtml.slice(sec2Idx, sec3Idx), /自定义 API/);
assert.match(transSplitHtml.slice(sec3Idx), /离线检索兜底/);

// P2-4: Reopening LocalAttachmentDialog preserves amber .aw-preview-warnings styling
const reopenHtml = render(React.createElement(LocalAttachmentDialog, {
  session: makeSession({
    pendingAttachment: {
      summary: { doc_type: "transcript", course_count: 2, matched_course_ids: [], estimated_credits: 6, estimated_gpa: 3.5, skills: [], project_domains: [], redacted_count: 0, confirmed_by_user: true },
      previewNotes: ["识别 2 门课", "部分课程代码未收录于本专业目录，已按课程名称核对并计入估算。"],
      warnings: ["部分课程代码未收录于本专业目录，已按课程名称核对并计入估算。"],
      matchedCourseNames: [], confirmed: true,
    },
  }),
  courses: [], close() {},
}));
assert.match(reopenHtml, /class="aw-preview-warnings"/);

// P2-5: ArtifactDiffView handles 12-version eviction without throwing on stale baseVersion
const evictedStack = Array.from({ length: 12 }, (_, idx) => ({
  artifact_id: "wp_ev", kind: "weekly_plan", title: "周计划", version: idx + 2, summary: "",
  updated_at: "", revision_note: "v" + (idx + 2), evidence_ids: [], source_urls: [],
  data: { weekly_hours: idx + 2, total_minutes: (idx + 2) * 60, focus_summary: "", tasks: [{ title: "任务", minutes: (idx + 2) * 60, category: "学业", day_hint: "周一", deliverable: "d" }] },
}));
const evictedHtml = render(React.createElement(ArtifactDiffView, { stack: evictedStack, version: 13, baseVersion: 1 }));
assert.doesNotMatch(evictedHtml, /指定的画布版本不存在/);
assert.match(evictedHtml, /v12 → v13/);
""")


if __name__ == "__main__":
    unittest.main()
