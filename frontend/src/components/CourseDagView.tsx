"use client";

import { useContext, useEffect, useMemo, useState } from "react";
import dagre from "@dagrejs/dagre";
import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Check, GitFork, LockKeyhole, Mouse, Plus, Route } from "lucide-react";
import { accounting, getCourseType, roundCredits, safeCredit } from "@/lib/academicCredits";
import type { ManualCredits } from "@/lib/workspace";
import { api } from "@/lib/api";
import { explainOutletSkillMatches } from "@/lib/matching";
import { grades, safeText, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import { entityQuestion, type AdvisorContext, type AskAdvisor, type ResourceTarget } from "@/types/navigation";
import type { CourseNodeStatus, CourseTreeNode, PoliciesBundle } from "@/types/api";
import { openPolicySection, RecordFields } from "./PoliciesHubView";
import { AchievementContext, BulletList, DataNote, Empty, Failure, Loading, MajorPicker, MajorSelect, Meter, PageHeading, Source, Tags } from "./WorkspaceUI";

const nodeWidth = 186;
const nodeHeight = 79;
const columnWidth = 224;

type CourseData = {
  course: CourseTreeNode;
  status: CourseNodeStatus;
  selected: boolean;
  dimmed: boolean;
  toggle: (id: string) => void;
};
type CourseNode = Node<CourseData, "course">;
type SemesterNode = Node<{ title: string }, "semester">;

const statusDetails = {
  completed: { label: "已修", icon: Check, color: "pine" },
  unlocked: { label: "当前可修", icon: Plus, color: "lake" },
  locked_by_prereq: { label: "先修未满足", icon: LockKeyhole, color: "neutral" },
} as const;

function CourseCard({ data }: NodeProps<CourseNode>) {
  const { course, status, selected, dimmed, toggle } = data;
  const { label, icon: Icon, color } = statusDetails[status];
  return <div className={`course-node course-node-${color} ${selected ? "course-selected" : ""} ${dimmed ? "course-dimmed" : ""}`}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <button type="button" className="nodrag nopan cursor-pointer" aria-pressed={status === "completed"}
      aria-label={`${course.name}，${course.credits} 学分，第 ${course.recommended_semester} 学期，${label}。点击切换修读状态`}
      onClick={(event) => { event.stopPropagation(); toggle(course.course_id); }}>
      <span className="course-name" title={course.name}>{course.name}</span>
      <span className="course-meta">
        <span>{course.credits} 学分 · 第 {course.recommended_semester} 学期</span>
        <span className="course-status"><Icon size={11} /> {label}</span>
      </span>
    </button>
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </div>;
}

function SemesterLabel({ data }: NodeProps<SemesterNode>) {
  return <div className="semester-label">{data.title}</div>;
}

const nodeTypes = { course: CourseCard, semester: SemesterLabel };

function layoutCourses(courses: CourseTreeNode[]) {
  const graph = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: "LR", ranksep: 40, nodesep: 24 });
  courses.forEach((course) => graph.setNode(course.course_id, { width: nodeWidth, height: nodeHeight }));
  courses.forEach((course) => course.prerequisites.forEach((id) => {
    if (graph.hasNode(id) && id !== course.course_id) graph.setEdge(id, course.course_id);
  }));
  dagre.layout(graph);

  const semesters = Array.from(new Set(courses.map((course) => course.recommended_semester))).sort((a, b) => a - b);
  return {
    semesters,
    positions: semesters.flatMap((semester, column) => courses
      .filter((course) => course.recommended_semester === semester)
      .sort((a, b) => graph.node(a.course_id).y - graph.node(b.course_id).y)
      .map((course, row) => ({ course, x: column * columnWidth, y: row * (nodeHeight + 23) + 47 }))),
    edges: graph.edges(),
  };
}

function follow(start: string, links: Map<string, string[]>) {
  const visited = new Set<string>();
  const pending = [start];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(links.get(id) ?? []));
  }
  return visited;
}

