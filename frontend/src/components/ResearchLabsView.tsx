"use client";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Copy, FlaskConical, Mail, Search } from "lucide-react";
import { entityQuestion, type AdvisorContext, type AskAdvisor } from "@/types/navigation";
import { api } from "@/lib/api";
import { safeCopyText } from "@/lib/core/browserSafety";
import { grades, requestError, safeStudentText, safeText, useDebounced, useRemote, type Profile } from "@/lib/workspace";
import type { CollegeDirectoryEntry, EmailDraftResponse, LabItem, LabMode, LabOutreachCoach } from "@/types/api";
import { contains, labSkillFields, searchKey, unique } from "@/lib/matching";
import { LabMatchInsight } from "./LabMatchInsight";
import { CompareButton, CompareTray, labCompare, useCompare } from "./CompareTray";
import { AchievementContext, BookmarkButton, BulletList, DataNote, Empty, External, Failure, Loading, PageHeading, Source, Tags } from "./WorkspaceUI";

const PAGE_SIZE = 36;
const labModes = [
  ["all", "全校 29 学院浏览"], ["skill_match", "按我已会技能精准匹配"],
  ["undecided_major_infer", "我比较迷茫 · 按本专业将学能力推荐"],
] as const;
const campuses = ["天赐庄校区", "独墅湖校区", "阳澄湖校区", "未来校区"];
const quickSkills = ["Python", "深度学习", "C/C++", "单片机", "STM32", "FPGA", "Unity", "图形学", "ROS", "量化", "法条", "材料", "生物医药"];

interface LabProfile {
  onAsk?: AskAdvisor;
  profile: Profile;
  profileMajorName: string;
  profileCollege?: string;
  skills: string[];
  courses: string[];
  profileReady: boolean;
  profileError?: string;
  retryProfile: () => void;
}

