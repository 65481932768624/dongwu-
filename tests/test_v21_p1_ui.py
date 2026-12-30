"""v21.0 Wave 2 (P1-B) Frontend UI regression suite.

Exercises all Wave 2 React components directly in Node (TSX compiler + React renderer + SSR):
1. DynamicGuideBar & DynamicChipsPanel (1s locator, 4y/5y grades, verified vs unverified major,
   official_major_track vs research_interest separation, guide_mode toggle, skip controls)
2. ActiveConstraintsBar (campus/query_term/excluded_term/weekly_hours chips + removal + memory updates)
3. ActionArtifactCards across all 6 versioned proposals:
   - weekly_plan (360min conservation rebalance, overwrite confirm guard, storage failure retry)
   - outreach_email (verified lab_id, "老师" salutation, placeholder highlight, no auto-send, draftLabEmail)
   - credit_checklist (never assumes completion, course checkboxes, evaluateAcademic recalc)
   - compare_add + idempotent useComparePool (add/exists never un-toggles, full -> replaceAt 0/1)
   - competition_ics (RFC 5545 .ics download trigger + official notice disclaimer)
   - tool_shortcut (whitelist enforcement blocking external/fake/traversal targets)
4. LlmEngineBar honest three-state tags + GitHub Pages disclosure (preserving legacy contracts)
   and AgentTracePanel registered plugin contracts (8 tools + 6 actions)
5. CounselorDashboardView role demo gate (SUDA-COUNSELOR-DEMO) + prerequisite_bottlenecks
   + campus_research_gaps + governance_spec.
"""
from __future__ import annotations

import json
import subprocess
import unittest

from scripts.build_rag_index import ROOT

if __package__:
    from .test_v4_full_platform import NODE_SETUP
    from .test_v7_platform import HOOKS
else:
    from test_v4_full_platform import NODE_SETUP
    from test_v7_platform import HOOKS


