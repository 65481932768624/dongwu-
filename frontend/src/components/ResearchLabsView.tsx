"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Copy, FlaskConical, Mail, Search } from "lucide-react";
import { api } from "@/lib/api";
import { requestError, safeStudentText, safeText, useDebounced, useRemote, type Profile } from "@/lib/workspace";
import type { EmailDraftResponse, LabItem, LabMode } from "@/types/api";
import { labSkillFields, searchKey, unique } from "@/lib/matching";
import { LabMatchInsight } from "./LabMatchInsight";
import { BookmarkButton, BulletList, DataNote, Empty, External, Failure, Loading, PageHeading, Source, Tags } from "./WorkspaceUI";

const labModes = [
  ["all", "全校 29 学院浏览"], ["skill_match", "按我已会技能精准匹配"],
  ["undecided_major_infer", "我比较迷茫 · 按本专业将学能力推荐"],
] as const;
const quickSkills = ["Python", "深度学习", "C/C++", "单片机", "STM32", "FPGA", "Unity", "图形学", "ROS", "量化", "法条", "材料", "生物医药"];

interface LabProfile {
  profile: Profile;
  profileMajorName: string;
  skills: string[];
  courses: string[];
  profileReady: boolean;
  profileError?: string;
  retryProfile: () => void;
}

export function ResearchLabsView({ profile, profileMajorName, skills, courses, profileReady, profileError, retryProfile, initialId, initialMode = "all", onContext }:
  LabProfile & { initialId?: string; initialMode?: LabMode; onContext: (title: string) => void }) {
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
  const [college, setCollege] = useState("");
  const [ownMajor, setOwnMajor] = useState(false);
  const [skill, setSkill] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initialId);
  const q = useDebounced(query.trim());
  const directory = useRemote("labs-directory", () => api.listLabs());
  const filters = { mode, college, major_id: mode !== "all" || ownMajor ? profile.major : "", skill, q,
    ...(mode === "skill_match" ? { known_skills: knownSkills, completed_skills: completedSkills, interests: profile.direction ? [profile.direction] : [] } : {}) };
  const filtered = Boolean(mode !== "all" || college || ownMajor || skill || q);
  const matches = useRemote(JSON.stringify(filters), () => api.listLabs(filters), filtered);
  const results = filtered ? matches : directory;
  const colleges = Array.from(new Set(directory.data?.map((lab) => lab.college) ?? []));
  const lab = results.data?.find((item) => item.lab_id === selected) ?? results.data?.[0];
  const context = lab ? `${lab.advisor_name}老师 · ${lab.lab_name}` : "全校科研课题组";
  useEffect(() => onContext(context), [context, onContext]);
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
      <div className="flex flex-wrap gap-2">
        <select className="studio-input" aria-label="学院筛选" value={college} onChange={(event) => setCollege(event.target.value)}>
          <option value="">全部学院</option>
          {colleges.map((item) => <option key={item}>{safeText(item)}</option>)}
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
    {results.loading && <Loading label="正在检索课题组…" />}
    {results.error && <Failure message={results.error} retry={results.retry} />}
    {filtered && directory.error && <Failure message="学院目录暂时未能加载。" retry={directory.retry} />}
    {results.data && !lab && <Empty>没有匹配的课题组，可以清除筛选或调整关键词。</Empty>}
    {lab && <div className="master-grid studio-panel">
      <nav aria-label="课题组名录" className="master-list">
        <div className="section-bar"><h2 className="section-title">课题组名录</h2><span className="text-xs text-ink-muted">{results.data?.length} 条</span></div>
        <div className="master-scroll">
          {results.data?.map((item) => <div key={item.lab_id} className="border-b border-stone">
            <button type="button" className="master-option border-b-0" aria-current={item.lab_id === lab.lab_id ? "true" : undefined}
              onClick={() => setSelected(item.lab_id)}>
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold">{safeText(item.advisor_name)} <span className="text-xs font-normal text-ink-muted">{safeText(item.advisor_title)}</span></span>
                <ChevronRight size={14} className="shrink-0 text-ink-muted" />
              </span>
              <span className="block text-xs text-ink-secondary">{safeText(item.lab_name)}</span>
              <span className="block text-xs text-ink-muted">{[item.college, item.department].filter(Boolean).join(" · ")}</span>
              {mode !== "all" && item.match_score != null && <span className="studio-tag studio-tag-lake tabular-nums">{item.match_score}%</span>}
              <Tags items={item.required_skills.core_tech.slice(0, 3)} />
            </button>
            <div className="px-4 pb-3"><Source value={item} compact /></div>
          </div>)}
        </div>
      </nav>
      <LabDetails key={lab.lab_id} lab={lab} profile={profile} profileMajorName={profileMajorName} skills={activeSkills} courses={courses}
        profileReady={profileReady} profileError={profileError} retryProfile={retryProfile} />
    </div>}
    {!lab && <DataNote target={{ type: "lab", id: "" }} />}
  </>;
}

