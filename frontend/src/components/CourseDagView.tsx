"use client";

import { useMemo, useState } from "react";
import dagre from "@dagrejs/dagre";
import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Check, GitFork, LockKeyhole, Mouse, Plus, Route } from "lucide-react";
import { api } from "@/lib/api";
import { grades, safeText, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import type { ResourceTarget } from "./ConversationalHubView";
import type { CourseNodeStatus, CourseTreeNode, PoliciesBundle } from "@/types/api";
import { RecordFields } from "./PoliciesHubView";
import { BulletList, DataNote, Empty, Failure, Loading, MajorPicker, MajorSelect, Meter, PageHeading, Source, Tags } from "./WorkspaceUI";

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

export function CourseDagView({ profile, completed, onToggle, onMajor, onOpen, focusCredits }: {
  profile: Profile; completed: string[]; onToggle: (id: string) => void; onMajor: (id: string) => void;
  onOpen: (target: ResourceTarget) => void; focusCredits?: boolean;
}) {
  const catalog = useRemote("majors-catalog", () => api.getMajorsCatalog());
  return <>
    <PageHeading title="苏大全专业培养方案" description="检索培养方案、核心课路径、毕业学分与转专业指引。" />
    <section className="studio-panel space-y-3 p-4">
      <h2 className="section-title">全校 {catalog.data?.colleges.length ?? 29} 学院 · {catalog.data?.total ?? 143} 个专业</h2>
      <MajorPicker label="当前培养方案专业" value={profile.major} onChange={onMajor} />
    </section>
    <MajorCurriculum key={profile.major + "-" + profile.grade} profile={profile} completed={completed} onToggle={onToggle}
      onOpen={onOpen} focusCredits={focusCredits} />
  </>;
}

function MajorCurriculum({ profile, completed, onToggle, onOpen, focusCredits }: {
  profile: Profile; completed: string[]; onToggle: (id: string) => void; onOpen: (target: ResourceTarget) => void; focusCredits?: boolean;
}) {
  const [term, setTerm] = useState<number>();
  const [target, setTarget] = useState("");
  const [selected, setSelected] = useState("");
  const plan = useRemote(profile.major, () => api.getMajorPlan(profile.major));
  const lastSemester = 2 * undergraduateYears(plan.data?.duration_years);
  const semester = Math.min(term ?? (profile.grade * 2 - 1), plan.data ? lastSemester : 10);
  const query = {
    major_id: profile.major, current_semester: semester, completed_course_ids: completed,
    target_transfer_major_id: target || null,
  };
  const academic = useRemote(JSON.stringify(query), () => api.evaluateAcademic(query));
  const outlets = useRemote(profile.major, () => api.listOutlets({ major_id: profile.major }));
  const transferSource = useRemote(target, () => api.getMajorPlan(target), Boolean(target));
  const data = academic.data ?? (academic.previous?.major_id === profile.major ? academic.previous : undefined);
  const courses = data?.course_nodes;
  const layout = useMemo(() => layoutCourses(courses ?? []), [courses]);
  const selectedCourse = courses?.find((course) => course.course_id === selected);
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
  const detailed = data?.has_detailed_dag;

  return <>
    {plan.error && <Failure message={plan.error} retry={plan.retry} />}
    {focusCredits && <CreditRules expanded />}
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
        {detailed ? <>
        <div className="academic-summary-stat">
          <p className="text-xs text-ink-muted">已修学分 / 毕业要求</p>
          <p className="font-mono text-xl font-semibold tabular-nums">{data.completed_credits} <span className="text-sm font-normal text-ink-muted">/ {data.total_credits_required}</span></p>
        </div>
        <div className="academic-summary-stat">
          <p className="text-xs text-ink-muted">毕业进度 <span className="ml-2 font-mono text-pine">{data.completion_pct}%</span></p>
          <div className="mt-2 min-w-24"><Meter value={data.completion_pct} label="毕业学分进度" /></div>
        </div>
        <div className="academic-summary-stat">
          <p className="text-xs text-ink-muted">近期可修课程</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-lake">{data.unlocked_next_courses.length} <span className="text-sm font-normal text-ink-muted">门</span></p>
        </div>
        </> : <div className="academic-summary-stat">
          <p className="text-xs text-ink-muted">参考毕业学分</p>
          <p className="font-mono text-xl font-semibold">{data.total_credits_required}</p>
        </div>}
      </div>
      {plan.data && <section className="studio-panel space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={detailed ? "studio-tag studio-tag-lake" : "studio-tag studio-tag-ginkgo"}>{detailed ? "精确学期 DAG" : "目录学年路径"}</span>
          <span className="text-sm">{plan.data.degree} · {plan.data.duration_years} 年制</span>
          <Source value={plan.data} compact />
        </div>
        {plan.data.credits_note && <p className="text-sm text-ink-secondary">{safeText(plan.data.credits_note)}</p>}
      </section>}
      {!focusCredits && <CreditRules />}
      <div className="academic-grid">
        {detailed ? <section className="studio-panel min-w-0" aria-label="课程先修关系">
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
              <button type="button" className="text-link" onClick={() => setSelected("")}>清除高亮</button>
            </> : <><Mouse size={14} /> 选择一门课程，查看前置依赖及后续解锁路径。</>}
            {(academic.loading || academic.error) && <span className="ml-auto text-ginkgo">{academic.loading ? "正在重算学分与解锁链…" : "学分与解锁统计尚未更新"}</span>}
          </div>
        </section> : <section className="studio-panel min-w-0">
          <div className="section-bar"><h2 className="section-title">按学年查看核心课路径</h2></div>
          <ol className="vertical-timeline mx-5 my-5">
            {Object.entries(plan.data?.core_courses_by_stage ?? {}).map(([stage, subjects]) =>
              <li key={stage}><h3 className="mb-2 font-semibold">{stage}</h3><Tags items={subjects} color="lake" /></li>)}
          </ol>
          <p className="mx-5 mb-5 text-sm text-ink-secondary">这些课程按学年衔接。选课前请在教务系统确认具体先修、开课学期与学分。</p>
        </section>}
        <aside className="space-y-4">
          <section className="studio-panel">
            <div className="section-bar"><h2 className="section-title">{detailed ? "毕业学分体检" : "参考学分结构"}</h2><span className="text-xs text-ink-muted">按培养模块</span></div>
            <div className="space-y-3 px-4 py-4">
              {data.module_gaps.map((module) => <div key={module.module_name}>
                <div className="mb-1 flex justify-between gap-2 text-xs">
                  <span>{module.module_name}</span>
                  <span className="shrink-0 font-mono tabular-nums text-ink-muted">{detailed ? module.completed_credits + " / " : ""}{module.required_credits} 学分</span>
                </div>
                {detailed && <><Meter value={module.completion_pct} label={module.module_name} />
                  <div className="mt-1 text-xs text-ink-muted">{module.remaining_credits ? `还差 ${module.remaining_credits} 学分` : "已达到模块要求"}</div></>}
              </div>)}
              {!data.module_gaps.length && <p className="text-sm text-ink-muted">暂无模块学分要求。</p>}
            </div>
          </section>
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
                    <div><dt>待补核心课 · {diff.makeup_credits} 学分</dt><dd><Tags items={diff.required_makeup_courses} /></dd></div>
                  </>}
                </dl>
                <BulletList items={diff.tips} />
                {transferSource.data && <Source value={transferSource.data} />}
                {transferSource.error && <Failure message={transferSource.error} retry={transferSource.retry} />}
              </>}
            </div>
          </section>
        </aside>
      </div>
      {detailed && <div className="grid gap-4 lg:grid-cols-2">
        <section className="studio-panel p-4"><h2 className="section-title mb-3">已获技能</h2><Tags items={data.acquired_skills} color="pine" /></section>
        <section className="studio-panel p-4"><h2 className="section-title mb-3">近期可修课程</h2>
          <Tags items={data.unlocked_next_courses.map((course) => course.name)} color="lake" /></section>
      </div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="studio-panel space-y-3 p-4"><h2 className="section-title">考研科目与报考方向参考</h2>
          <p className="text-sm leading-6">{safeText(plan.data?.postgrad_exam_focus || "请按报考院校与方向核对招生目录。")}</p>
          <Source value={plan.data} compact />
        </section>
        <section className="studio-panel space-y-3 p-4"><h2 className="section-title">相关工作岗位</h2>
          {outlets.error && <Failure message={outlets.error} retry={outlets.retry} />}
          {outlets.loading && <Loading />}
          {Boolean(outlets.data?.length) ? outlets.data?.slice(0, 5).map((row) =>
            <button key={row.outlet_id} type="button" className="resource-link block" onClick={() => onOpen({ view: "outlets", id: row.outlet_id })}>{safeText(row.title)}</button>)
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
      return <details key={name} id={name} open={expanded || undefined}>
        <summary className="cursor-pointer text-sm font-semibold">{safeText(section.section_title)}</summary>
        <div className="mt-3 space-y-3">
          <RecordFields record={section} source={source} omit="section_title" />
          <Source value={{ ...source, ...section }} compact />
        </div>
      </details>;
    })}
    {typeof rules.scope_note === "string" && <p className="text-xs leading-5 text-ink-muted">{safeText(rules.scope_note)}</p>}
  </div>;
}

function CreditRules({ expanded }: { expanded?: boolean }) {
  const result = useRemote("policies", () => api.getPolicies());
  return <section className="studio-panel" id="curriculum-credit-rules">
    <div className="section-bar flex-wrap"><h2 className="section-title">苏大培养方案硬性学分与选课细则</h2>
      <Source value={result.data?.metadata.curriculum_credit_rules} compact />
    </div>
    {result.loading && <Loading />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {result.data && <CurriculumCreditSections bundle={result.data} expanded={expanded} />}
  </section>;
}