class V21P1UiTests(unittest.TestCase):
    def run_ui(self, body: str, fixture=None):
        script = (
            "const fixture = " + json.dumps(fixture, ensure_ascii=False) + ";\n"
            + NODE_SETUP
            + HOOKS
            + r"""
react.useLayoutEffect = react.useEffect;
window.location = { hostname: "example.test" };
window.setTimeout = setTimeout;
window.clearTimeout = clearTimeout;
window.sessionStorage = {
  _map: new Map(),
  getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
  setItem(k, v) { this._map.set(k, String(v)); },
  removeItem(k) { this._map.delete(k); },
};
global.sessionStorage = window.sessionStorage;
global.CustomEvent = class CustomEvent extends Event {
  constructor(type, init = {}) { super(type); this.detail = init.detail; }
};
const tick = () => new Promise(r => setImmediate(r));
global.fetch = async url => new Response(fs.readFileSync("public" + url.split("?")[0]));
function allNodes(tree, predicate, out = []) {
  if (!tree) return out;
  if (Array.isArray(tree)) { for (const c of tree) allNodes(c, predicate, out); return out; }
  if (typeof tree !== "object") return out;
  if (predicate(tree)) out.push(tree);
  if (tree.props?.children) allNodes(tree.props.children, predicate, out);
  return out;
}
function textOf(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && node.props) return textOf(node.props.children);
  return "";
}
(async () => {
"""
            + body
            + "\n})().catch(e => { console.error(e); process.exitCode = 1; });"
        )
        run = subprocess.run(
            ["node", "-"],
            input=script,
            cwd=ROOT / "frontend",
            capture_output=True,
            encoding="utf8",
            timeout=90,
        )
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)
        return run.stdout

    def test_dynamic_guide_bar_and_active_constraints_bar(self):
        self.run_ui(
            r"""
const { renderToStaticMarkup: html } = require("react-dom/server");
const { createElement: h } = react;
const workspace = require("./src/lib/workspace");
const { getMajorGuide } = require("./src/lib/static/dynamicGuide");
const { DynamicGuideBar, DynamicChipsPanel } = require("./src/components/advisor/DynamicGuideBar");
const {
  ActiveConstraintsBar,
  removeConstraintFromMemory,
  clearAllConstraintsFromMemory,
} = require("./src/components/advisor/ActiveConstraintsBar");

workspace.useRemote = key => ({
  data: key === "majors-catalog" ? snapshot.majors_catalog : undefined,
});

// 1. Verified major (cs_2025, 4-year)
const csGuide = await getMajorGuide("cs_2025", 1);
let profile = { major: "cs_2025", grade: 1, goals: [], competition: false };
let guideMode = false;
const asked = [];
const opened = [];
const props = {
  profile,
  active: true,
  busy: false,
  guideMode,
  initialGuide: csGuide,
  onGuideModeChange: next => { guideMode = next; props.guideMode = next; },
  onProfile: next => { profile = next; props.profile = next; },
  onAsk: text => asked.push(text),
  onOpen: target => opened.push(target),
};
const draw = renderer(DynamicGuideBar, props);
const tree = draw();
const text = textOf(tree);
assert.match(text, /1 秒学籍定位/);
assert.match(text, /培养方案已核验/);
assert.match(text, /本专业起手问题/);
assert.match(text, /学校正式专业方向与培养方案课程/);
assert.match(text, /研究兴趣与校内课题组/);
assert.ok(!find(tree, n => n.type === "form"), "DynamicGuideBar must not contain <form>");

// Grade switch syncs profile
const grade2Btn = find(tree, n => n.type === "button" && textOf(n) === "大二");
assert.ok(grade2Btn);
grade2Btn.props.onClick();
assert.equal(profile.grade, 2);

// Guide mode toggle
const toggleBtn = find(draw(), n => n.type === "button" && n.props.className === "advisor-guide-toggle");
assert.equal(toggleBtn.props["aria-pressed"], false);
toggleBtn.props.onClick();
assert.equal(guideMode, true);
assert.equal(find(draw(), n => n.props.className === "advisor-guide-toggle").props["aria-pressed"], true);

// Clicking a starter chip sends prompt_text
const starterBtn = find(draw(), n => n.type === "button" && n.props.className === "advisor-starter-chip");
starterBtn.props.onClick();
assert.equal(asked[0], csGuide.starter_chips[0].prompt_text);

// 2. Unverified 5-year major (clinical_med_2025 or any unverified major)
const unverifiedRow = snapshot.majors_catalog.majors.find(m => !m.has_detailed_dag);
assert.ok(unverifiedRow);
const unvGuide = await getMajorGuide(unverifiedRow.major_id, 2);
const unvProps = {
  ...props,
  profile: { major: unverifiedRow.major_id, grade: 2, goals: [], competition: false },
  initialGuide: unvGuide,
};
const unvTree = renderer(DynamicGuideBar, unvProps)();
assert.match(textOf(unvTree), /待核对/);
const viewCatalogBtn = find(unvTree, n => n.type === "button" && textOf(n).includes("查看培养方案目录"));
assert.ok(viewCatalogBtn);
viewCatalogBtn.props.onClick();
assert.deepEqual(opened[0], { view: "courses", id: unverifiedRow.major_id });

// 5-year major shows 大五
const fiveYr = snapshot.majors_catalog.majors.find(m => m.duration_years >= 5);
if (fiveYr) {
  const fyGuide = await getMajorGuide(fiveYr.major_id, 1);
  const fyTree = renderer(DynamicGuideBar, { ...props, profile: { ...profile, major: fiveYr.major_id }, initialGuide: fyGuide })();
  assert.ok(find(fyTree, n => n.type === "button" && textOf(n) === "大五"));
}

// 3. DynamicChipsPanel renders chips + skip button
let skipped = 0;
let focused = 0;
const chipsTree = renderer(DynamicChipsPanel, {
  chips: csGuide.starter_chips,
  clarifyRounds: 1,
  onAsk: t => asked.push(t),
  onSkip: () => { skipped++; },
  onFocusComposer: () => { focused++; },
})();
assert.match(textOf(chipsTree), /1\/2 轮/);
find(chipsTree, n => n.type === "button" && textOf(n).includes("跳过追问")).props.onClick();
find(chipsTree, n => n.type === "button" && textOf(n).includes("自由输入")).props.onClick();
assert.equal(skipped, 1);
assert.equal(focused, 1);

// 4. ActiveConstraintsBar renders chips and removes constraints cleanly
const emptyBar = renderer(ActiveConstraintsBar, {
  memory: {
    major_id: "cs_2025", goals: [], known_skills: [], interests: [], excluded_preferences: [],
    weekly_hours: "", academic_pace: "", special_concerns: [], clarify_rounds_used: 0,
  },
  onRemove() {},
})();
assert.equal(emptyBar, null);

const mem = {
  major_id: "cs_2025", grade: 1, goals: ["research_lab"], known_skills: [], interests: ["NeRF"],
  excluded_preferences: ["3DGS"], weekly_hours: "6小时", weekly_hours_num: 6, academic_pace: "",
  special_concerns: [], clarify_rounds_used: 1, active_campus: "未来校区",
  active_query_terms: ["NeRF"], excluded_terms: ["3DGS"], active_topic: "NeRF",
};
const removals = [];
let cleared = 0;
const cTree = renderer(ActiveConstraintsBar, {
  memory: mem,
  onRemove: r => removals.push(r),
  onClearAll: () => { cleared++; },
})();
const cHtml = html(h(ActiveConstraintsBar, { memory: mem, onRemove() {}, onClearAll() {} }));
assert.match(cHtml, /未来校区/);
assert.match(cHtml, /NeRF/);
assert.match(cHtml, /3DGS/);
assert.match(cHtml, /6 小时\/周/);
find(cTree, n => n.type === "button" && n.props["aria-label"]?.includes("移除校区限制")).props.onClick();
find(cTree, n => n.type === "button" && n.props["aria-label"]?.includes("移除主题条件")).props.onClick();
find(cTree, n => n.type === "button" && n.props["aria-label"]?.includes("取消排除")).props.onClick();
find(cTree, n => n.type === "button" && n.props["aria-label"]?.includes("移除每周时间预算")).props.onClick();
find(cTree, n => n.type === "button" && textOf(n).includes("清空全部条件")).props.onClick();
assert.deepEqual(removals.map(r => r.kind), ["campus", "query_term", "excluded_term", "weekly_hours"]);
assert.equal(cleared, 1);

assert.equal(removeConstraintFromMemory(mem, "campus").active_campus, "");
assert.deepEqual(removeConstraintFromMemory(mem, "query_term", "NeRF").active_query_terms, []);
assert.deepEqual(removeConstraintFromMemory(mem, "excluded_term", "3DGS").excluded_terms, []);
assert.equal(removeConstraintFromMemory(mem, "weekly_hours").weekly_hours_num, null);
const wiped = clearAllConstraintsFromMemory(mem);
assert.equal(wiped.active_campus, "");
assert.deepEqual(wiped.active_query_terms, []);
assert.deepEqual(wiped.excluded_terms, []);
assert.equal(wiped.weekly_hours_num, null);
"""
        )

    def test_all_six_action_artifact_cards_and_idempotent_compare_tray(self):
        self.run_ui(
            r"""
const { api } = require("./src/lib/api");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const {
  useComparePool,
  CompareContext,
  labCompare,
} = require("./src/components/CompareTray");
const {
  ActionArtifactCards,
  WEEKLY_PLAN_STORAGE_KEY,
  extractPlaceholders,
} = require("./src/components/advisor/ActionArtifactCards");

// A. Direct idempotent useComparePool verification
const poolRender = renderer(() => useComparePool());
const labA = labCompare(snapshot.labs[0]);
const labB = labCompare(snapshot.labs[1]);
const labC = labCompare(snapshot.labs[2]);

assert.equal(poolRender().add(labA), "added");
assert.equal(poolRender().items.length, 1);
assert.equal(poolRender().add(labA), "exists", "duplicate add must NEVER un-toggle");
assert.equal(poolRender().items.length, 1);
assert.equal(poolRender().add(labB), "added");
assert.equal(poolRender().items.length, 2);
assert.equal(poolRender().add(labC), "full");
assert.deepEqual(poolRender().items.map(i => i.id), [labA.id, labB.id]);
poolRender().replaceAt(1, labC);
assert.deepEqual(poolRender().items.map(i => i.id), [labA.id, labC.id]);
poolRender().toggle(labA);
assert.deepEqual(poolRender().items.map(i => i.id), [labC.id]);

// B. Weekly plan card (360 min conservation + overwrite confirm + write failure retry)
const planTurn = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: ["research_lab"], history: [],
  message: "我想学3DGS课题组，每周6小时，帮我安排学习计划",
});
const weeklyProp = planTurn.action_proposals.find(p => p.kind === "weekly_plan");
assert.ok(weeklyProp && weeklyProp.preview.total_minutes === 360);

const wpTreeRender = renderer(ActionArtifactCards, {
  proposals: [weeklyProp],
  answer: planTurn,
  profile: { major: "cs_2025", grade: 1, goals: ["research_lab"], competition: false },
});
const wpCardNode = find(wpTreeRender(), n => n.type?.name === "WeeklyPlanArtifactCard");
const wpRender = renderer(wpCardNode.type, wpCardNode.props);
let wpTree = wpRender();
assert.match(textOf(wpTree), /360 分钟/);

// Edit task 1 minutes to 150 -> sum MUST remain strictly 360
const inputs = allNodes(wpTree, n => n.type === "input" && n.props.type === "number");
assert.ok(inputs.length >= 2);
inputs[0].props.onChange({ target: { value: "150" } });
wpTree = wpRender();
const updatedInputs = allNodes(wpTree, n => n.type === "input" && n.props.type === "number");
assert.equal(updatedInputs[0].props.value, 150);
const sumAfterEdit = updatedInputs.reduce((s, el) => s + Number(el.props.value), 0);
assert.equal(sumAfterEdit, 360);
assert.match(textOf(wpTree), /360\s*\/\s*360 分钟/);

// First save writes directly to localStorage
records.clear();
find(wpTree, n => n.type === "button" && textOf(n).includes("确认保存到个人行动清单")).props.onClick();
wpTree = wpRender();
assert.ok(records.has(WEEKLY_PLAN_STORAGE_KEY));
const savedObj = JSON.parse(records.get(WEEKLY_PLAN_STORAGE_KEY));
assert.equal(savedObj.total_minutes, 360);
assert.equal(savedObj.tasks.reduce((s, t) => s + t.minutes, 0), 360);
assert.match(textOf(wpTree), /已保存到个人行动清单/);

// Second save triggers explicit overwrite confirmation (must NOT overwrite silently)
const prevSavedAt = savedObj.saved_at;
find(wpTree, n => n.type === "button" && textOf(n).includes("确认保存到个人行动清单")).props.onClick();
wpTree = wpRender();
assert.match(textOf(wpTree), /确认覆盖/);
assert.equal(JSON.parse(records.get(WEEKLY_PLAN_STORAGE_KEY)).saved_at, prevSavedAt);
find(wpTree, n => n.type === "button" && textOf(n).includes("确认覆盖保存")).props.onClick();
wpTree = wpRender();
assert.match(textOf(wpTree), /已保存到个人行动清单/);

// Storage failure exposes retry button
const realSetItem = window.localStorage.setItem;
window.localStorage.setItem = () => { throw new Error("quota"); };
find(wpTree, n => n.type === "button" && textOf(n).includes("确认保存到个人行动清单")).props.onClick();
wpTree = wpRender();
find(wpTree, n => n.type === "button" && textOf(n).includes("确认覆盖保存")).props.onClick();
wpTree = wpRender();
assert.match(textOf(wpTree), /写入失败/);
assert.ok(find(wpTree, n => n.type === "button" && textOf(n).includes("重试保存")));
window.localStorage.setItem = realSetItem;

// C. Outreach email card (verified lab_id, "老师" salutation, no auto-send, placeholders, draftLabEmail)
const gaohongTurn = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [],
  message: "高宏的研究方向",
});
const emailProp = gaohongTurn.action_proposals.find(p => p.kind === "outreach_email");
assert.ok(emailProp);
const emailParent = renderer(ActionArtifactCards, {
  proposals: [emailProp],
  answer: gaohongTurn,
  profile: { major: "cs_2025", grade: 1, goals: [], competition: false },
});
const emailNode = find(emailParent(), n => n.type?.name === "OutreachEmailArtifactCard");
const emailRender = renderer(emailNode.type, emailNode.props);
let eTree = emailRender();
assert.match(textOf(eTree), /高宏老师/);
assert.match(textOf(eTree), /不会自动外发/);
assert.ok(!find(eTree, n => n.type === "a" && String(n.props.href || "").startsWith("mailto:")));

find(eTree, n => n.type === "button" && textOf(n).includes("生成/预览套磁信草稿")).props.onClick();
eTree = emailRender();
assert.match(textOf(eTree), /\[姓名\]/);
assert.deepEqual(extractPlaceholders("学生：[姓名]，联系：[邮箱]"), ["[姓名]", "[邮箱]"]);

let draftCalled = 0;
api.draftLabEmail = async payload => {
  draftCalled++;
  return {
    lab_id: payload.lab_id,
    advisor_name: "高宏",
    public_email: "gaohong@suda.edu.cn",
    subject: "更新主题",
    body: "高宏老师，您好！学生：[姓名]",
    checklist: ["核对信息"],
    guardrail_passed: true,
  };
};
find(eTree, n => n.type === "button" && textOf(n).includes("按当前目录重新生成")).props.onClick();
await tick();
eTree = emailRender();
assert.equal(draftCalled, 1);
assert.match(textOf(eTree), /已按核验目录重新生成/);

// D. Credit checklist card (never assumes completion; toggle + evaluateAcademic recalc)
const creditTurn = await agentTurn({
  major_id: "cs_2025", grade: 3, goals: [], history: [],
  message: "帮我核对培养方案学分缺口和先修课",
  completed_course_ids: [],
});
const creditProp = creditTurn.action_proposals.find(p => p.kind === "credit_checklist");
assert.ok(creditProp);
const toggledCourses = [];
const creditParent = renderer(ActionArtifactCards, {
  proposals: [creditProp],
  answer: creditTurn,
  profile: { major: "cs_2025", grade: 3, goals: [], competition: false },
  completedCourseIds: [],
  onToggleCompletedCourse: (cid, mid) => toggledCourses.push([cid, mid]),
});
const creditNode = find(creditParent(), n => n.type?.name === "CreditChecklistArtifactCard");
const creditRender = renderer(creditNode.type, creditNode.props);
let ccTree = creditRender();
assert.match(textOf(ccTree), /仅凭年级与专业无法确认修读完成/);
const checkboxes = allNodes(ccTree, n => n.type === "input" && n.props.type === "checkbox");
assert.ok(checkboxes.length >= 2);
checkboxes[0].props.onChange();
checkboxes[1].props.onChange();
assert.equal(toggledCourses.length, 2);

let evalArgs = null;
const { staticDemoApi } = require("./src/lib/staticDemo");
api.evaluateAcademic = async payload => {
  evalArgs = payload;
  return staticDemoApi.evaluateAcademic(payload);
};
ccTree = creditRender();
find(ccTree, n => n.type === "button" && textOf(n).includes("确认勾选并重算缺口")).props.onClick();
await tick();
ccTree = creditRender();
assert.equal(evalArgs.completed_course_ids.length, 2);
assert.match(textOf(ccTree), /已按勾选的 2 门课程完成确定性核算/);

// E. CompareAddArtifactCard idempotent + full 2/2 replacement UI
const sharedPool = [];
const fakeLabPool = {
  get items() { return sharedPool; },
  toggle(item) {
    const idx = sharedPool.findIndex(x => x.id === item.id);
    if (idx >= 0) sharedPool.splice(idx, 1);
    else if (sharedPool.length < 2) sharedPool.push(item);
  },
  add(item) {
    if (sharedPool.some(x => x.id === item.id)) return "exists";
    if (sharedPool.length >= 2) return "full";
    sharedPool.push(item);
    return "added";
  },
  replaceAt(index, item) {
    if (index === 0 || index === 1) sharedPool[index] = item;
  },
};
CompareContext._currentValue = { labs: fakeLabPool, outlets: fakeLabPool, directions: fakeLabPool, competitions: fakeLabPool };
const cmpProp = {
  proposal_id: "act_cmp_test",
  kind: "compare_add",
  title: "加入课题组对比托盘",
  summary: "幂等加入测试",
  entity_ids: [snapshot.labs[0].lab_id, snapshot.labs[1].lab_id, snapshot.labs[2].lab_id],
  evidence_ids: ["E1", "E2", "E3"],
  catalog_version: "test",
  parameters: { item_type: "lab", idempotent: true, max_compare_items: 2 },
  preview: {
    items: snapshot.labs.slice(0, 3).map(l => ({
      id: l.lab_id, label: l.lab_name, advisor_name: l.advisor_name,
      college: l.college, campus: l.campus || "", match_level: "exact",
      research_directions: l.research_directions.slice(0, 2),
    })),
  },
  requires_confirmation: false,
};
const cmpParent = renderer(ActionArtifactCards, {
  proposals: [cmpProp],
  answer: { recommended_labs: snapshot.labs.slice(0, 3), recommended_competitions: [], recommended_directions: [], recommended_outlets: [], matched_companies: [], matched_playbook: null },
  profile: { major: "cs_2025", grade: 1, goals: [], competition: false },
});
const cmpNode = find(cmpParent(), n => n.type?.name === "CompareAddArtifactCard");
const cmpRender = renderer(cmpNode.type, cmpNode.props);
let cmpTree = cmpRender();
const addBtns = () => allNodes(cmpTree, n => n.type === "button" && /加入 PK 对比|已在 PK 对比中/.test(textOf(n)));

// Add #1 twice -> second time reports exists and does NOT remove
addBtns()[0].props.onClick();
cmpTree = cmpRender();
assert.equal(sharedPool.length, 1);
addBtns()[0].props.onClick();
cmpTree = cmpRender();
assert.equal(sharedPool.length, 1);
assert.match(textOf(cmpTree), /已在 PK 对比中（未重复取消）/);

// Add #2 -> full 2/2; Add #3 -> shows slot replace buttons -> replace slot 0
addBtns()[1].props.onClick();
cmpTree = cmpRender();
assert.equal(sharedPool.length, 2);
addBtns()[2].props.onClick();
cmpTree = cmpRender();
assert.match(textOf(cmpTree), /替换第 1 项/);
assert.match(textOf(cmpTree), /替换第 2 项/);
find(cmpTree, n => n.type === "button" && textOf(n).includes("替换第 1 项")).props.onClick();
cmpTree = cmpRender();
assert.equal(sharedPool[0].id, snapshot.labs[2].lab_id);
assert.equal(sharedPool[1].id, snapshot.labs[1].lab_id);

// F. Competition ICS card download verification
const compTurn = await agentTurn({
  major_id: "cs_2025", grade: 2, goals: [], history: [],
  message: "推荐T0白名单竞赛",
});
const icsProp = compTurn.action_proposals.find(p => p.kind === "competition_ics");
assert.ok(icsProp);
let downloadedFile = null;
let createdBlob = null;
global.URL.createObjectURL = blob => { createdBlob = blob; return "blob:test-ics"; };
global.URL.revokeObjectURL = () => {};
global.document = {
  createElement: tag => ({
    tag, href: "", download: "",
    click() { downloadedFile = this.download; },
  }),
};
const icsParent = renderer(ActionArtifactCards, {
  proposals: [icsProp],
  answer: compTurn,
  profile: { major: "cs_2025", grade: 2, goals: [], competition: false },
});
const icsNode = find(icsParent(), n => n.type?.name === "CompetitionIcsArtifactCard");
const icsRender = renderer(icsNode.type, icsNode.props);
let icsTree = icsRender();
assert.match(textOf(icsTree), /以当年正式通知为准/);
find(icsTree, n => n.type === "button" && textOf(n).includes("确认下载日程")).props.onClick();
icsTree = icsRender();
assert.ok(downloadedFile && downloadedFile.endsWith(".ics"));
assert.ok(createdBlob);
assert.match(textOf(icsTree), /已导出/);

// G. ToolShortcutArtifactCard whitelist enforcement (blocks external/fake/traversal)
const openedTargets = [];
const shortcutProp = {
  proposal_id: "act_shortcut_test",
  kind: "tool_shortcut",
  title: "站内工具直达",
  summary: "白名单测试",
  entity_ids: [snapshot.labs[0].lab_id, "cs_2025"],
  evidence_ids: ["E1"],
  catalog_version: "test",
  parameters: {},
  preview: {
    shortcuts: [
      { view: "labs", entity_id: snapshot.labs[0].lab_id, label: "合法课题组" },
      { view: "gpa", entity_id: "cs_2025", label: "合法GPA工作室" },
      { view: "external", entity_id: "https://evil.example", label: "恶意外链" },
      { view: "labs", entity_id: "lab_fake_999", label: "假课题组" },
      { view: "courses", entity_id: "../etc/passwd", label: "路径穿越" },
      { view: "grad_paths", entity_id: "javascript:alert(1)", label: "脚本注入" },
    ],
  },
  requires_confirmation: false,
};
const scParent = renderer(ActionArtifactCards, {
  proposals: [shortcutProp],
  answer: { recommended_labs: [snapshot.labs[0]], recommended_competitions: [], recommended_directions: [], recommended_outlets: [], matched_companies: [], matched_playbook: null },
  profile: { major: "cs_2025", grade: 1, goals: [], competition: false },
  knownMajorIds: ["cs_2025"],
  onOpen: target => openedTargets.push(target),
});
const scNode = find(scParent(), n => n.type?.name === "ToolShortcutArtifactCard");
const scTree = renderer(scNode.type, scNode.props)();
const scText = textOf(scTree);
assert.match(scText, /合法课题组/);
assert.match(scText, /合法GPA工作室/);
assert.doesNotMatch(scText, /恶意外链|假课题组|路径穿越|脚本注入/);
assert.match(scText, /已拦截 4 项非白名单/);
find(scTree, n => n.type === "button" && textOf(n).includes("合法课题组")).props.onClick();
find(scTree, n => n.type === "button" && textOf(n).includes("合法GPA工作室")).props.onClick();
assert.deepEqual(openedTargets, [
  { view: "labs", id: snapshot.labs[0].lab_id },
  { view: "toolbox", id: "gpa" },
]);
"""
        )

    def test_honest_engine_bar_trace_contracts_and_counselor_governance(self):
        self.run_ui(
            r"""
const { renderToStaticMarkup: html } = require("react-dom/server");
const { createElement: h } = react;
const cfg = require("./src/lib/llmClient");
const { api } = require("./src/lib/api");
const { staticCatalogApi } = require("./src/lib/static/catalogApi");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { LlmEngineBar } = require("./src/components/AdvisorInsights");
const { AgentTracePanel } = require("./src/components/AgentTracePanel");
const {
  CounselorDashboardView,
  COUNSELOR_DEMO_PASSPHRASE,
} = require("./src/components/CounselorDashboardView");

// 1. LlmEngineBar honest three-state tags + legacy contract preservation
delete process.env.NEXT_PUBLIC_STATIC_DEMO;
for (const [mode, expectedState] of [
  ["offline_hybrid", "离线规则检索"],
  ["cloud_proxy", "云端代理"],
  ["local_gguf", "本地 3B 已连接"],
]) {
  cfg.clearSessionLlmConfig();
  api.agentStatus = async () => ({ backend_mode: mode, model_used: mode === "local_gguf" ? "soopath-3b" : "cloud-m" });
  const draw = renderer(LlmEngineBar);
  draw();
  await tick();
  const tree = draw();
  const pill = find(tree, n => n.props?.className === "engine-honest-pill");
  assert.equal(textOf(pill), expectedState, mode);
  // Legacy contract preserved
  assert.ok(find(tree, n => n.type === "button" && n.props.children === "离线混合检索"));
  assert.ok(find(tree, n => n.props?.className === "engine-active"));
  assert.match(textOf(tree), /GitHub Pages 静态公开页本身不在浏览器端执行本地 3B 权重推理/);
}

// 2. AgentTracePanel registered plugin contracts (8 tools + 6 actions)
const sampleTurn = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [],
  message: "高宏的研究方向",
});
const traceHtml = html(h(AgentTracePanel, { answer: sampleTurn }));
assert.match(traceHtml, /核验通过/);
assert.match(traceHtml, /查看已注册插件合同（8 查证 \+ 6 动作）/);
assert.match(traceHtml, /search_labs_hybrid/);
assert.match(traceHtml, /weekly_plan/);
assert.match(traceHtml, /requires_confirmation/);

let statusFetched = 0;
api.agentStatus = async () => {
  statusFetched++;
  return {
    backend_mode: "offline_hybrid",
    model_used: "offline_hybrid",
    tool_descriptors: Array.from({ length: 8 }, (_, i) => ({
      name: `tool_${i}`, entity_type: "lab", title: `查证工具${i}`, description: "desc",
      requires_confirmation: false, inputSchema: { type: "object", properties: { query: { type: "string" } } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    })),
    action_descriptors: Array.from({ length: 6 }, (_, i) => ({
      name: "weekly_plan", kind: "weekly_plan", title: `动作${i}`, description: "desc",
      requires_confirmation: i < 4, inputSchema: { type: "object", properties: { major_id: { type: "string" } } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    })),
  };
};
const traceRender = renderer(AgentTracePanel, { answer: sampleTurn });
const contractDetails = find(traceRender(), n => n.type === "details" && n.props.className === "agent-contracts");
assert.equal(statusFetched, 0, "contracts should load lazily on expand");
contractDetails.props.onToggle({ currentTarget: { open: true } });
await tick();
assert.equal(statusFetched, 1);
assert.match(textOf(traceRender()), /tool_0/);

// 3. CounselorDashboardView governance insights + demo gate
const overview = await staticCatalogApi.getCounselorOverview("");
const cRender = renderer(CounselorDashboardView, { initialData: overview });
let cTree = cRender();
const fullText = textOf(cTree);
assert.match(fullText, /培养方案先修课卡点洞察/);
assert.match(fullText, /各校区 × 前沿科研方向证据缺口洞察/);
assert.match(fullText, /数智学工真实部署与隐私合规规范卡/);
assert.match(fullText, /CAS/);
assert.match(fullText, /RBAC/);
assert.match(fullText, /k >= 5/);
assert.match(fullText, /未来校区/);
assert.match(fullText, /NeRF/);
assert.match(fullText, /仅为前端演示门禁/);
assert.match(fullText, /模拟场景/);

// Switch to governance perspective -> test wrong then correct passphrase
find(cTree, n => n.type === "button" && textOf(n).includes("辅导员治理视角")).props.onClick();
cTree = cRender();
const passInput = find(cTree, n => n.type === "input" && n.props.type === "password");
assert.ok(passInput);
passInput.props.onChange({ target: { value: "WRONG-CODE" } });
cTree = cRender();
find(cTree, n => n.type === "button" && textOf(n).includes("验证进入治理视角")).props.onClick();
cTree = cRender();
assert.match(textOf(cTree), /演示口令不匹配/);

find(cTree, n => n.type === "button" && textOf(n).includes("填入演示口令")).props.onClick();
cTree = cRender();
assert.equal(
  find(cTree, n => n.type === "input" && n.props.type === "password").props.value,
  COUNSELOR_DEMO_PASSPHRASE
);
find(cTree, n => n.type === "button" && textOf(n).includes("验证进入治理视角")).props.onClick();
cTree = cRender();
assert.match(textOf(cTree), /已开启辅导员治理演示视角/);
assert.ok(find(cTree, n => n.type === "button" && textOf(n).includes("导出脱敏治理简报")));
"""
        )

    def test_conversational_hub_end_to_end_workbench(self):
        self.run_ui(
            r"""
const { api } = require("./src/lib/api");
const workspace = require("./src/lib/workspace");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { ConversationalHubView } = require("./src/components/ConversationalHubView");
const { DynamicGuideBar, DynamicChipsPanel } = require("./src/components/advisor/DynamicGuideBar");
const { ActiveConstraintsBar } = require("./src/components/advisor/ActiveConstraintsBar");
const { ActionArtifactCards } = require("./src/components/advisor/ActionArtifactCards");
const { CompareTray } = require("./src/components/CompareTray");

workspace.useRemote = key => ({
  data: key === "majors-catalog" || key === "interview-majors" ? snapshot.majors_catalog : undefined,
});

const calls = [];
let pendingTurn = null;
api.agentTurn = input => {
  calls.push(input);
  pendingTurn = agentTurn(input);
  return pendingTurn;
};

let profile = { major: "cs_2025", grade: 1, goals: ["research_lab"], competition: false };
const props = {
  profile,
  active: true,
  defaultMode: "chat",
  agentEnabled: true,
  completedCourseIds: ["CS101"],
  onProfile: next => { profile = next; props.profile = next; },
  onOpen() {},
  onToggleCompletedCourse() {},
};

const render = renderer(ConversationalHubView, props);
let tree = render();

// Legacy contracts intact + Wave 2 components mounted
assert.ok(find(tree, n => n.props?.id === "advisor-message"));
assert.ok(find(tree, n => n.props?.className === "advisor-composer"));
assert.ok(find(tree, n => n.type === DynamicGuideBar));
assert.ok(find(tree, n => n.type?.name === "LabCompareTray"));

// Turn on guide_mode via DynamicGuideBar prop callback
find(tree, n => n.type === DynamicGuideBar).props.onGuideModeChange(true);
tree = render();
assert.equal(find(tree, n => n.type === DynamicGuideBar).props.guideMode, true);

// Submit multi-constraint query
find(render(), n => n.props?.id === "advisor-message").props.onChange({
  target: { value: "我想学3DGS课题组，只看未来校区，每周6小时" },
});
find(render(), n => n.props?.className === "advisor-composer").props.onSubmit({ preventDefault() {} });
await pendingTurn;
await tick();
tree = render();

assert.equal(calls.length, 1);
assert.equal(calls[0].guide_mode, true);
assert.deepEqual(calls[0].completed_course_ids, ["CS101"]);

// Verify ActionArtifactCards, ActiveConstraintsBar, DynamicChipsPanel are all mounted
const artifacts = find(tree, n => n.type === ActionArtifactCards);
assert.ok(artifacts && artifacts.props.proposals.length >= 2);
const constraints = find(tree, n => n.type === ActiveConstraintsBar);
assert.ok(constraints && constraints.props.memory?.active_campus === "未来校区");
const dynChips = find(tree, n => n.type === DynamicChipsPanel);
assert.ok(dynChips && dynChips.props.chips.length >= 3);

// Removing campus constraint clears active_campus and sends a clean relaxation turn without "未来校区"
constraints.props.onRemove({ kind: "campus", value: "未来校区" });
await pendingTurn;
await tick();
assert.equal(calls.length, 2);
assert.equal(calls[1].session_memory.active_campus, "");
assert.ok(!calls[1].message.includes("未来校区"));
"""
        )


if __name__ == "__main__":
    unittest.main()