function LabDetails({ lab, profile, profileMajorName, skills, courses, profileReady, profileError, retryProfile }: LabProfile & { lab: LabItem }) {
  const [draft, setDraft] = useState<EmailDraftResponse>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  async function generate() {
    if (busy || !profileReady) return;
    setBusy(true);
    setError("");
    setCopyStatus("");
    try {
      setDraft(await api.draftLabEmail({
        lab_id: lab.lab_id, student_major: profileMajorName, student_grade: profile.grade,
        student_skills: skills, completed_courses: courses,
      }));
    } catch (cause) {
      setError(requestError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(safeText(value));
      setCopyStatus(`已复制${label}`);
    } catch {
      setCopyStatus("剪贴板不可用，可选中草稿文字手动复制。");
    }
  }

  return <article className="min-w-0 divide-y divide-stone">
    <header className="space-y-3 p-5 lg:p-6">
      <p className="inline-flex items-center gap-2 text-xs font-medium text-lake"><FlaskConical size={15} /> {safeText([lab.college, lab.department].filter(Boolean).join(" · "))}</p>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{safeText(lab.lab_name)}</h2>
        <BookmarkButton item={{ type: "lab", id: lab.lab_id, title: lab.lab_name, subtitle: lab.college }} /></div>
      <p className="text-sm text-ink-secondary">{safeText(lab.advisor_name)} · {safeText(lab.advisor_title)}</p>
      <Source value={lab} />
    </header>
    <section className="space-y-3 p-5 lg:p-6">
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
      <h3 className="section-title">公开联系渠道</h3>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <span>办公邮箱 <span className="ml-1 break-all text-ink-secondary">{safeText(lab.public_email || "未检索到公开信息")}</span></span>
        <External url={lab.homepage_url}>导师或课题组主页</External>
      </div>
      <button className="studio-primary" type="button" onClick={generate} disabled={busy || !profileReady}><Mail size={16} /> 生成礼貌进组自荐邮件</button>
      {profileError ? <Failure message={`培养方案加载失败。${profileError}`} retry={retryProfile} />
        : !profileReady && <p className="text-sm text-ink-muted" role="status">正在加载培养方案与已修课程技能…</p>}
      {busy && <Loading label="正在生成自荐邮件草稿…" />}
      {error && <Failure message={error} retry={generate} />}
      {draft && <div className="space-y-3 border border-lake-border bg-lake-soft p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="mr-auto">自荐邮件草稿</strong>
          <button type="button" className="studio-button" onClick={() => copy(draft.subject, "标题")}><Copy size={14} /> 复制标题</button>
          <button type="button" className="studio-button" onClick={() => copy(draft.body, "正文")}><Copy size={14} /> 复制正文</button>
        </div>
        <p role="status" className="text-pine">{copyStatus}</p>
        <p className="font-medium">{safeText(draft.subject)}</p>
        <p className="whitespace-pre-wrap leading-6">{safeText(draft.body)}</p>
        <h4 className="font-semibold">发送前检查</h4><BulletList items={draft.checklist} />
      </div>}
    </section>
    <DataNote target={{ type: "lab", id: lab.lab_id }}><Source value={lab} /></DataNote>
  </article>;
}
