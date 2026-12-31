import json
import re
import subprocess
import unittest
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

from backend.app.catalog_privacy import catalog_privacy_issues

if __package__:
    from .test_v4_full_platform import NODE_SETUP
    from .test_v7_platform import HOOKS
else:
    from test_v4_full_platform import NODE_SETUP
    from test_v7_platform import HOOKS


ROOT = Path(__file__).resolve().parents[1]
COLLEGE_MINIMUMS = {
    "未来科学与工程学院": 50, "计算机科学与技术学院": 90,
    "数学科学学院": 74, "物理科学与技术学院": 69,
    "电子信息学院": 74, "光电科学与工程学院": 76,
    "机电工程学院": 107, "沙钢钢铁学院": 55,
    "材料与化学化工学部": 166, "纳米科学技术学院": 121,
}
DIRECTORIES = {
    "未来科学与工程学院": "https://future.suda.edu.cn/jsjj/list.htm",
    "电子信息学院": "https://dzxx.suda.edu.cn/8191/list.htm",
    "光电科学与工程学院": "https://oese.suda.edu.cn/35461/list.htm",
}


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def field_texts(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, (dict, list)):
        for item in value.values() if isinstance(value, dict) else value:
            yield from field_texts(item)


UI_HELPERS = r"""
const workspace = require('./src/lib/workspace');
const text = node => Array.isArray(node) ? node.map(text).join('') :
  node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
const label = (tree, name) => find(tree, n => n.props['aria-label'] === name);
const button = (tree, name) => find(tree, n => n.type === 'button' && text(n).trim() === name);
const byClass = (tree, name) => all(tree, n => n.props.className?.split(' ').includes(name));
"""


