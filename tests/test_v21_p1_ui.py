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

// 1. A verified PDF and an unverified detailed graph must render different badges.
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
  onAsk: (text,id) => asked.push([text,id]),
  onOpen: target => opened.push(target),
};
const draw = renderer(DynamicGuideBar, props);
const tree = draw();
const text = textOf(tree);
assert.match(text, /1 秒学籍定位/);
assert.match(text, /培养方案已核验/);
assert.doesNotMatch(text, /来源待核实/);
const pendingGuide = await getMajorGuide("math_2025", 1);
const pendingText = textOf(renderer(DynamicGuideBar, {
  ...props, profile: { ...profile, major: "math_2025" }, initialGuide: pendingGuide,
})());
assert.match(pendingText, /含先修图谱 · 来源待核实/);
assert.doesNotMatch(pendingText, /培养方案已核验/);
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
assert.deepEqual(asked[0], [csGuide.starter_chips[0].prompt_text, csGuide.starter_chips[0].candidate_id]);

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
assert.match(textOf(ccTree), /培养方案已核验/);
assert.doesNotMatch(textOf(ccTree), /来源待核实/);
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

    def test_ui_constraint_removal_history_auto_refresh_and_failed_retry(self):
        self.run_ui(r"""
const { api } = require("./src/lib/api");
const workspace = require("./src/lib/workspace");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const rag = require("./src/lib/static/hybridRag");
const { ConversationalHubView } = require("./src/components/ConversationalHubView");
const { ActiveConstraintsBar, removeConstraintFromMemory } = require("./src/components/advisor/ActiveConstraintsBar");
const { Failure } = require("./src/components/WorkspaceUI");
workspace.useRemote = () => ({});
const executed = [], inputs = [];
const execute = rag.executeTool;
rag.executeTool = async (call,...rest) => { executed.push(call); return execute(call,...rest); };
let pending, fail = false;
api.agentTurn = input => {
  inputs.push(input);
  pending = fail ? Promise.reject(Error("transient")) : agentTurn(input);
  return pending;
};
function hub() {
  const draw = renderer(ConversationalHubView, {
    profile: { major:"cs_2025", grade:2, goals:["research_lab"], competition:false },
    active:true, agentEnabled:true, defaultMode:"chat", onOpen(){}, onProfile(){},
  });
  const bar = () => find(draw(), n => n.type === ActiveConstraintsBar).props;
  async function submit(value) {
    find(draw(), n => n.props.id === "advisor-message").props.onChange({target:{value}});
    find(draw(), n => n.props.className === "advisor-composer").props.onSubmit({preventDefault(){}});
    await pending; await tick();
  }
  return {draw, bar, submit};
}
function labArgs() {
  const calls = executed.splice(0);
  const lab = calls.find(c => c.name === "search_labs_hybrid");
  assert.ok(lab, JSON.stringify(calls));
  return lab.arguments;
}
{
  const {bar, submit} = hub();
  await submit("请推荐3DGS课题组");
  assert.match(labArgs().query, /3DGS/i);
  bar().onRemove({kind:"query_term", value:"3DGS"});
  await submit("每周5小时");
  assert.deepEqual(inputs.at(-1).history, []);
  assert.doesNotMatch(JSON.stringify(labArgs()), /3DGS/i);
}
{
  const {draw, bar, submit} = hub();
  await submit("想学3DGS和NeRF，推荐课题组");
  labArgs();
  fail = true;
  bar().onRemove({kind:"query_term",value:"3DGS"});
  await pending.catch(()=>{}); await tick();
  assert.deepEqual(bar().memory.active_query_terms, ["NeRF"]);
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)), /3DGS/i);
  fail = false;
  find(draw(), n => n.type === Failure && n.props.retry).props.retry();
  await pending; await tick();
  assert.deepEqual(inputs.at(-1).history, []);
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)), /3DGS/i);
  assert.equal(labArgs().query, "NeRF");
  await submit("每周5小时");
  const args = labArgs();
  assert.match(args.query, /NeRF/);
  assert.doesNotMatch(JSON.stringify(args), /3DGS/i);
}
{
  const {bar, submit} = hub();
  await submit("推荐课题组，只看未来校区");
  assert.equal(labArgs().campus, "未来校区");
  bar().onRemove({kind:"campus", value:"未来校区"});
  await pending; await tick();
  assert.match(inputs.at(-1).message, /不限校区/);
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)), /未来校区/);
  assert.equal(labArgs().campus, "");
  await submit("每周5小时");
  assert.doesNotMatch(JSON.stringify(labArgs()), /未来校区/);
}
{
  const {bar, submit} = hub();
  await submit("推荐NeRF课题组，不要机器人方向，每周6小时");
  labArgs();
  assert.ok(bar().memory.excluded_preferences.some(x => x.includes("机器人")));
  bar().onRemove({kind:"excluded_term",value:"机器人"});
  assert.doesNotMatch(JSON.stringify(bar().memory.excluded_preferences), /机器人/);
  await submit("每周5小时");
  assert.doesNotMatch(JSON.stringify(labArgs()), /机器人/);
  const reopened = removeConstraintFromMemory({...bar().memory, asked_slots:["weekly_hours","goals"],
    skipped_slots:["weekly_hours"]}, "weekly_hours");
  assert.deepEqual(reopened.asked_slots, ["goals"]);
  assert.deepEqual(reopened.skipped_slots, []);
  bar().onRemove({kind:"weekly_hours"});
  await submit("先稳住课内");
  assert.doesNotMatch(JSON.stringify(labArgs()), /小时/);
  assert.equal(bar().memory.weekly_hours_num, null);
  bar().onClearAll();
  await submit("每周5小时");
  assert.doesNotMatch(JSON.stringify(labArgs()), /NeRF|机器人/);
}
""")

    def test_ui_major_session_and_candidate_identity(self):
        self.run_ui(r"""
const { api } = require("./src/lib/api");
const { getMajorGuide } = require("./src/lib/static/dynamicGuide");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { ConversationalHubView } = require("./src/components/ConversationalHubView");
const { DynamicGuideBar, DynamicChipsPanel } = require("./src/components/advisor/DynamicGuideBar");
const { ActionArtifactCards } = require("./src/components/advisor/ActionArtifactCards");
const { MajorPicker } = require("./src/components/WorkspaceUI");
require("./src/lib/workspace").useRemote = () => ({data:snapshot.majors_catalog});
const props = {
  profile:{major:"cs_2025",grade:2,goals:[],interviewContext:"old",direction:"旧方向"},
  active:true,defaultMode:"chat",agentEnabled:true,completedCourseIds:["CS101"],
  onProfile(next){props.profile = next;}, onOpen(){}, onToggleCompletedCourse(){},
};
let pending, request;
api.agentTurn = input => { request = input; return pending = agentTurn(input); };
const draw = renderer(ConversationalHubView, props);
const guideProps = () => find(draw(), n => n.type === DynamicGuideBar).props;
const artifacts = () => find(draw(), n => n.type === ActionArtifactCards);
const guide = await getMajorGuide("cs_2025", 2);
const starter = guide.starter_chips.find(s => s.kind === "competition");
guideProps().onGuideModeChange(true);
guideProps().onAsk(starter.prompt_text, starter.candidate_id);
await pending; await tick();
assert.equal(request.selected_candidate_id, starter.candidate_id);
const panel = find(draw(), n => n.type === DynamicChipsPanel);
const chip = panel.props.chips[0];
find(renderer(panel.type,panel.props)(), n => n.props.className === "advisor-dynamic-chip-btn").props.onClick();
await pending; await tick();
assert.equal(request.selected_candidate_id, chip.candidate_id);
const original = artifacts();
assert.equal(original.props.proposals.find(p => p.kind === "credit_checklist").parameters.major_id, "cs_2025");
guideProps().onProfile({...props.profile,major:"law_2025"});
props.completedCourseIds = ["LAW101"];
assert.equal(props.profile.interviewContext, undefined);
assert.equal(props.profile.direction, undefined);
assert.ok(!artifacts());
const stale = renderer(ActionArtifactCards, {...original.props,profile:props.profile,completedCourseIds:props.completedCourseIds})();
const card = find(stale, n => n.type?.name === "CreditChecklistArtifactCard");
assert.equal(card.props.completedCourseIds, undefined);
assert.equal(card.props.onToggleCompletedCourse, undefined);
let resolve, signal;
api.agentTurn = (input,s) => { request = input; signal = s; return new Promise(r => {resolve = r}); };
guideProps().onAsk("看看培养方案");
assert.equal(request.major_id, "law_2025");
assert.deepEqual(request.history, []);
assert.deepEqual(request.completed_course_ids, ["LAW101"]);
const disabled = renderer(DynamicGuideBar, {...guideProps(), initialGuide:await getMajorGuide("law_2025",2)})();
assert.equal(find(disabled,n=>n.type===MajorPicker).props.disabled, true);
props.profile = {...props.profile,major:"cs_2025"};
props.completedCourseIds = ["CS102"];
draw();
assert.equal(signal.aborted, true);
resolve(await agentTurn(request));
await tick();
assert.ok(!artifacts());
assert.equal(guideProps().busy, false);
""")

    def test_ui_credit_checklist_ignores_stale_and_external_calculations(self):
        self.run_ui(r"""
const { api } = require("./src/lib/api");
const { CreditChecklistArtifactCard } = require("./src/components/advisor/artifacts/CreditChecklistCard");
const { buildCreditChecklistProposal } = require("./src/lib/core/actions/builders");
const proposal = buildCreditChecklistProposal(snapshot.major_plans.cs_2025, 2, [], "6.0");
proposal.parameters.target_transfer_major_id = "law_2025";
const props = {proposal, completedCourseIds:[]};
const draw = renderer(CreditChecklistArtifactCard,props);
const requests = [];
api.evaluateAcademic = input => new Promise(resolve => requests.push({input,resolve}));
const toggle = i => allNodes(draw(),n=>n.props.type === "checkbox")[i].props.onChange();
const calculate = () => find(draw(),n=>n.type==="button" && textOf(n).includes("确认勾选")).props.onClick();
const finish = async (i,credits) => {
  requests[i].resolve({completed_credits:credits,total_credits_required:160,completion_pct:1,
    unlocked_next_courses:[],course_nodes:[]});
  await tick();
};
toggle(0); draw(); calculate();
assert.equal(requests[0].input.target_transfer_major_id,"law_2025");
toggle(1); draw(); calculate();
assert.equal(requests[1].input.completed_course_ids.length,2);
await finish(1,7);
assert.match(textOf(draw()), /已修 7 学分/);
await finish(0,4);
assert.match(textOf(draw()), /已修 7 学分/);
props.completedCourseIds = ["CS101"];
draw(); draw();
assert.doesNotMatch(textOf(draw()), /已修 7 学分/);
calculate();
props.completedCourseIds = [];
draw(); draw();
await finish(2,4);
assert.match(textOf(draw()), /已选 0 门/);
assert.doesNotMatch(textOf(draw()), /已修 4 学分/);
toggle(0); draw(); calculate();
toggle(0); draw();
await finish(3,4);
assert.doesNotMatch(textOf(draw()), /已修 4 学分/);
""")

    def test_ui_weekly_plan_rechecks_exact_overwrite_snapshot(self):
        self.run_ui(r"""
const {WeeklyPlanArtifactCard, WEEKLY_PLAN_STORAGE_KEY:key} = require("./src/components/advisor/artifacts/WeeklyPlanCard");
const props = {majorId:"cs_2025",proposal:{proposal_id:"weekly",title:"当前计划",summary:"本周任务",preview:{tasks:[],total_minutes:60}}};
const draw = renderer(WeeklyPlanArtifactCard,props);
const click = label => find(draw(), n=>n.type==="button" && textOf(n).includes(label)).props.onClick();
const get = window.localStorage.getItem, set = window.localStorage.setItem;
const save = () => click("确认保存到个人行动清单");
const external = id => records.set(key,JSON.stringify({tasks:[],title:"另一份计划",saved_at:"2026-12-01T10:00:00Z",id}));
window.localStorage.setItem = () => {throw Error("quota");};
save();
assert.match(textOf(draw()), /写入失败/);
window.localStorage.setItem = set;
external(1);
click("重试保存");
assert.match(textOf(draw()), /确认覆盖保存/);
assert.equal(JSON.parse(records.get(key)).id,1);
external(2);
click("确认覆盖保存");
assert.equal(JSON.parse(records.get(key)).id,2);
assert.match(textOf(draw()), /原计划已变更/);
click("确认覆盖保存");
assert.equal(JSON.parse(records.get(key)).title,"当前计划");
for (const raw of ['{"tasks":[]}', "invalid", ""]) {
  records.set(key, raw);
  save();
  assert.match(textOf(draw()), /格式异常/);
  assert.equal(records.get(key),raw);
  click("取消保留原计划");
}
external(3);
window.localStorage.getItem = () => { throw Error("unreadable"); };
save();
assert.match(textOf(draw()), /读取失败/);
assert.equal(JSON.parse(records.get(key)).id,3);
window.localStorage.getItem = get;
click("重试保存");
assert.match(textOf(draw()), /确认覆盖保存/);
assert.equal(JSON.parse(records.get(key)).id,3);
""")

    def test_ui_engine_configuration_inference_and_fallback(self):
        self.run_ui(r"""
process.env.NEXT_PUBLIC_STATIC_DEMO = "1";
const cfg = require("./src/lib/llmClient");
const {agentClient, AGENT_RUNTIME_EVENT} = require("./src/lib/adapter/agentClient");
const { LlmEngineBar } = require("./src/components/AdvisorInsights");
const events = [];
window.addEventListener(AGENT_RUNTIME_EVENT, e => events.push(e.detail));
const pill = render => textOf(find(render(), n => n.props.className === "engine-honest-pill"));
const draw = renderer(LlmEngineBar);
draw(); await tick();
const choose = label => find(draw(), n=>n.type==="button" && textOf(n)===label).props.onClick();
choose("本地自训东吴 3B");
choose("启用并保存本页配置");
assert.equal(pill(draw),"本地 3B（已配置待连接）");
assert.doesNotMatch(textOf(draw()), /本地 3B 已连接/);
const req = {message:"推荐3DGS课题组",major_id:"cs_2025",grade:2};
const files = global.fetch;
let unavailable = true;
global.fetch = async (url,init) => {
  if (!url.includes("/chat/completions")) return files(url,init);
  if (unavailable) throw new TypeError("Failed to fetch");
  const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
  const value = payload.evidence ? {reply:"请参考 [E1]。"} :
    {action:"call_tools",calls:[{name:"search_labs_hybrid",arguments:{query:"3DGS"}}]};
  return Response.json({choices:[{message:{content:JSON.stringify(value)}}]});
};
assert.equal((await agentClient(req)).backend_mode,"offline_hybrid");
assert.equal(pill(draw),"离线规则检索");
unavailable = false;
assert.equal((await agentClient(req)).backend_mode,"local_gguf");
assert.equal(pill(draw),"本地 3B 已连接");
cfg.saveSessionLlmConfig({enabled:true,agentMode:"direct_api",baseUrl:"https://model.test/v1",model:"mock",apiKey:"stub"});
const direct = renderer(LlmEngineBar);
direct(); await tick();
assert.equal(pill(direct),"自定义 API");
assert.equal((await agentClient(req)).backend_mode,"direct_api");
assert.equal(pill(direct),"自定义 API");
assert.deepEqual(events,["offline_hybrid","local_gguf","direct_api"]);
""")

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


    def test_wave4a_saved_plan_drawer_and_print(self):
        self.run_ui(r"""
const {api} = require("./src/lib/api");
const workspace = require("./src/lib/workspace");
workspace.useRemote = () => ({});
api.prefetchIdle = () => {};
global.window.localStorage.removeItem = key => records.delete(key);
const {WorkspaceShell} = require("./src/components/WorkspaceShell");
const {StudyPlanList, WeeklyChecklist, PrintStudyPlan} = require("./src/components/StudyPlanList");
const {ConversationalHubView} = require("./src/components/ConversationalHubView");
const {WeeklyPlanArtifactCard} = require("./src/components/advisor/artifacts/WeeklyPlanCard");
const {WEEKLY_PLAN_STORAGE_KEY:key, normalizeWeeklyPlan} = require("./src/lib/core/weeklyPlanStore");
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const shell = renderer(WorkspaceShell);
const button = (tree,pattern) => find(tree,n=>n.type==="button" && pattern.test(textOf(n)));
assert.ok(button(shell(),/我的清单（0）/));
const answer = await agentTurn({message:"每周6小时，给我3个任务，3DGS课题组",major_id:"cs_2025",grade:2});
const proposal = answer.action_proposals.find(p=>p.kind==="weekly_plan");
const card = renderer(WeeklyPlanArtifactCard,{proposal,majorId:"cs_2025"});
button(card(),/确认保存到个人行动清单/).props.onClick();
const saved = () => JSON.parse(records.get(key));
assert.deepEqual(saved().completed_task_ids,[]);
button(shell(),/我的清单（3）/).props.onClick();
const list = () => renderer(StudyPlanList,find(shell(),n=>n.type===StudyPlanList).props)();
const check = () => renderer(WeeklyChecklist,find(list(),n=>n.type===WeeklyChecklist).props)();
const first = saved().tasks[0];
const toggle = () => find(check(),n=>n.type==="input").props.onChange();
toggle();
assert.deepEqual(saved().completed_task_ids,[first.task_id]);
assert.match(textOf(check()),new RegExp("已完成 "+first.minutes+" / 360 分钟"));
assert.equal(find(check(),n=>n.type==="progress").props.value,first.minutes/360);
assert.equal(find(check(),n=>n.type==="input").props.checked,true);
const print = renderer(PrintStudyPlan,find(shell(),n=>n.type===PrintStudyPlan).props)();
assert.ok(textOf(print).includes(first.title) && textOf(print).includes("☑ 已完成"));
const md = workspace.buildStudyPlanMarkdown({major:"cs_2025",grade:2,goals:[]},"计科",[],0,0,saved());
assert.ok(md.includes("- [x] "+first.title));
assert.ok(md.includes("- [ ] "+saved().tasks[1].title));
button(check(),/带回对话按剩余时间重排/).props.onClick();
const prompt = find(shell(),n=>n.type===ConversationalHubView).props.prompt;
assert.ok(prompt.send && prompt.text.includes("剩余 "+(360-first.minutes)+" 分钟"));
assert.ok(!prompt.text.includes(first.title));
for (const task of saved().tasks.slice(1)) assert.ok(prompt.text.includes(task.title));
assert.deepEqual(normalizeWeeklyPlan({...saved(),completed_task_ids:["bogus",first.task_id,first.task_id]}).completed_task_ids,[first.task_id]);
assert.equal(normalizeWeeklyPlan({...saved(),total_minutes:361}),null);
assert.deepEqual(normalizeWeeklyPlan({...saved(),completed_task_ids:undefined}).completed_task_ids,[]);
toggle();
assert.deepEqual(saved().completed_task_ids,[]);
window.confirm = () => false;
button(check(),/清空本周计划/).props.onClick();
assert.ok(records.has(key));
window.confirm = () => true;
button(check(),/清空本周计划/).props.onClick();
assert.ok(!records.has(key));
assert.ok(button(shell(),/我的清单（0）/));
""")

    def test_wave4a_navigation_queue_and_id_only_planner(self):
        self.run_ui(r"""
const {api} = require("./src/lib/api");
const {agentClient} = require("./src/lib/adapter/agentClient");
const {saveSessionLlmConfig,localAgentUrl} = require("./src/lib/llmClient");
const {ConversationalHubView} = require("./src/components/ConversationalHubView");
const {entityQuestion} = require("./src/types/navigation");
const files = global.fetch;
const plans = [];
global.fetch = async (url,init) => {
  if (!url.includes("/chat/completions")) return files(url,init);
  const body = JSON.parse(init.body);
  const data = JSON.parse(body.messages[1].content);
  if (!data.evidence) plans.push([body,data]);
  return Response.json({choices:[{message:{content:JSON.stringify(data.evidence ? {reply:"请参考 [E1]。"} : {})}}]});
};
for (const agentMode of ["local_gguf","direct_api"]) {
  saveSessionLlmConfig({agentMode, enabled:true, model:"mock", baseUrl:agentMode==="direct_api"?"https://model.test/v1":localAgentUrl,apiKey:"stub"});
  await agentClient({major_id:"cs_2025",grade:2,guide_mode:true,message:"推荐3DGS课题组"});
  const [body,data] = plans.at(-1);
  const system = body.messages[0].content;
  assert.match(system,/recommended_candidates.*controlled_candidates.*candidate_id.*严禁编造/);
  const schema = body.response_format.json_schema?.schema ?? JSON.parse(system.slice(system.indexOf('{"type":"object"')));
  const items = schema.properties.recommended_candidates.items;
  assert.deepEqual(items.properties.candidate_id.enum,data.controlled_candidates.map(c=>c.candidate_id));
  assert.deepEqual(Object.keys(items.properties),["candidate_id"]);
  assert.equal(items.additionalProperties,false);
}
assert.equal(plans.length,2);
require("./src/lib/workspace").useRemote = () => ({});
const props = {active:true,agentEnabled:true,defaultMode:"chat",profile:{major:"cs_2025",grade:2,goals:[]},onOpen(){},onProfile(){}};
const requests = [];
api.agentTurn = async req => { requests.push(req); throw Error("test"); };
const draw = renderer(ConversationalHubView,props);
for (const [id,pattern] of [["cand_lab_abc",/邮件/],["cand_course_CS101",/先修/],["cand_comp_demo",/ICS/],["cand_dir_test",/方向/]]) {
  props.prompt = {text:entityQuestion("测试",id),send:true,candidateId:id};
  draw(); draw(); await tick(); draw();
  assert.equal(requests.at(-1).selected_candidate_id,id);
  assert.match(requests.at(-1).message,pattern);
}
assert.equal(requests.length,4);
""")

    def test_wave4a_entity_buttons_and_bookmarked_warning(self):
        self.run_ui(r"""
const workspace = require("./src/lib/workspace");
const {ResearchLabsView} = require("./src/components/ResearchLabsView");
const {CompetitionsView} = require("./src/components/CompetitionsView");
const {CourseDagView} = require("./src/components/CourseDagView");
const {WorkloadWarning} = require("./src/components/WorkloadWarning");
const {BookmarkContext} = require("./src/components/WorkspaceUI");
const {staticWorkflowApi} = require("./src/lib/static/academicAndPlannerApi");
const profile = {major:"cs_2025",grade:2,goals:[],competition:false};
const calls = [];
const props = {profile,onContext(){},onAsk:(text,id)=>calls.push([text,id])};
function detail(component, props, name) {
  const child = find(renderer(component,props)(), n=>n.type?.name===name);
  assert.ok(child,name);
  return renderer(child.type,child.props);
}
const click = (tree,re) => find(tree,n=>n.type==="button" && re.test(textOf(n))).props.onClick();
const lab = snapshot.labs.at(-1), competition = snapshot.competitions.at(-1);
workspace.useRemote = key => ({data:key==="labs-directory"?[lab]:undefined});
const labs = detail(ResearchLabsView,{...props,skills:[],courses:[],profileReady:true,profileMajorName:"计科",retryProfile(){}},"LabDetails");
click(labs(),/问参谋/);
workspace.useRemote = () => ({data:[competition]});
click(detail(CompetitionsView,props,"CompetitionRow")(),/问参谋/);
const plan = snapshot.major_plans[profile.major];
const evaluation = await staticWorkflowApi.evaluateAcademic({major_id:profile.major,current_semester:3,completed_course_ids:[]});
let count = 0;
workspace.useRemote = key => ({data:key==="majors-catalog"?snapshot.majors_catalog:
  key===profile.major?(count++%2===0?plan:[]):key.startsWith("{")?evaluation:undefined});
const courses = detail(CourseDagView,{...props,completed:[],manual:workspace.emptyManualCredits},"MajorCurriculum");
click(courses(),/分学期课程清单/);
click(courses(),/问参谋/);
assert.equal(calls[0][1],"cand_lab_"+lab.lab_id);
assert.match(calls[0][0],/技能缺口.*邮件/);
assert.equal(calls[1][1],"cand_comp_"+competition.comp_id);
assert.match(calls[1][0],/每周.*ICS/);
assert.ok(plan.courses.some(c=>calls[2][1]==="cand_course_"+c.course_id && calls[2][0].includes(c.name)));
assert.match(calls[2][0],/先修.*后续/);
const {DirectionsCatalogView} = require("./src/components/DirectionsCatalogView");
const dir = snapshot.directions.directions.at(-1);
let context;
workspace.useRemote = key => ({data:key.startsWith("[")?{...snapshot.directions,directions:[dir]}:undefined});
renderer(DirectionsCatalogView,{...props,onContext:(...args)=>{context=args;}})();
assert.deepEqual(context,[dir.name,"cand_dir_"+dir.direction_id]);
const {CareerAndSkillsHubView} = require("./src/components/CareerAndSkillsHubView");
const hub = renderer(CareerAndSkillsHubView,{...props,target:{view:"directions",id:dir.direction_id},
  onContext:(...args)=>{context=args;}});
click(hub(),/工作岗位与 AI/);
assert.deepEqual(context,[""]);

const month = require("./src/lib/core/calendarIcs").shanghaiDate(new Date()).month;
workspace.useRemote = key => ({data:key==="workload-competitions"?[{comp_id:"a",timeline_months:{reg:[month]}}]:
  key==="workload-calendar"?{campus_calendar:{events:[{event_id:"red",urgency:"红线必办",month,target_grades:["大二"]}]}}:undefined});
const warning = renderer(WorkloadWarning,{majorId:profile.major,grade:2,plan});
assert.equal(warning(),null);
BookmarkContext._currentValue.bookmarks = [{type:"competition",id:"a"}];
assert.match(textOf(warning()),/本月负荷提示/);
""")

    def test_wave4a_workload_overlap_and_hygiene(self):
        self.run_ui(r"""
const {workloadClash} = require("./src/lib/core/workloadClash");
const plan = snapshot.major_plans.cs_2025;
const red = {event_id:"exam",month:1,urgency:"红线必办",target_grades:["大二"]};
const comp = {comp_id:"a",registration_window:"2026-12-12 至 2027-02-01"};
const now = new Date("2026-12-30T00:00Z");
const clash = (rows,events,grade="大二") => workloadClash(plan,3,rows,events,now,grade);
const hit = clash([comp,comp],[red,red]);
assert.deepEqual([hit.core,hit.competitions,hit.redlines,hit.month,hit.year],[6,1,1,1,2027]);
assert.match(hit.message,/下月负荷提示/);
const calendar = snapshot.policies.campus_calendar.events;
const january = snapshot.competitions.find(c=>c.frequency==="每年一届" && c.timeline_months.reg.includes(1));
assert.equal(clash([january],calendar).redlines,2);
assert.equal(clash([comp],[red],"大三"),null);
assert.equal(clash([comp],[{...red,urgency:"常规关注"}]),null);
assert.equal(clash([{comp_id:"b",timeline_months:{prep:[12]}}],[red]),null);
assert.equal(clash([{comp_id:"b",timeline_months:{reg:[1]},frequency:"偶数年"}],[red]),null);
assert.equal(clash([{comp_id:"b",registration_window:"待定"}],[red]),null);
assert.equal(workloadClash({courses:[]},3,[comp],[red],now),null);
assert.ok(clash([{comp_id:"b",registration_window:"12 月—次年 2 月"}],[red]));
assert.match(clash([{comp_id:"b",timeline_months:{reg:[12]}}],[{...red,month:12}]).message,/本月负荷提示/);
const {AdvisorWelcomeSection} = require("./src/components/advisor/AdvisorReplySection");
assert.doesNotMatch(textOf(renderer(AdvisorWelcomeSection)()),/校招面试|模拟题/);
""")
        workflow = (ROOT / ".github/workflows/deploy-pages.yml").read_text("utf8")
        clean = workflow.index("rm -f frontend/out/demo-snapshot.json")
        self.assertLess(workflow.index("npm run build"), clean)
        self.assertLess(clean, workflow.index("actions/upload-pages-artifact"))
        self.assertTrue((ROOT / "frontend/public/demo-snapshot.json").is_file())
        self.assertFalse((ROOT / "frontend/src/components/PlannerView.tsx").exists())


if __name__ == "__main__":
    unittest.main()