export function CourseDagView({ profile, completed, onToggle, onMajor, onOpen, focusCredits, focusSectionId, onSetCompleted, manual, onManual, onAsk, onContext }: {
  onAsk?: AskAdvisor; onContext?: AdvisorContext;
  profile: Profile; completed: string[]; onToggle: (id: string) => void; onSetCompleted: (ids: string[]) => void;
  manual: ManualCredits; onManual: (next: ManualCredits) => void; onMajor: (id: string) => void;
  onOpen: (target: ResourceTarget) => void; focusCredits?: boolean; focusSectionId?: string;
}) {
  const catalog = useRemote("majors-catalog", () => api.getMajorsCatalog());
  return <>
    <PageHeading title="培养方案与学分计分表" description="检索培养方案、核心课路径、毕业学分与转专业指引。" />
    <section className="studio-panel space-y-3 p-4">
      <h2 className="section-title">全校 {catalog.data?.colleges.length ?? 29} 学院 · {catalog.data?.total ?? 143} 个专业</h2>
      <MajorPicker label="当前培养方案专业" value={profile.major} onChange={onMajor} />
    </section>
    <MajorCurriculum onAsk={onAsk} onContext={onContext} key={profile.major + "-" + profile.grade} profile={profile} completed={completed} onToggle={onToggle}
      onOpen={onOpen} focusCredits={focusCredits} focusSectionId={focusSectionId} onSetCompleted={onSetCompleted} manual={manual} onManual={onManual} />
  </>;
}