class LabsAndSpotlightTests(unittest.TestCase):
    def run_frontend(self, script):
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=NODE_SETUP + HOOKS + UI_HELPERS + script, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def test_lab_catalog_and_compliance(self):
        data = read_json("data/labs/labs_suda.json")
        rows = data["labs"]
        self.assertGreaterEqual(len(rows), 1100)
        self.assertEqual(data["total"], len(rows))
        self.assertEqual(data["collected_at"], "2026-12-27")
        self.assertEqual(len({r["lab_id"] for r in rows}), len(rows))
        self.assertEqual(len({(r["college"], r["advisor_name"]) for r in rows}), len(rows))
        counts = Counter(r["college"] for r in rows)
        self.assertEqual(len(counts), 29)
        for college, minimum in COLLEGE_MINIMUMS.items():
            self.assertGreaterEqual(counts[college], minimum, college)
        self.assertTrue({"计算机科学与技术学院", "光电科学与工程学院"} <=
                        {r["college"] for r in rows if r["advisor_name"] == "黄河"})
        wang = next(row for row in rows if row["lab_id"] == "lab_chem_ex_127")
        self.assertIn("p.6439–6442", wang["achievements"][0])
        self.assertEqual(catalog_privacy_issues(data, verified_labs=True, catalog_name="labs_suda.json"), [])

    def test_personal_homepages_are_unique_across_advisors(self):
        owners = defaultdict(set)
        rows = read_json("data/labs/labs_suda.json")["labs"]
        for row in rows:
            url = urlsplit(row["homepage_url"].strip())
            self.assertTrue(url.hostname, row["lab_id"])
            path = url.path.rstrip("/")
            # College homepages and faculty directories are shared by design.
            if url.hostname.endswith(".suda.edu.cn") and (
                (not path and not url.query) or path.lower().endswith("/list.htm")
            ):
                continue
            owners[url.hostname, path, url.query].add((row["college"], row["advisor_name"]))
        self.assertEqual({key: names for key, names in owners.items() if len(names) > 1}, {})
        zhu = next(r for r in rows if r["lab_id"] == "lab_scst_ex_055")
        self.assertEqual(zhu["advisor_name"], "祝铭烨")
        for field in ("homepage_url", "source_url"):
            self.assertEqual(zhu[field], "https://scst.suda.edu.cn/0e/22/c30769a724514/page.htm")

    def test_expanded_labs_have_clean_fields_and_balanced_brackets(self):
        headings = re.compile(
            r"E-?mail|主要成果(?:和贡献)?|个人成果|教育背景\s*&\s*工作经历简介|学习工作经历|"
            r"^(?:具体研究方向|主要研究成果|代表性研究成果)$|^(?:学历及)?学术经历[:：]|"
            r"^应聘(?:条件|材料)|请注明[“：]", re.IGNORECASE,
        )
        pairs = {"(": ")", "（": "）", "[": "]", "【": "】"}
        for row in read_json("data/labs/labs_suda.json")["labs"]:
            if "_ex_" not in row["lab_id"]:
                continue
            for value in field_texts(row):
                self.assertNotRegex(value, headings, row["lab_id"])
                expected = []
                for char in value:
                    if char in pairs:
                        expected.append(pairs[char])
                    elif char in pairs.values():
                        self.assertEqual(expected.pop() if expected else None, char, (row["lab_id"], value))
                self.assertFalse(expected, (row["lab_id"], value))

    def test_static_catalog_and_faculty_directories(self):
        snapshot = read_json("frontend/public/demo-snapshot.json")
        rows = read_json("data/labs/labs_suda.json")["labs"]
        self.assertEqual([r["lab_id"] for r in rows], [r["lab_id"] for r in snapshot["labs"]])
        for raw, public in zip(rows, snapshot["labs"]):
            for field in ("lab_name", "research_directions", "achievements", "homepage_url", "source_url"):
                self.assertEqual(raw[field], public[field], (raw["lab_id"], field))
        self.assertEqual(snapshot["labs"], read_json("frontend/public/data-chunks/labs.json"))
        for source in (read_json("data/interactive/v6_experiences.json"), snapshot["experiences"],
                       read_json("frontend/public/data-chunks/experiences.json")):
            urls = {r["college"]: r["faculty_directory_url"] for r in source["college_directory_and_campuses"]}
            for college, url in DIRECTORIES.items():
                self.assertEqual(urls[college], url)

    def test_lab_paging_filter_resets_and_deep_link(self):
        self.run_frontend(r"""
const { ResearchLabsView } = require('./src/components/ResearchLabsView');
const rows = snapshot.labs;
const props = { profile: { major: 'cs_2025', grade: 1 }, skills: [], courses: [], onContext() {} };
let loaded = true;
workspace.useDebounced = value => value;
workspace.useRemote = (key, load, enabled = true) => {
  if (!loaded || !enabled || key === 'experiences') return {};
  if (key === 'labs-directory') return {data: rows};
  // Keep the same records across other filter changes to catch stale page selections.
  const {college, q} = JSON.parse(key);
  assert.notEqual(q, '黄河');
  return {data: college ? rows.filter(row => row.college === college) : rows};
};
const view = renderer(ResearchLabsView, props);
const cards = tree => byClass(tree, 'master-option');
const details = tree => find(tree, n => n.props.lab && n.props.profile);
const page = tree => text(label(tree, '课题组分页'));
const tree = view();
assert.equal(cards(tree).length, 36);
assert.ok(button(tree, '上一页').props.disabled);
assert.match(page(tree), /第 1 \/ 31 页.*当前展示 1–36 \/ 共 1105 条/);
const collegeOption = find(label(tree, '学院筛选'), n => n.props.value === '材料与化学化工学部');
assert.equal(text(collegeOption), '材料与化学化工学部（166）');
button(tree, '下一页').props.onClick();
assert.equal(details(view()).props.lab.lab_id, rows[36].lab_id);
assert.match(page(view()), /37–72/);
cards(view())[8].props.onClick();
assert.equal(details(view()).props.lab.lab_id, rows[44].lab_id);
button(view(), '上一页').props.onClick();
assert.equal(details(view()).props.lab.lab_id, rows[0].lab_id);
for (const change of [
  t => label(t, '学院筛选').props.onChange({target: {value: '材料与化学化工学部'}}),
  t => label(t, '校区筛选').props.onChange({target: {value: '独墅湖校区'}}),
  t => find(t, n => n.props.type === 'checkbox').props.onChange({target: {checked: true}}),
  t => button(t, 'Python').props.onClick(),
  t => label(t, '搜索导师或方向').props.onChange({target: {value: '材料'}}),
  t => button(t, '按我已会技能精准匹配').props.onClick(),
]) {
  button(view(), '下一页').props.onClick();
  assert.match(page(view()), /第 2 /);
  change(view());
  view();
  assert.match(page(view()), /第 1 \/ 5 页.*1–36 \/ 共 166 条/);
}
label(view(), '学院筛选').props.onChange({target: {value: '文学院'}});
assert.equal(cards(view()).length, 13);
assert.equal(label(view(), '课题组分页'), undefined);

const byName = renderer(ResearchLabsView, props);
label(byName(), '搜索导师或方向').props.onChange({target: {value: '黄河'}});
assert.equal(cards(byName()).length, 2);
label(byName(), '学院筛选').props.onChange({target: {value: '光电科学与工程学院'}});
assert.equal(cards(byName()).length, 1);
assert.equal(details(byName()).props.lab.lab_id, 'lab_oese_ex_005');

loaded = false;
const linkProps = {...props, initialId: rows.at(-1).lab_id};
const linked = renderer(ResearchLabsView, linkProps);
assert.equal(cards(linked()).length, 0);
loaded = true;
const last = linked();
assert.equal(cards(last).length, 25);
assert.match(page(last), /第 31 \/ 31 页.*1081–1105/);
assert.ok(button(last, '下一页').props.disabled);
assert.equal(cards(last).at(-1).props['aria-current'], 'true');
assert.equal(details(last).props.lab.lab_id, rows.at(-1).lab_id);
button(last, '上一页').props.onClick();
assert.match(page(linked()), /第 30 /);
linkProps.initialId = rows[81].lab_id;
linked();
assert.equal(cards(linked())[9].props['aria-current'], 'true');
assert.match(page(linked()), /第 3 /);
label(linked(), '搜索导师或方向').props.onChange({target: {value: '纳米'}});
linked();
assert.match(page(linked()), /第 1 /);
const detail = details(last);
for (const public_email of ['请见学院官网个人主页', '未检索到公开信息', '', 'test@suda.edu.cn']) {
  const lab = {...detail.props.lab, public_email};
  const article = renderer(detail.type, {...detail.props, lab})();
  const link = find(article, n => n.props.children === '导师或课题组主页');
  assert.equal(link.props.url, lab.homepage_url);
  assert.ok(text(article).includes(public_email.includes('@') ? public_email : '请点击「导师或课题组主页」'));
}
""")

    def test_late_plan_skills_preserve_linked_and_manual_lab_selections(self):
        self.run_frontend(r"""
const { ResearchLabsView } = require('./src/components/ResearchLabsView');
const rows = snapshot.labs;
const linked = rows.at(-1);
const props = {profile: {major: 'cs_2025', grade: 1}, initialMode: 'skill_match',
  initialId: linked.lab_id, skills: [], courses: [], onContext() {}};
const view = renderer(ResearchLabsView, props);
let pending = false;
workspace.useDebounced = value => value;
workspace.useRemote = key => {
  if (key === 'experiences') return {};
  if (key === 'labs-directory') return {data: rows};
  const filters = JSON.parse(key);
  assert.equal(filters.mode, 'skill_match');
  if (pending) return {loading: true};
  const ranked = rows.slice();
  if (filters.completed_skills.length) ranked.splice(81, 0, ranked.pop());
  if (filters.completed_skills.length === 2) ranked.splice(42, 0, ranked.splice(82, 1)[0]);
  return {data: ranked};
};
function check(id, page, offset) {
  const tree = view();
  assert.equal(find(tree, n => n.props.lab && n.props.profile).props.lab.lab_id, id);
  assert.ok(text(label(tree, '课题组分页')).includes('第 ' + page + ' / '));
  assert.equal(byClass(tree, 'master-option')[offset].props['aria-current'], 'true');
}
check(linked.lab_id, 31, 24);
// Complete the plan after the initial match response, then resolve a new request.
Promise.resolve().then(() => {
  props.skills = ['Python'];
  pending = true;
  assert.equal(byClass(view(), 'master-option').length, 0);
  pending = false;
  check(linked.lab_id, 3, 9);
  byClass(view(), 'master-option')[10].props.onClick();
  check(rows[81].lab_id, 3, 10);
  props.skills = ['Python', 'FPGA'];
  view();
  check(rows[81].lab_id, 2, 6);
  label(view(), '添加已会技能').props.onChange({target: {value: 'ROS'}});
  find(view(), n => n.type === 'form').props.onSubmit({preventDefault() {}});
  view();
  check(rows[0].lab_id, 1, 0);
  button(view(), '下一页').props.onClick();
  label(view(), '移除技能 ROS').props.onClick();
  view();
  check(rows[0].lab_id, 1, 0);
});
""")

    def test_lab_directory_loading_retry_and_local_name_search(self):
        self.run_frontend(r"""
const { ResearchLabsView } = require('./src/components/ResearchLabsView');
const view = renderer(ResearchLabsView, {profile: {major: 'cs_2025', grade: 1}, skills: [], courses: [], onContext() {}});
let directory = {loading: true};
let requested = false;
workspace.useDebounced = value => value;
workspace.useRemote = (key, load, enabled = true) => {
  if (key === 'experiences') return {};
  if (key === 'labs-directory') return directory;
  if (!enabled) return {};
  requested = true;
  return {data: []};
};
label(view(), '搜索导师或方向').props.onChange({target: {value: '黄河'}});
const loading = view();
assert.ok(find(loading, n => n.props.label?.includes('正在加载学院目录')));
assert.equal(requested, false);
assert.doesNotMatch(text(loading), /没有匹配/);
directory = {error: 'offline', retry() { directory = {loading: true}; }};
const failure = find(view(), n => n.props.message?.includes('仍可按方向检索'));
assert.equal(requested, true);
failure.props.retry();
requested = false;
view();
directory = {data: snapshot.labs};
assert.equal(byClass(view(), 'master-option').length, 2);
assert.equal(requested, false);
""")

    def test_search_escape_and_counselor_only_suspend_the_tour(self):
        self.run_frontend(r"""
const { WorkspaceShell } = require('./src/components/WorkspaceShell');
const { ExploreSpotlightTour } = require('./src/components/ExploreSpotlightTour');
const { CommandSearchModal } = require('./src/components/CommandSearchModal');
workspace.useRemote = key => ({data: key === 'majors-catalog' ? snapshot.majors_catalog : undefined});
global.HTMLElement = class {};
let dialog = null;
global.document = {activeElement: null, querySelector: selector => selector === 'dialog[open]' ? dialog : null};
const shell = renderer(WorkspaceShell);
const tour = () => find(shell(), n => n.props?.onDismiss && n.props?.targetRef);
const search = () => find(shell(), n => n.type === CommandSearchModal);
const key = (name, options = {}) => Object.assign(new Event('keydown', {cancelable: true}), {key: name}, options);
const storageKey = 'soopath-explore-tour-v1';
// First visit never auto-blocks the screen; spotlight opens on demand via 「探索指南」.
shell();
assert.equal(tour(), undefined);
button(shell(), '探索指南').props.onClick();
const props = {...tour().props};
const render = renderer(ExploreSpotlightTour, props);
assert.equal(props.open, true);
render();
const prevented = key('Escape');
prevented.preventDefault();
window.dispatchEvent(prevented);
window.dispatchEvent(key('Escape', {isComposing: true}));
dialog = {};
window.dispatchEvent(key('Escape'));
dialog = null;
assert.equal(tour().props.open, true);
const shortcut = key('k', {ctrlKey: true});
window.dispatchEvent(shortcut);
assert.ok(shortcut.defaultPrevented);
assert.equal(search().props.open, true);
assert.equal(tour(), undefined);
props.open = false;
assert.equal(render(), null);
dialog = {};
window.dispatchEvent(key('Escape'));
search().props.onClose();
dialog = null;
assert.equal(search().props.open, false);
assert.equal(tour(), undefined);
assert.equal(records.has(storageKey), false);
button(shell(), '探索指南').props.onClick();
assert.equal(tour().props.open, true);
button(shell(), '辅导员脱敏看板').props.onClick();
assert.equal(tour(), undefined);
button(shell(), '学生端').props.onClick();
assert.equal(tour(), undefined);
assert.equal(records.has(storageKey), false);
""")

    def test_student_spotlight_and_navigation(self):
        self.run_frontend(r"""
const { WorkspaceShell } = require('./src/components/WorkspaceShell');
const { ExploreSpotlightTour } = require('./src/components/ExploreSpotlightTour');
const { ConversationalHubView } = require('./src/components/ConversationalHubView');
workspace.useRemote = key => ({data: key === 'majors-catalog' ? snapshot.majors_catalog : undefined});
global.document = {documentElement: {clientWidth: 1280}, querySelector: () => null, body: {}, activeElement: null};
Object.assign(window, {innerWidth: 1280, innerHeight: 800, cancelAnimationFrame() {}});
const storageKey = 'soopath-explore-tour-v1';
const shell = renderer(WorkspaceShell);
const tour = tree => find(tree, n => n.props?.onDismiss && n.props?.targetRef);
const target = tree => find(tree, n => n.props['data-spotlight-target'] === 'true');
const chat = tree => find(tree, n => n.type === ConversationalHubView).props.active;
const first = shell();
assert.equal(chat(first), true);
assert.equal(tour(first), undefined);
const groups = byClass(target(first), 'workspace-nav-group');
assert.deepEqual(groups.map(n => n.props['aria-label']), ['学业与能力探索', '升学 · 体制 · 奖助政策']);
const menus = tree => all(target(tree), n => n.type === 'button');
assert.equal(menus(first).length, 7);
assert.equal(button(target(first), 'AI 引导访谈参谋'), undefined);
// Open spotlight on demand via the top-bar button
button(first, '探索指南').props.onClick();
const opened = shell();
const props = {...tour(opened).props};
assert.equal(target(opened).ref, props.targetRef);
const sidebar = {getBoundingClientRect: () => ({top: 64, bottom: 800})};
let rect = {left: 12, right: 247, top: 280, bottom: 684};
let scrollOptions, scheduled, observed;
global.ResizeObserver = class { constructor(callback) { observed = callback; } observe() {} disconnect() {} };
window.requestAnimationFrame = callback => { scheduled = callback; return 1; };
props.targetRef.current = {
  parentElement: {parentElement: sidebar, getBoundingClientRect: () => window.innerWidth > 767
    ? {left: 12, right: 247, top: 92, bottom: 684} : {left: 8, right: 382, top: 161, bottom: 204}},
  getBoundingClientRect: () => rect,
  scrollIntoView: options => { scrollOptions = options; rect = {...rect, left: 8, right: 1408}; },
};
// Supply the card DOM ref before the hook harness flushes the child's effects.
const card = {offsetHeight: 500, focus() {}};
const useRef = react.useRef;
const render = renderer(ExploreSpotlightTour, props);
function draw() {
  props.open = Boolean(tour(shell())?.props.open);
  react.useRef = value => useRef(value === null ? card : value);
  try { return render(); } finally { react.useRef = useRef; }
}
draw();
const visible = draw();
assert.equal(find(visible, n => n.props.role === 'dialog').props['aria-modal'], 'false');
assert.equal(byClass(visible, 'spotlight-shade').length, 4);
assert.deepEqual(byClass(visible, 'spotlight-frame')[0].props.style, {top: 272, height: 420, left: 4, width: 251});
assert.equal(records.has(storageKey), false);
window.innerHeight = 180;
window.dispatchEvent(new Event('resize'));
scheduled();
const landscape = draw();
assert.equal(byClass(landscape, 'spotlight-card')[0].props.style.top, 10);
assert.ok(button(landscape, '定位回高亮入口'));
assert.equal(scrollOptions, undefined);
window.innerHeight = 800;
window.innerWidth = document.documentElement.clientWidth = 390;
rect = {left: 530, right: 1930, top: 164, bottom: 201};
window.dispatchEvent(new Event('resize'));
scheduled();
assert.equal(scrollOptions, undefined);
const lost = draw();
assert.equal(byClass(lost, 'spotlight-frame').length, 0);
assert.equal(byClass(lost, 'spotlight-shade')[2].props.style.width, 8);
assert.equal(byClass(lost, 'spotlight-shade')[3].props.style.left, 382);
button(lost, '定位回高亮入口').props.onClick();
assert.deepEqual(scrollOptions, {behavior: 'smooth', inline: 'start', block: 'nearest'});
window.dispatchEvent(new Event('scroll'));
scheduled();
const mobile = draw();
assert.deepEqual(byClass(mobile, 'spotlight-frame')[0].props.style, {top: 164, height: 37, left: 8, width: 374});
assert.ok(byClass(mobile, 'spotlight-card')[0].props.style.top > 209);
assert.match(text(mobile), /可左右滑动顶部导航条查看更多资源入口。/);
scrollOptions = undefined;
rect = {...rect, left: -801, right: 599};
window.dispatchEvent(new Event('scroll'));
window.innerHeight = 240;
window.dispatchEvent(new Event('resize'));
observed([{target: props.targetRef.current}]);
scheduled();
const short = draw();
assert.equal(scrollOptions, undefined);
assert.equal(byClass(short, 'spotlight-card')[0].props.style.top, 10);
assert.equal(byClass(short, 'spotlight-frame')[0].props.style.width, 374);
rect = {...rect, left: 374, right: 1774};
window.dispatchEvent(new Event('scroll'));
scheduled();
assert.ok(button(draw(), '定位回高亮入口'));
window.innerHeight = 800;
function closed() {
  assert.equal(draw(), null);
  assert.equal(records.get(storageKey), '1');
}
function reopen() {
  button(shell(), '探索指南').props.onClick();
  draw();
  const panel = draw();
  assert.equal(byClass(panel, 'spotlight-shade').length, 4);
  return panel;
}
window.dispatchEvent(Object.assign(new Event('keydown'), {key: 'Escape'}));
closed();
assert.equal(chat(shell()), true);
button(reopen(), '我知道了，留在当前页').props.onClick();
assert.deepEqual(scrollOptions, {inline: 'start', block: 'nearest'});
closed();
assert.equal(chat(shell()), true);
label(reopen(), '关闭探索指南').props.onClick();
closed();
byClass(reopen(), 'spotlight-shade')[0].props.onClick();
closed();
button(reopen(), '先看培养方案与学分').props.onClick();
closed();
assert.equal(menus(shell())[0].props['aria-current'], 'page');
for (let i = 0; i < 7; i++) {
  reopen();
  menus(shell())[i].props.onClick();
  closed();
  assert.equal(menus(shell())[i].props['aria-current'], 'page');
}
const returnVisit = renderer(WorkspaceShell);
assert.equal(tour(returnVisit()), undefined);
button(shell(), '辅导员脱敏看板').props.onClick();
assert.equal(tour(shell()), undefined);
assert.equal(button(shell(), '探索指南'), undefined);
""")


if __name__ == "__main__":
    unittest.main()