export function ResearchLabsView({ profile, profileMajorName, profileCollege, skills, courses, profileReady, profileError, retryProfile, initialId, initialMode = "all", onContext, onAsk }:
  LabProfile & { initialId?: string; initialMode?: LabMode; onContext: AdvisorContext }) {
  const [mode, setMode] = useState<LabMode>(initialMode);
  const [custom, setCustom] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [entry, setEntry] = useState("");
  const knownSkills = unique([...(profile.knownSkills ?? []), ...custom].map((value) => safeStudentText(value)))
    .filter((value) => !hidden.includes(searchKey(value)));
  const completedSkills = skills.filter((value) => !hidden.includes(searchKey(value)));
  const activeSkills = Array.from(new Map([...knownSkills, ...completedSkills].map((value) => [searchKey(value), value])).values());
  const addSkill = () => {
    const values = safeStudentText(entry).split(/[,，、]/).map((value) => value.trim()).filter((value) => value && !value.includes("已脱敏") && !value.includes("已隐藏"));
    setCustom((previous) => unique([...previous, ...values]));
    setHidden((previous) => previous.filter((value) => !values.some((item) => searchKey(item) === value)));
    setEntry("");
  };
  const compare = useCompare("labs");
  const experiences = useRemote("experiences", api.getExperiences);
  const [campus, setCampus] = useState("");
  const [college, setCollege] = useState("");
  const [ownMajor, setOwnMajor] = useState(false);
  const [skill, setSkill] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initialId);
  const q = useDebounced(query.trim());
  const directory = useRemote("labs-directory", () => api.listLabs());
  const filters = { mode, college, campus, major_id: mode !== "all" || ownMajor ? profile.major : "", skill, q,
    ...(mode === "skill_match" ? { known_skills: knownSkills, completed_skills: completedSkills, interests: profile.direction ? [profile.direction] : [] } : {}) };
  // Public advisor names can look like private student names. Resolve exact matches
  // in the downloaded directory without sending the name through the search API.
  const localAdvisor = Boolean(q && directory.data?.some((row) => row.advisor_name === q));
  const requestFilters = localAdvisor ? { ...filters, q: "" } : filters;
  const filtered = Boolean(mode !== "all" || college || campus || ownMajor || skill || requestFilters.q);
  // Only user edits reset the selection. A late course plan changes the request and ranking.
  const filterKey = JSON.stringify({ mode, college, campus, ownMajor, skill, q, custom, hidden });
  const waitingForDirectory = Boolean(q && directory.loading);
  const matches = useRemote(JSON.stringify(requestFilters), () => api.listLabs(requestFilters), filtered && !waitingForDirectory);
  const results = filtered ? matches : directory;
  const { colleges, campusCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { college } of directory.data ?? []) counts.set(college, (counts.get(college) ?? 0) + 1);
    return {
      colleges: Array.from(counts).sort((a, b) => b[1] - a[1]),
      campusCounts: campuses.map((name) => directory.data?.filter((row) =>
        contains(name, row.campus ?? "", ...(row.secondary_campuses ?? []))).length),
    };
  }, [directory.data]);

  const previousFilter = useRef(filterKey);
  useEffect(() => {
    if (previousFilter.current !== filterKey) setSelected(undefined);
    previousFilter.current = filterKey;
  }, [filterKey]);
  useEffect(() => setSelected(initialId), [initialId]);

  // Keep the page and detail pane anchored to the same record, even after an async deep link.
  const rows = useMemo(() => localAdvisor ? results.data?.filter((row) => row.advisor_name === q) ?? []
    : results.data ?? [], [results.data, localAdvisor, q]);
  const selectedIndex = selected ? Math.max(0, rows.findIndex((item) => item.lab_id === selected)) : 0;
  const lab = rows[selectedIndex];
  const page = Math.floor(selectedIndex / PAGE_SIZE) + 1;
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);
  const start = (page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [start, filterKey]);
  useEffect(() => {
    if (selected && lab?.lab_id === selected) {
      listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [selected, lab?.lab_id, selectedIndex]);
  const collegeInfo = experiences.data?.college_directory_and_campuses.find((item) => item.college === lab?.college);
  const context = lab ? `${lab.advisor_name}老师 · ${lab.lab_name}` : "全校科研课题组";
  useEffect(() => onContext(context, lab && "cand_lab_" + lab.lab_id), [context, lab?.lab_id, onContext]);
  return <>
    <PageHeading title="全校科研课题组" description="按研究方向和硬技能跨学院查找导师，核对进组要求与公开联系渠道。"
      aside={directory.data && <span className="studio-tag studio-tag-lake">{colleges.length} 个学院/学部 · {directory.data.length} 个课题组与导师</span>} />
    <nav aria-label="课题组匹配模式" className="section-tabs studio-panel">
      {labModes.map(([id, title]) => <button type="button" key={id} aria-pressed={mode === id}
        onClick={() => { setMode(id); setSkill(""); setSelected(undefined); }}>{title}</button>)}
    </nav>
    {mode === "undecided_major_infer" && <p className="studio-callout lake">
      系统已提取你的【{profileMajorName}】培养方案核心能力，自动跨全校 29 学院匹配最契合课题组。
    </p>}
    {mode === "skill_match" && <section className="studio-panel space-y-3 p-4">
      <h2 className="section-title">用于匹配的已会技能</h2>
      <div className="flex flex-wrap gap-2">{activeSkills.map((value) => <button type="button" className="filter-chip" key={value}
        aria-label={`移除技能 ${value}`} onClick={() => setHidden((previous) => [...previous, searchKey(value)])}>{value} ×</button>)}
        {!activeSkills.length && <p className="text-sm text-ink-muted">添加一项技能，即可重排课题组。</p>}</div>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); addSkill(); }}>
        <input className="studio-input min-w-0 grow" aria-label="添加已会技能" placeholder="例如 Python、PyTorch、STM32、SPSS、CAD、文献阅读、法律检索"
          value={entry} maxLength={160} onChange={(event) => setEntry(event.target.value)} />
        <button type="submit" className="studio-primary" disabled={!entry.trim()}>添加技能</button>
      </form>
    </section>}
    <div className="studio-panel space-y-3 p-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="校区课题组快筛">
        {campuses.map((name, index) => <button className="filter-chip" type="button" key={name} aria-pressed={campus === name}
          onClick={() => setCampus(campus === name ? "" : name)}>{name}
          {directory.data ? " · " + campusCounts[index] : ""}
        </button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <select className="studio-input" aria-label="学院筛选" value={college} onChange={(event) => setCollege(event.target.value)}>
          <option value="">全部学院</option>
          {colleges.map(([name, count]) => <option key={name} value={name}>{safeText(name)}（{count}）</option>)}
        </select>
        <select className="studio-input" aria-label="校区筛选" value={campus} onChange={(event) => setCampus(event.target.value)}>
          <option value="">全部校区</option>{campuses.map((value) => <option key={value}>{value}</option>)}
        </select>
        {mode === "all" && <label className="flex items-center gap-2 px-2 text-sm"><input type="checkbox" checked={ownMajor}
          onChange={(event) => setOwnMajor(event.target.checked)} />仅看本专业</label>}
        <label className="search-field"><Search size={16} /><input aria-label="搜索导师或方向" value={query}
          placeholder="搜索导师、课题组或研究方向" onChange={(event) => setQuery(event.target.value)} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="mr-1 text-ink-muted">硬技能快选</span>
        {quickSkills.map((item) => <button type="button" className="filter-chip" aria-pressed={item === skill}
          onClick={() => setSkill(skill === item ? "" : item)} key={item}>{item}</button>)}
      </div>
    </div>
    {waitingForDirectory ? <Loading label="正在加载学院目录，稍后检索导师或方向…" />
      : results.loading && <Loading label="正在检索课题组…" />}
    {results.error && <Failure message={results.error} retry={results.retry} />}
    {filtered && directory.error && <Failure message="学院目录暂时未能加载。仍可按方向检索，按导师姓名精确查找请重试加载目录。" retry={directory.retry} />}
    {results.data && !lab && <Empty>没有匹配的课题组，可以清除筛选或调整关键词。</Empty>}
    {lab && <div className="master-grid studio-panel">
      <nav aria-label="课题组名录" className="master-list">
        <div className="section-bar"><h2 className="section-title">课题组名录</h2><span className="text-xs text-ink-muted">{rows.length} 条</span></div>
        <div className="master-scroll" ref={listRef}>
          {pageRows.map((item) => <div key={item.lab_id} className="border-b border-stone">
            <button type="button" className="master-option border-b-0" aria-current={item.lab_id === lab.lab_id ? "true" : undefined}
              onClick={() => setSelected(item.lab_id)}>
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold">{safeText(item.advisor_name)} <span className="text-xs font-normal text-ink-muted">{safeText(item.advisor_title)}</span></span>
                <ChevronRight size={14} className="shrink-0 text-ink-muted" />
              </span>
              <span className="block text-xs text-ink-secondary">{safeText(item.lab_name)}</span>
              <span className="block text-xs text-ink-muted">{[item.college, item.department].filter(Boolean).join(" · ")}</span>
              <Tags items={[item.campus || "校区待核实", ...(item.secondary_campuses ?? [])]} color="lake" />
              {mode !== "all" && item.match_score != null && <span className="studio-tag studio-tag-lake tabular-nums">{item.match_score}%</span>}
              <Tags items={item.required_skills.core_tech.slice(0, 3)} />
            </button>
            <div className="px-4 pb-3"><Source value={item} compact /></div>
          </div>)}
        </div>
        {pageCount > 1 && <div className="lab-pagination" role="group" aria-label="课题组分页">
          <button type="button" className="studio-button" aria-label="课题组上一页" disabled={page === 1}
            onClick={() => setSelected(rows[start - PAGE_SIZE].lab_id)}>上一页</button>
          <span className="font-semibold text-dongwu">第 {page} / {pageCount} 页</span>
          <button type="button" className="studio-button" aria-label="课题组下一页" disabled={page === pageCount}
            onClick={() => setSelected(rows[start + PAGE_SIZE].lab_id)}>下一页</button>
          <span className="col-span-3 text-ink-secondary" role="status">当前展示 {start + 1}–{start + pageRows.length} / 共 {rows.length} 条</span>
        </div>}
      </nav>
      <LabDetails onAsk={onAsk} key={lab.lab_id} lab={lab} collegeInfo={collegeInfo} coach={experiences.data?.lab_outreach_coach} profile={profile} profileMajorName={profileMajorName} profileCollege={profileCollege} skills={activeSkills} courses={courses}
        profileReady={profileReady} profileError={profileError} retryProfile={retryProfile} />
    </div>}
    {experiences.error && <Failure message={experiences.error} retry={experiences.retry} />}
    <CompareTray compare={compare} kind="lab" />
    {!lab && <DataNote target={{ type: "lab", id: "" }} />}
  </>;
}

function outreachDomain(lab: LabItem) {
  const affiliation = [lab.college, lab.department, lab.lab_name].join(" ");
  if (/材料|化学|化工|医学|医学院|药学|生命|纳米|生物|护理|放射|公共卫生/.test(affiliation)) return "生化医药实验";
  if (/商学院|金融|经管|经济|社会学|社会学院/.test(affiliation)) return "经管社科数据";
  if (/文学院|外国语|传媒|法学院|公共管理|马克思|艺术|音乐|教育|政治|体育/.test(affiliation)) return "人文法政艺术";
  return "理工算法硬件";
}

function LabDetails({ onAsk, lab, profile, profileMajorName, profileCollege, skills, courses, profileReady, profileError, retryProfile, collegeInfo, coach }:
  LabProfile & { lab: LabItem; collegeInfo?: CollegeDirectoryEntry; coach?: LabOutreachCoach }) {
  const compare = useCompare("labs");
  const { unlockBadge } = useContext(AchievementContext);
  const [personaId, setPersonaId] = useState<string>();
  const persona = coach?.personas.find((item) => item.persona_id === personaId) ?? coach?.personas[Math.min(profile.grade - 1, 2)];
  const domain = outreachDomain(lab);
  const interview = coach?.interview_questions.find((item) => item.domain === domain);
  const [draft, setDraft] = useState<EmailDraftResponse>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const fill = (template: string) => {
    const grade = grades[profile.grade - 1] ?? "本科";
    const fields: Record<string, string> = { grade, 年级: grade, 专业: profileMajorName, 姓名: "[你的姓名]",
      姓氏: lab.advisor_name || "课题组", 学院: profileCollege ?? "[你的学院]", 具体研究方向: lab.research_directions[0] ?? "[具体研究方向]",
      "新生研讨课/学院官网": "学院官网" };
    return template.replace(/\{([^}]+)\}/g, (_, key: string) => fields[key] ?? `[${key}]`);
  };
  const subject = persona ? fill(persona.subject_template) : draft?.subject ?? "";
  const body = draft && persona ? [fill(persona.opening_hook), ...draft.body.split("\n\n").slice(2)].join("\n\n") : draft?.body ?? "";
  async function generate(selectedPersona = persona) {
    if (busy || !profileReady) return;
    setBusy(true);
    setError("");
    setCopyStatus("");
    try {
      setDraft(await api.draftLabEmail({
        lab_id: lab.lab_id, student_major: profileMajorName, student_grade: profile.grade,
        student_skills: skills, completed_courses: courses, student_note: selectedPersona && fill(selectedPersona.target_note),
      }));
      unlockBadge("lab_coach");
    } catch (cause) {
      setError(requestError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, label: string) {
    if (await safeCopyText(safeText(value))) {
      setCopyStatus(`已复制${label}`);
    } else {
      setCopyStatus("剪贴板不可用，可选中草稿文字手动复制。");
    }
  }

  return <article className="min-w-0 divide-y divide-stone">
    <header className="space-y-3 p-5 lg:p-6">
      <p className="inline-flex items-center gap-2 text-xs font-medium text-lake"><FlaskConical size={15} /> {safeText([lab.college, lab.department].filter(Boolean).join(" · "))}</p>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{safeText(lab.lab_name)}</h2>
        <div className="flex flex-wrap gap-2">
          {onAsk && <button type="button" className="studio-button" onClick={() =>
            onAsk(entityQuestion(lab.lab_name, "cand_lab_" + lab.lab_id), "cand_lab_" + lab.lab_id)}>问参谋 · 进组与联系导师</button>}
          <BookmarkButton item={{ type: "lab", id: lab.lab_id, title: lab.lab_name, subtitle: lab.college }} />
          <CompareButton item={labCompare(lab)} compare={compare} label="课题组" /></div></div>
      <Tags items={[lab.campus || "校区待核实", ...(lab.secondary_campuses ?? [])]} color="lake" />
      <p className="text-sm text-ink-secondary">{safeText(lab.advisor_name)} · {safeText(lab.advisor_title)}</p>
      <Source value={lab} />
    </header>
    <section className="space-y-3 p-5 lg:p-6">
      {collegeInfo && <div className="studio-callout lake space-y-2 text-sm">
        <h3 className="section-title">本院官网师资名录直达</h3>
        <div className="flex flex-wrap gap-3"><External url={collegeInfo.official_site_url}>学院官网</External>
          <External url={collegeInfo.faculty_directory_url}>师资名录</External><Source value={collegeInfo} compact /></div>
        <p>{collegeInfo.undergrad_research_tip}</p>
        <p className="text-xs text-ink-muted">如需补充本院更多老师或导入校方名录，可点击底栏纠错或待官方名录接入</p>
      </div>}
      <h3 className="section-title">研究方向与科研成就</h3>
      <Tags items={lab.research_directions} color="lake" />
      <BulletList items={lab.achievements} />
      {Boolean(lab.representative_papers?.length) && <ul className="space-y-2 text-sm">
        {lab.representative_papers?.map((paper, index) => <li key={index} className="border-l-2 border-stone pl-3">
          {paper.url ? <External url={paper.url}>{safeText(paper.title)}</External> : safeText(paper.title)}
          <p className="text-xs text-ink-muted">{safeText(paper.venue)} {paper.year}</p>
        </li>)}
      </ul>}
    </section>
    <section className="space-y-3 p-5 lg:p-6">
      <LabMatchInsight lab={lab} />
      <h3 className="section-title">五维能力矩阵</h3>
      <div className="grid gap-3 xl:grid-cols-2">{labSkillFields.map(([field, title]) => {
        const values = lab.required_skills[field] ?? [];
        const hit = values.filter((value) => lab.matched_skills?.includes(value));
        const rest = values.filter((value) => !lab.matched_skills?.includes(value));
        return <div className="studio-panel space-y-2 p-3" key={field}><h4 className="font-semibold text-sm">{title}</h4>
          {hit.length > 0 && <Tags items={hit} color="pine" />}
          {rest.length > 0 && <Tags items={rest} />}
          {!values.length && <p className="text-xs text-ink-muted">暂无公开要求</p>}</div>;
      })}</div>
      <div className="studio-callout lake"><h4 className="text-sm font-semibold">大一～大三进组路径</h4>
        <p className="text-sm leading-6">{safeText(lab.required_skills.freshman_prep_advice) || "未检索到公开信息"}</p></div>
    </section>
    <section className="space-y-3 p-5 lg:p-6">
      <h3 className="section-title">导师套磁实战演练舱</h3>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <span>办公邮箱 <span className="ml-1 break-all text-ink-secondary">{lab.public_email?.includes("@")
          ? safeText(lab.public_email) : "暂未查到公开邮箱，请点击「导师或课题组主页」查看最新联系方式。"}</span></span>
        <External url={lab.homepage_url}>导师或课题组主页</External>
      </div>
      {coach && <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="选择邮件人设">{coach.personas.map((item) =>
          <button type="button" key={item.persona_id} className="filter-chip" disabled={busy} aria-pressed={item.persona_id === persona?.persona_id}
            onClick={() => {
              if (item.persona_id === persona?.persona_id) return;
              setPersonaId(item.persona_id);
              if (draft) void generate(item);
            }}>{item.label}</button>)}</div>
        {persona && <p className="text-sm text-ink-secondary">{fill(persona.target_note)}</p>}
      </div>}
      <button className="studio-primary" type="button" onClick={() => void generate()} disabled={busy || !profileReady}><Mail size={16} /> 生成礼貌进组自荐邮件</button>
      {profileError ? <Failure message={`培养方案加载失败。${profileError}`} retry={retryProfile} />
        : !profileReady && <p className="text-sm text-ink-muted" role="status">正在加载培养方案与已修课程技能…</p>}
      {busy && <Loading label="正在生成自荐邮件草稿…" />}
      {error && <Failure message={error} retry={() => void generate()} />}
      {draft && <div className="space-y-3 border border-lake-border bg-lake-soft p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="mr-auto">自荐邮件草稿</strong>
          <button type="button" className="studio-button" onClick={() => copy(subject, "标题")}><Copy size={14} /> 复制标题</button>
          <button type="button" className="studio-button" onClick={() => copy(body, "正文")}><Copy size={14} /> 复制正文</button>
        </div>
        <p role="status" className="text-pine">{copyStatus}</p>
        <p className="font-medium">{safeText(subject)}</p>
        <p className="whitespace-pre-wrap leading-6">{safeText(body)}</p>
        {persona && <details><summary className="cursor-pointer font-semibold">人设写作指南</summary>
          <p className="my-2 whitespace-pre-line leading-6">{persona.body_framework}</p><BulletList items={persona.tone_tips} />
        </details>}
        <h4 className="font-semibold">发送前检查</h4><BulletList items={draft.checklist} />
      </div>}
      {interview && <details className="rounded-panel border border-stone p-3"
        onToggle={(event) => { if (event.currentTarget.open) unlockBadge("lab_coach"); }}>
        <summary className="cursor-pointer text-sm font-semibold">导师面谈最可能问的 4 个灵魂拷问 + 高情商答法 · {interview.domain}</summary>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6">{interview.questions.map((item) => <li key={item.q}>
          <strong>{item.q}</strong><p className="text-ink-muted">{item.mentor_intent}</p><p className="text-pine">{item.framework}</p>
        </li>)}</ol>
      </details>}
      {coach && <details className="rounded-panel border border-stone p-3">
        <summary className="cursor-pointer text-sm font-semibold">发邮件前 6 条避雷红线</summary>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6">{coach.pre_send_red_flags.map((item) => <li key={item.red_flag_id}>
          <strong className="text-dongwu">{item.title}</strong><p className="text-ink-muted">{item.why_bad}</p><p>{item.fix}</p>
        </li>)}</ol>
      </details>}
    </section>
    <DataNote target={{ type: "lab", id: lab.lab_id }}> <Source value={lab} /></DataNote>
  </article>;
}