function MajorCurriculum({ profile, completed, onToggle, onOpen, focusCredits, focusSectionId, onSetCompleted, manual, onManual, onAsk, onContext }: {
  onAsk?: AskAdvisor; onContext?: AdvisorContext;
  profile: Profile; completed: string[]; onToggle: (id: string) => void; onSetCompleted: (ids: string[]) => void;
  manual: ManualCredits; onManual: (next: ManualCredits) => void; onOpen: (target: ResourceTarget) => void; focusCredits?: boolean; focusSectionId?: string;
}) {
  const [term, setTerm] = useState<number>();
  const [target, setTarget] = useState("");
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState<"credits" | "courses" | "graph">("credits");
  const { unlockBadge } = useContext(AchievementContext);
  useEffect(() => { if (completed.length >= 3) unlockBadge("credit_master"); }, [completed.length, unlockBadge]);
  const [recommended, setRecommended] = useState(false);
  const [courseSemester, setCourseSemester] = useState(0);
  const [module, setModule] = useState("");
  const [type, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const plan = useRemote(profile.major, () => api.getMajorPlan(profile.major));
  const lastSemester = 2 * undergraduateYears(plan.data?.duration_years);
  const semester = Math.min(term ?? (profile.grade * 2 - 1), plan.data ? lastSemester : 10);
  const query = {
    major_id: profile.major, current_semester: semester, completed_course_ids: completed,
    target_transfer_major_id: target || null,
  };
  const academic = useRemote(JSON.stringify(query), () => api.previewAcademic(query), !!plan.data);
  const outlets = useRemote(profile.major, () => api.listOutlets({ major_id: profile.major }));
  const ownedSkills = [...(profile.knownSkills ?? []),
    ...(plan.data?.courses.filter((course) => completed.includes(course.course_id)).flatMap((course) => course.skills_gained) ?? [])];
  const topOutlets = (outlets.data ?? []).map((row) => {
    const { matched, required } = explainOutletSkillMatches(row, ownedSkills);
    return { row, similarity: matched.length / Math.max(1, required.length) };
  }).sort((a, b) => b.similarity - a.similarity).slice(0, 4);
  const transferSource = useRemote(target, () => api.getMajorPlan(target), Boolean(target));
  const data = academic.data ?? (academic.previous?.major_id === profile.major ? academic.previous : undefined);
  const courses = data?.course_nodes;
  const detailed = data?.has_detailed_dag;
  const layout = useMemo(() => layoutCourses(tab === "graph" && detailed ? courses ?? [] : []), [courses, tab, detailed]);
  const selectedCourse = courses?.find((course) => course.course_id === selected);
  useEffect(() => {
    onContext?.(selectedCourse?.name ?? "", selectedCourse && "cand_course_" + selectedCourse.course_id);
  }, [onContext, selectedCourse?.name, selectedCourse?.course_id]);
  function askButton(course: { course_id: string; name: string }) {
    const id = "cand_course_" + course.course_id;
    return onAsk && <button type="button" className="text-link text-xs" onClick={() =>
      onAsk(entityQuestion(course.name, id), id)}>问参谋 · 先修与后续课程</button>;
  }
  const names = new Map(courses?.map((course) => [course.course_id, course.name]));
  const prerequisiteLinks = new Map(courses?.map((course) => [course.course_id, course.prerequisites]));
  const successorLinks = new Map<string, string[]>();
  layout.edges.forEach(({ v, w }) => successorLinks.set(v, [...(successorLinks.get(v) ?? []), w]));
  const ancestors = follow(selected, prerequisiteLinks);
  const descendants = follow(selected, successorLinks);

  const toggle = (id: string) => {
    setSelected(id);
    onToggle(id);
  };
  const nodes: (CourseNode | SemesterNode)[] = [
    ...layout.semesters.map((group, index): SemesterNode => ({
      id: `semester-${group}`, type: "semester", position: { x: index * columnWidth, y: 0 },
      data: { title: `第 ${group} 学期` }, selectable: false,
    })),
    ...layout.positions.map(({ course, x, y }): CourseNode => ({
      id: course.course_id, type: "course", position: { x, y }, width: nodeWidth, height: nodeHeight,
      data: {
        course, toggle, selected: course.course_id === selected,
        dimmed: Boolean(selected) && !ancestors.has(course.course_id) && !descendants.has(course.course_id),
        status: completed.includes(course.course_id) ? "completed" :
          course.prerequisites.every((id) => completed.includes(id)) ? "unlocked" : "locked_by_prereq",
      },
    })),
  ];
  const edges = layout.edges.map(({ v, w }): Edge => {
    const highlighted = (ancestors.has(v) && ancestors.has(w)) || (descendants.has(v) && descendants.has(w));
    return {
      id: `${v}→${w}`, source: v, target: w, type: "smoothstep", selectable: false,
      style: { stroke: highlighted ? "#255C99" : "#98A8B9", strokeWidth: highlighted ? 2.3 : 1.35, opacity: !selected || highlighted ? 1 : .4 },
    };
  });
  const diff = academic.data?.transfer_diff;
  const activePlan = plan.data;
  const totals = activePlan ? accounting(activePlan, completed, manual) : undefined;
  const terms = Array.from({ length: lastSemester }, (_, i) => i + 1);
  const courseList = activePlan?.courses ?? [];
  const modules = Array.from(new Set(courseList.map((row) => row.module))).filter(Boolean);
  const completedIds = new Set(completed);
  const visible = courseList.filter((row) => (recommended ? (row.recommended_semester === semester || row.recommended_semester === semester + 1)
    && !completedIds.has(row.course_id) && row.prerequisites.every((id) => completedIds.has(id))
    : (!courseSemester || row.recommended_semester === courseSemester))
    && (!module || row.module === module) && (!type || getCourseType(row) === type)
    && [row.name, row.course_id, ...row.skills_gained].some((value) =>
      value.normalize("NFKC").toLowerCase().includes(keyword.normalize("NFKC").trim().toLowerCase())))
    .sort((a, b) => a.recommended_semester - b.recommended_semester);

  return <>
    {plan.error && <Failure message={plan.error} retry={plan.retry} />}
    {focusCredits && <CreditRules expanded={!focusSectionId} focusId={focusSectionId} />}
    {plan.data && <label className="inline-flex items-center gap-2 text-sm text-ink-secondary">当前学期
        <select className="studio-input" value={semester} onChange={(event) => setTerm(Number(event.target.value))}>
          {Array.from({ length: lastSemester }, (_, index) => index + 1)
            .map((period) => <option key={period} value={period}>第 {period} 学期</option>)}
        </select>
      </label>}
    {academic.error && <Failure message={academic.error} retry={academic.retry} />}
    {academic.loading && !data && <Loading label="正在加载培养方案与课程先修关系…" />}
    {data && <>
      <div className="academic-summary studio-panel">
        <div className="flex items-center gap-3">
          <span className="feature-icon"><GitFork size={20} /></span>
          <div><div className="font-semibold">{data.major_name} · {grades[profile.grade - 1]}</div>
            <div className="text-xs text-ink-muted">{data.college}</div></div>
        </div>
        <div className="academic-summary-stat"><p className="text-xs text-ink-muted">已修学分 / 毕业要求</p>
          <p className="text-xl font-semibold tabular-nums">{totals?.total ?? data.completed_credits} / {data.total_credits_required}</p></div>
        <div className="academic-summary-stat"><p className="mb-2 text-xs text-ink-muted">毕业进度 <strong className="tabular-nums">{totals?.progress ?? data.completion_pct}%</strong></p>
          <Meter value={totals?.progress ?? data.completion_pct} label="毕业学分进度" /></div>
        <div className="academic-summary-stat"><p className="text-xs text-ink-muted">已勾修课程 · 学制</p>
          <p className="text-xl font-semibold tabular-nums">{totals?.courses.length ?? completed.length} 门 / {activePlan?.duration_years ?? lastSemester / 2} 年</p></div>
      </div>
      {plan.data && <section className="studio-panel space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={detailed ? "studio-tag studio-tag-lake" : "studio-tag studio-tag-ginkgo"}>{detailed ? "精确学期 DAG" : "目录学年路径"}</span>
          <span className="text-sm">{plan.data.degree} · {plan.data.duration_years} 年制</span>
          <Source value={plan.data} compact />
        </div>
        {plan.data.credits_note && <p className="text-sm text-ink-secondary">{safeText(plan.data.credits_note)}</p>}
      </section>}
      <nav className="section-tabs studio-panel" aria-label="培养方案视图">
        <button type="button" aria-pressed={tab === "credits"} onClick={() => setTab("credits")}>学分统计计分表</button>
        <button type="button" aria-pressed={tab === "courses"} onClick={() => setTab("courses")}>分学期课程清单与勾修表</button>
        <button type="button" aria-pressed={tab === "graph"} onClick={() => setTab("graph")}>先修依赖图谱</button>
      </nav>
      {tab === "credits" && totals && activePlan && <section className="studio-panel">
        <div className="section-bar flex-wrap">
          <h2 className="section-title">学分统计计分表</h2>
          <span className="studio-tag studio-tag-lake">{detailed ? "28 专业精确先修 DAG" : "143 专业目录分学期计分表"}</span>
        </div>
        <div className="flex flex-wrap gap-2 p-4">
          <button className="studio-primary" type="button" onClick={() => onSetCompleted(Array.from(new Set([...completed, ...courseList
            .filter((row) => row.recommended_semester <= semester && getCourseType(row) === "必修").map((row) => row.course_id)])))}>
            一键勾选前 {semester} 学期必修课
          </button>
          <button className="studio-button" type="button" disabled={!completed.length} onClick={() => onSetCompleted([])}>清空本专业勾选</button>
        </div>
        {totals.partialLedger && <p className="studio-callout amber mx-4 mb-4">
          当前方案为先修骨干或代表课程表，已列 {totals.listedCredits} 学分，距毕业总学分要求另有 {totals.unlistedCredits} 学分。
          请按实际修读记录补录课表未列出的课程学分。毕业资格待教务系统执行计划核实。
        </p>}
        <div className="table-scroll"><table className="studio-table credit-table tabular-nums">
          <thead><tr>{["培养模块", "毕业要求学分", "课表已列学分", "课程勾选", "补录与折抵", "计入毕业", "仍缺学分", "进度与状态"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{totals.rows.map((row, index) => {
            const module = activePlan.modules[index];
            return <tr key={module.module_id || module.module_name}><th scope="row">{row.module_name}</th><td>{row.required_credits}</td>
              <td>{row.listedCredits}</td><td>{row.completed_credits}</td><td>{row.added}</td>
              <td>{row.counted}{row.excess > 0 && <small>（超修 +{row.excess}）</small>}</td><td>{row.remaining}</td>
              <td><Meter value={row.required_credits ? row.counted / row.required_credits * 100 : 100} label={row.module_name} tone={row.remaining ? "lake" : "pine"} />
                <small className={row.remaining ? "text-ginkgo" : "text-pine"}>{row.remaining ? "仍需修读" : "录入学分达标"}</small></td></tr>;
          })}</tbody>
          <tfoot><tr><th scope="row">毕业学分合计</th><td>{data.total_credits_required}</td><td>{totals.listedCredits}</td><td>{totals.checkedCredits}</td>
            <td>{totals.manualCredits}</td><td>{totals.total}</td><td>{roundCredits(Math.max(0, data.total_credits_required - totals.total))}</td>
            <td>{totals.progress}%</td></tr></tfoot>
        </table></div>
        <div className="space-y-3 border-t border-stone p-4">
          <h3 className="section-title">苏大毕业硬指标实时核验</h3>
          <div className="flex flex-wrap gap-2" aria-live="polite">
            {[
              [totals.general >= 10, `通识选修 ${totals.general}/10 学分`],
              [totals.culture >= 2, `文化与艺术 ${totals.culture}/2 学分`],
              [totals.seminar, "新生研讨课"],
              [totals.labor >= 1, `劳动教育 ${totals.labor}/1 学分`],
              [totals.total >= data.total_credits_required, "录入总学分达到要求"],
            ].map(([pass, name]) => <span key={String(name)} className={`studio-tag studio-tag-${pass ? "pine" : "ginkgo"} tabular-nums`}>
              {pass ? "✓" : "待达标"} {name}</span>)}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {([["generalElective", "课表外通识选修学分（目标 ≥10）", 100], ["cultureArt", "其中文化与艺术/美育（目标 ≥2）", totals.manual.generalElective],
              ["innovation", "创新创业折抵学分（0–10）", 10]] as const).map(([key, label, max]) => <label key={key} className="text-sm">
              {label}<input className="studio-input mt-1 w-full tabular-nums" type="number" min="0" max={max} step="0.01" value={totals.manual[key]}
                onChange={(event) => {
                  const next = { ...manual, ...totals.manual, [key]: safeCredit(event.target.valueAsNumber, max) };
                  next.cultureArt = safeCredit(next.cultureArt, next.generalElective);
                  onManual(next);
                }} /></label>)}
          </div>
          <p className="text-xs text-ink-muted">美育计入通识选修一次。按苏大双创学分折抵细则，最多 10 学分可用于折抵通选或专业选修缺口。</p>
          {totals.rows.some((row) => row.supplementLimit > 0) && <fieldset className="grid gap-3 md:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold">已修但未列入课表的模块学分（通选按上方单独填报）</legend>
            {totals.rows.map((row, index) => {
              if (row.supplementLimit <= 0) return null;
              const module = activePlan.modules[index];
              const key = module.module_id || module.module_name;
              return <label className="text-sm" key={key}>{row.module_name}
                <input className="studio-input mt-1 w-full tabular-nums" type="number" min="0" max={row.supplementLimit}
                  step="0.01" value={row.supplement} onChange={(event) => onManual({
                    ...manual, moduleSupplements: { ...manual.moduleSupplements, [key]: safeCredit(event.target.valueAsNumber, row.supplementLimit) },
                  })} />
              </label>;
            })}
          </fieldset>}
        </div>
        <div className="grid gap-4 border-t border-stone p-4 lg:grid-cols-2">
          <div><h3 className="section-title mb-2">本专业专属培养亮点</h3><BulletList items={data.curriculum_highlights ?? activePlan.curriculum_highlights ?? []} /></div>
          <div className="space-y-2"><h3 className="section-title">本专业核心习得能力</h3><Tags items={data.major_core_skills ?? activePlan.major_core_skills ?? []} color="lake" />
            <button type="button" className="studio-button" onClick={() => onOpen({ view: "labs", id: "", mode: "undecided_major_infer" })}>用本专业能力匹配全校课题组 →</button></div>
        </div>
      </section>}
      {tab === "courses" && <section className="studio-panel">
        <div className="flex flex-wrap gap-2 border-b border-stone p-4">
          <button type="button" className="studio-button" aria-pressed={recommended} onClick={() => setRecommended(!recommended)}>下学期推荐选课清单</button>
          <select disabled={recommended} className="studio-input" aria-label="筛选学期" value={courseSemester} onChange={(event) => setCourseSemester(Number(event.target.value))}>
            <option value={0}>全部学期</option>{terms.map((term) => <option key={term} value={term}>第 {term} 学期</option>)}
          </select>
          <select className="studio-input" aria-label="筛选模块" value={module} onChange={(event) => setModule(event.target.value)}>
            <option value="">全部模块</option>{modules.map((value) => <option key={value}>{value}</option>)}
          </select>
          <select className="studio-input" aria-label="筛选课程类型" value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">全部类型</option>{Array.from(new Set(["必修", "限选", "任选", "实践", ...courseList.map(getCourseType)])).map((value) => <option key={value}>{value}</option>)}
          </select>
          <input className="studio-input" aria-label="搜索课程和技能" placeholder="搜索课程或技能" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
        </div>
        <div className="table-scroll"><table className="studio-table tabular-nums">
          <thead><tr>{["已修", "课程", "学期", "培养模块", "类型", "学分", "习得技能"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{visible.map((row) => <tr key={row.course_id}>
            <td><input type="checkbox" checked={completed.includes(row.course_id)} aria-label={`标记已修 ${row.name}`} onChange={() => onToggle(row.course_id)} /></td>
            <th scope="row">{row.name}<div>{askButton(row)}</div></th><td>{row.recommended_semester}</td><td>{row.module}</td>
            <td><span className="studio-tag studio-tag-neutral whitespace-nowrap">{getCourseType(row)}</span></td><td>{row.credits}</td><td><Tags items={row.skills_gained} color="lake" /></td>
          </tr>)}</tbody>
        </table></div>
        {!visible.length && <div className="p-4"><Empty>没有符合筛选条件的课程。</Empty></div>}
      </section>}
      {tab === "graph" && (detailed ? <section className="studio-panel min-w-0" aria-label="课程先修关系">
          <div className="section-bar flex-wrap">
            <div><h2 className="section-title">课程先修关系</h2>
              <p className="mt-1 text-xs text-ink-muted">点击标记已修，拖动画布或滚动缩放</p></div>
            <div className="flex flex-wrap gap-1.5" aria-label="课程状态图例">
              {Object.values(statusDetails).map(({ label, icon: Icon, color }) =>
                <span className={`studio-tag studio-tag-${color}`} key={label}><Icon size={12} />{label}</span>)}
            </div>
          </div>
          {nodes.length ? <div className="course-flow">
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} defaultViewport={{ x: 24, y: 20, zoom: .78 }}
              minZoom={.22} maxZoom={2} nodesDraggable={false} nodesConnectable={false}
              nodesFocusable={false} edgesFocusable={false} elementsSelectable={false} zoomOnDoubleClick={false}
              onNodeClick={(_, node) => { if (node.type === "course") toggle(node.id); }}
              ariaLabelConfig={{ "controls.ariaLabel": "图谱控制", "controls.zoomIn.ariaLabel": "放大",
                "controls.zoomOut.ariaLabel": "缩小", "controls.fitView.ariaLabel": "查看全图" }}>
              <Background variant={BackgroundVariant.Dots} color="#CBD2DC" gap={19} size={1.15} />
              <Controls showInteractive={false} position="top-right" />
            </ReactFlow>
          </div> : <div className="p-4"><Empty>当前培养方案暂无课程节点。</Empty></div>}
          <div className="flex min-h-[58px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-stone px-4 py-3 text-xs leading-5 text-ink-secondary" aria-live="polite">
            {selectedCourse ? <>
              <span className="font-semibold text-ink">{selectedCourse.name}</span>
              <span>先修课程 {selectedCourse.prerequisites.map((id) => names.get(id) ?? id).join("、") || "无"}</span>
              <span>后续依赖 {descendants.size - 1} 门</span>
              {askButton(selectedCourse)}
              <button type="button" className="text-link" onClick={() => setSelected("")}>清除高亮</button>
            </> : <><Mouse size={14} /> 选择一门课程，查看前置依赖及后续解锁路径。</>}
            {(academic.loading || academic.error) && <span className="ml-auto text-ginkgo">{academic.loading ? "正在重算学分与解锁链…" : "学分与解锁统计尚未更新"}</span>}
          </div>
        </section> : <section className="studio-panel min-w-0">
          <div className="section-bar"><h2 className="section-title">分学期课程板</h2><Source value={activePlan} compact /></div>
          <p className="px-4 py-3 text-sm text-ink-muted">学期与课程来自专业目录培养方案。开课和先修安排以学院与教务系统为准。</p>
          <div className="semester-board">{terms.map((term) => <section key={term} className="space-y-2">
            <h3 className="border-b border-stone pb-2 text-sm font-semibold">第 {term} 学期</h3>
            {courseList.filter((row) => row.recommended_semester === term).map((row) => <button type="button" key={row.course_id}
              className="studio-button w-full justify-between text-left" aria-pressed={completed.includes(row.course_id)}
              onClick={() => onToggle(row.course_id)}><span>{completed.includes(row.course_id) ? "✓ " : ""}{row.name}</span>
              <span className="shrink-0 text-xs tabular-nums">{row.credits} 学分</span></button>)}
          </section>)}</div>
        </section>)}
      {!focusCredits && <CreditRules />}
      <div className="grid gap-4 lg:grid-cols-2">
          <section className="studio-panel">
            <div className="section-bar"><h2 className="section-title">转专业学分置换</h2><Route size={17} className="text-lake" /></div>
            <div className="space-y-3 p-4 text-sm">
              <div className="[&_select]:w-full"><MajorSelect label="目标专业" value={target} onChange={setTarget} allLabel="选择目标专业" exclude={profile.major} /></div>
              {!target && Boolean(plan.data?.transfer_rules?.tips.length) && <BulletList items={plan.data?.transfer_rules?.tips ?? []} />}
              {!target && <p className="text-xs leading-5 text-ink-muted">选择目标专业，查看转入门槛与核心课补修清单。</p>}
              {target && academic.loading && <p role="status" className="text-ink-muted">正在计算置换结果…</p>}
              {target && diff && <>
                <dl className="studio-definition">
                  <div><dt>绩点门槛</dt><dd>{safeText(diff.gpa_requirement)}</dd></div>
                  <div><dt>考核方式</dt><dd>{safeText(diff.assessment_method)}</dd></div>
                  {detailed && transferSource.data?.has_detailed_dag && <>
                    <div><dt>可置换 · {diff.recognized_credits} 学分</dt><dd><Tags items={diff.recognized_courses} color="pine" /></dd></div>
                    <div><dt>补修学分负荷预警</dt><dd><span className={`studio-tag studio-tag-${diff.makeup_credits <= 12 ? "pine" : diff.makeup_credits <= 24 ? "ginkgo" : "dongwu"}`}>
                      {diff.makeup_credits <= 12 ? "≤12 学分 · 轻松衔接" : diff.makeup_credits <= 24 ? "13–24 学分 · 负荷适中，建议大二合理排课" : ">24 学分 · 高负荷预警，建议提前与接收学院确认补修计划"}</span></dd></div>
                    <div><dt>待补核心课 · {diff.makeup_credits} 学分</dt><dd><Tags items={diff.required_makeup_courses} /></dd></div>
                  </>}
                </dl>
                <BulletList items={diff.tips} />
                {transferSource.data && <Source value={transferSource.data} />}
                {transferSource.error && <Failure message={transferSource.error} retry={transferSource.retry} />}
              </>}
            </div>
          </section>
        <section className="studio-panel p-4"><h2 className="section-title mb-3">已获技能</h2>
          <Tags items={Array.from(new Set((totals?.courses ?? []).flatMap((row) => row.skills_gained)))} color="pine" /></section>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="studio-panel space-y-3 p-4"><h2 className="section-title">考研科目与报考方向参考</h2>
          <p className="text-sm leading-6">{safeText(plan.data?.postgrad_exam_focus || "请按报考院校与方向核对招生目录。")}</p>
          <Source value={plan.data} compact />
        </section>
        <section className="studio-panel space-y-3 p-4"><div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">相关工作岗位 {outlets.data ? `· ${outlets.data.length} 个` : ""}</h2>
          <button className="studio-button" type="button" onClick={() => onOpen({ view: "outlets", id: "major" })}>查看本专业全部岗位 →</button>
        </div>
          {outlets.error && <Failure message={outlets.error} retry={outlets.retry} />}
          {outlets.loading && <Loading />}
          {topOutlets.length ? topOutlets.map(({ row }) =>
            <button key={row.outlet_id} type="button" className="studio-v7-card w-full text-left"
              onClick={() => onOpen({ view: "outlets", id: row.outlet_id })}>
              <strong>{safeText(row.title)}</strong><Tags items={[row.degree_preference ?? "", row.suzhou_ecosystem_fit ?? ""].filter(Boolean)} color="pine" />
            </button>)
            : <Tags items={plan.data?.recommended_career_keywords ?? []} />}
          <Source value={plan.data} compact />
        </section>
      </div>
      <DataNote target={{ type: "major", id: data.major_id }}><Source value={data.provenance} /></DataNote>
    </>}
    {!data && <DataNote target={{ type: "major", id: profile.major }} />}
  </>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const creditSections = [
  "general_education_required", "general_education_electives", "freshman_seminar",
  "innovation_and_practice", "graduation_and_credit_system",
] as const;

export function CurriculumCreditSections({ bundle, expanded }: { bundle: PoliciesBundle; expanded?: boolean }) {
  const rules = bundle.curriculum_credit_rules;
  const elective = record(rules.general_education_electives);
  const categories = Array.isArray(elective.mandatory_category_requirements) ? elective.mandatory_category_requirements : [];
  const art = record(categories.find((category) => record(category).is_hard_requirement === true));
  const seminar = record(rules.freshman_seminar);
  const source = bundle.metadata.curriculum_credit_rules;
  return <div className="space-y-4 p-4">
    <div className="grid gap-3 sm:grid-cols-3">
      {typeof elective.total_credits_required === "number" && <div className="border-l-2 border-lake bg-canvas p-3">
        <strong>{elective.total_credits_required} 学分</strong><p className="text-sm">{String(elective.section_title ?? "通识选修")}</p>
      </div>}
      {typeof art.min_credits === "number" && <div className="border-l-2 border-lake bg-canvas p-3">
        <strong>至少 {art.min_credits} 学分</strong><p className="text-sm">{safeText(String(art.category_name ?? ""))}</p>
      </div>}
      {typeof seminar.typical_credits === "string" && <div className="border-l-2 border-lake bg-canvas p-3">
        <strong>{safeText(seminar.typical_credits)}</strong><p className="text-sm">{safeText(String(seminar.section_title ?? ""))}</p>
      </div>}
    </div>
    {creditSections.map((name) => {
      const section = record(rules[name]);
      if (typeof section.section_title !== "string") return null;
      return <details key={name} id={`policy-${name}`} open={expanded || undefined}>
        <summary id={name} className="cursor-pointer text-sm font-semibold">{safeText(section.section_title)}</summary>
        <div className="mt-3 space-y-3">
          <RecordFields record={section} source={source} omit="section_title" />
          <Source value={{ ...source, ...section }} compact />
        </div>
      </details>;
    })}
    {typeof rules.scope_note === "string" && <p className="text-xs leading-5 text-ink-muted">{safeText(rules.scope_note)}</p>}
  </div>;
}

function CreditRules({ expanded, focusId }: { expanded?: boolean; focusId?: string }) {
  const result = useRemote("policies", () => api.getPolicies());
  useEffect(() => {
    if (result.data && focusId) openPolicySection(focusId);
  }, [result.data, focusId]);
  return <section className="studio-panel" id="curriculum-credit-rules">
    <div className="section-bar flex-wrap"><h2 className="section-title">苏大培养方案硬性学分与选课细则</h2>
      <Source value={result.data?.metadata.curriculum_credit_rules} compact />
    </div>
    {result.loading && <Loading />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {result.data && <CurriculumCreditSections bundle={result.data} expanded={expanded} />}
  </section>;
}
