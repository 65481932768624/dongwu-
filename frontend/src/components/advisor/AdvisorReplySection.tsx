"use client";

import { ArrowRight, Compass } from "lucide-react";
import { api } from "@/lib/api";
import { labSkillFields, outletRequiredSkills, skillTokens } from "@/lib/matching";
import { policyDisplayText, policyTabs } from "@/lib/policyNavigation";
import { safeText, useRemote } from "@/lib/workspace";
import type { AdvisorChatResponse, CompetitionItem, DirectionItem, LabItem, PolicyCard } from "@/types/api";
import { ActionRoadmap, CareerInsights, ReplyTools, SupplementInsights } from "../AdvisorInsights";
import { CompareTray, useCompare } from "../CompareTray";
import { JiangnanHeroArtwork, JiangnanRibbon } from "../JiangnanArt";
import { LabMatchInsight } from "../LabMatchInsight";
import { ProvenanceBadge } from "../ProvenanceBadge";
import { BookmarkButton, BulletList, Failure, Loading, Source, Tags } from "../WorkspaceUI";
import { directionQuestion, ResourceButton, Tier, type ResourceTarget } from "../shared/NavigationUI";

const starters = [
  "大二想了解当兵入伍政策（转专业/考研加分/学费补偿），顺便看看智能车和电赛什么时候报名",
  "家里条件一般，大一能申请哪些贫困助学金、助学贷款和勤工助学？",
  "我数学不好不想写代码，但喜欢内容策划或视觉设计，有哪些出路？",
  "T0 硬核竞赛怎么选？想对比西门子杯、电赛、智能车、中国机器人大赛、码蹄杯和百度之星。",
  "我还没想好要干什么，按我的专业未来会学的能力能进哪些课题组？",
  "苏州园区有哪些本科直通岗位？能按校招面试轮次给我模拟题和准备思路吗？",
];

export function LabCompareTray() {
  const labComparePool = useCompare("labs");
  return <CompareTray compare={labComparePool} kind="lab" />;
}

export function AdvisorWelcomeSection({ onAsk }: { onAsk: (text: string) => void }) {
  return <section className="advisor-welcome">
    <JiangnanHeroArtwork />
    <div className="advisor-symbol"><Compass size={25} strokeWidth={1.5} /></div>
    <h2>烟雨东吴，你想探索什么？</h2>
    <p>聊聊你喜欢做的事、正在考虑的方向，或者大学里还没想明白的问题。</p>
    <JiangnanRibbon />
    <div className="advisor-starters">
      {starters.map((text, i) => <button type="button" key={text} className={i === 4 ? "advisor-starter featured" : "advisor-starter"}
        onClick={() => onAsk(text)}>{text}<ArrowRight size={16} className="shrink-0" /></button>)}
    </div>
  </section>;
}

export function catalogTarget(link: NonNullable<AdvisorChatResponse["module_links"]>[number]): ResourceTarget | undefined {
  const params = new URLSearchParams(link.url.split("?")[1]);
  switch (link.module) {
    case "play_debates": return { view: "play", id: "debates" };
    case "graduate_programs": return { view: "grad_paths", id: "graduate_programs", exam408: params.get("uses_408") === "true" };
    case "yrd_companies": return { view: "companies", id: "", city: params.get("city") ?? undefined };
    case "career_playbooks": return { view: "career_playbooks", id: "" };
    case "opc_startup": return { view: "awards_academies", id: "opc_startup" };
    case "ai_risk": {
      const risk = params.get("ai_risk");
      return { view: "outlets", id: "", risk: risk === "高冲击预警" || risk === "中度重构" || risk === "低冲击高壁垒" ? risk : undefined };
    }
  }
}

export function policyTarget({ policy_view: view, policy_target_tab, policy_section_id, policy_tab, title }: PolicyCard): ResourceTarget {
  if (view === "courses") return { view, id: "credits", sectionId: policy_section_id };
  if (view && policy_target_tab) return { view, id: policy_target_tab, sectionId: policy_section_id };
  let tab = policy_tab;
  if (tab === "curriculum_credit_rules") return { view: "courses", id: "credits" };
  if (tab === "exams") {
    if (/西部计划|三支一扶|军队文职|基层/.test(title)) tab = "grassroots";
    else if (/选调|名校优生/.test(title)) tab = "xuandiao";
    else tab = /考公|公务员|国考|省考/.test(title) ? "public_exams" : "domestic_kaoyan";
  }
  const destination = policyTabs.find((item) => item.id === tab);
  if (destination) return { view: destination.view, id: tab, sectionId: policy_section_id };
  return { view: "awards_academies", id: tab };
}

export function SkillRadar({ labs, known }: { labs: LabItem[]; known: string[] }) {
  const owned = new Set(known.flatMap(skillTokens));
  const axes = labSkillFields.map(([field, label]) => {
    const skills = Array.from(new Set(labs.flatMap((row) => row.required_skills[field] ?? [])));
    const count = skills.filter((value) => skillTokens(value).some((term) => owned.has(term))).length;
    return { label, count, total: skills.length, ratio: skills.length ? count / skills.length : 0 };
  });
  const point = (i: number, ratio: number) => {
    const a = i * 2 * Math.PI / axes.length;
    return [100 + 82 * ratio * Math.sin(a), 100 - 82 * ratio * Math.cos(a)].map((x) => Number(x.toFixed(2)));
  };
  const shape = (radius?: number) => axes.map(({ ratio }, i) => point(i, radius ?? ratio).join(",")).join(" ");
  if (!owned.size || !labs.length) return null;
  return <figure className="advisor-radar">
    <svg viewBox="0 0 200 200" aria-hidden="true">
      {[0.25, 0.5, 0.75, 1].map((r) => <polygon key={r} fill="none" stroke="var(--jn-border-strong)" points={shape(r)} />)}
      {axes.map(({ label }, i) => <line key={label} x1={100} y1={100} x2={point(i, 1)[0]} y2={point(i, 1)[1]} stroke="var(--jn-border)" />)}
      <polygon points={shape()} stroke="currentColor" strokeWidth={2} fill="currentColor" fillOpacity={0.2} />
      {axes.map(({ label, ratio }, i) => <g key={label}>
        <circle cx={point(i, ratio)[0]} cy={point(i, ratio)[1]} r={3} fill="currentColor" />
        <text x={point(i, 1.16)[0]} y={point(i, 1.16)[1] + 4} textAnchor="middle" fontSize={12} fill="currentColor">{i + 1}</text>
      </g>)}
    </svg>
    <figcaption>已会技能与推荐课题组要求的重合项
      <ol>{axes.map(({ label, count, total }, i) => <li key={label}>
        <span>{i + 1} · {label}</span><b>{total ? count + " / " + total : "未列出"}</b>
      </li>)}</ol>
    </figcaption>
  </figure>;
}

export function SkillGapSummary({ summary, labs }: { summary: Record<string, unknown>; labs: LabItem[] }) {
  const strings = (field: string) => Array.isArray(summary[field]) ? (summary[field] as unknown[]).filter((value): value is string => typeof value === "string") : [];
  const owned = Array.from(new Set([...strings("known_skills"), ...strings("prior_achievements")]));
  return <section className="studio-panel p-3">
    <h3 className="section-title mb-3">能力差距雷达</h3>
    <SkillRadar labs={labs} known={strings("known_skills")} />
    <div className="grid gap-3 sm:grid-cols-2">
      <div><h3 className="mb-2 text-sm font-semibold text-pine">已有优势技能</h3>
        {owned.length ? <Tags items={owned} color="pine" /> : <p className="text-xs text-ink-muted">尚未记录已掌握技能</p>}</div>
      <div><h3 className="mb-2 text-sm font-semibold text-ginkgo">建议优先补齐</h3>
        <Tags items={strings("priority_gap_skills")} color="ginkgo" /></div>
    </div>
    {!!strings("top_matched_skills").length && <p className="mt-3 text-xs text-ink-muted">推荐课题组的重合能力 · {strings("top_matched_skills").join("、")}</p>}
    {typeof summary.starting_stage_advice === "string" && <p className="mt-2 text-sm">{summary.starting_stage_advice}</p>}
  </section>;
}

export function DirectionPicker({ representatives, busy, onAsk }: {
  representatives: DirectionItem[]; busy: boolean; onAsk: (text: string) => void;
}) {
  const catalog = useRemote("all-directions", () => api.listDirections());
  if (catalog.loading) return <Loading label="正在展开全景方向选择盘…" />;
  if (catalog.error) return <Failure message={catalog.error} retry={catalog.retry} />;
  const directions = catalog.data?.directions ?? representatives;
  const groups = catalog.data?.domain_groups ?? representatives.map((row) => row.domain_group);
  return <section className="direction-picker">
    <div className="section-bar">
      <h3 className="section-title">全景 {directions.length} 方向选择盘</h3>
      <span className="text-xs text-ink-muted">任选一个，继续了解</span>
    </div>
    <div className="direction-picker-grid">
      {groups.map((group) => <div key={group} className="direction-picker-group">
        <h4>{group}</h4>
        {directions.filter((row) => row.domain_group === group).map((row) => <button key={row.direction_id} type="button" disabled={busy}
          onClick={() => onAsk(directionQuestion(row.name))}>{safeText(row.name)}<ArrowRight size={13} className="shrink-0" /></button>)}
      </div>)}
    </div>
  </section>;
}

type CompetitionBookmarkBuilder = (row: Pick<CompetitionItem, "comp_id" | "name" | "tier">) => {
  type: "competition";
  id: string;
  title: string;
  tier: CompetitionItem["tier"];
  subtitle: string;
};

const defaultCompetitionBookmark: CompetitionBookmarkBuilder = (row) => ({
  type: "competition", id: row.comp_id, title: row.name, tier: row.tier, subtitle: row.tier,
});

export function Reply({ answer, busy, onAsk, onOpen, report, resourcesOnly, competitionBookmark = defaultCompetitionBookmark }: {
  resourcesOnly?: boolean;
  report?: boolean;
  answer: AdvisorChatResponse;
  busy: boolean;
  onAsk: (text: string) => void;
  onOpen: (target: ResourceTarget) => void;
  competitionBookmark?: CompetitionBookmarkBuilder;
}) {
  const questions = answer.follow_up_questions?.length ? answer.follow_up_questions : answer.suggested_actions;
  const officialLines = new Set(answer.policy_cards.flatMap((card) => card.official_policy_text ? [card.title + "：" + card.official_policy_text] : []));
  const catalogLinks = (answer.module_links ?? []).flatMap((link) => {
    const target = catalogTarget(link);
    return target ? [{ label: link.label, target, key: link.module }] : [];
  });
  return <div className="space-y-5">
    {!report && <ReplyTools answer={answer} />}
    <SupplementInsights answer={answer} onOpen={onOpen} />
    <ActionRoadmap answer={answer} />
    {report && <ReplyTools answer={answer} report />}
    {!resourcesOnly && !!answer.top_three_actions?.length && <section className="core-actions space-y-2">
      <h3 className="section-title text-dongwu">三行核心行动置顶</h3>
      <ol className="space-y-2">{answer.top_three_actions.map((action, index) => <li key={action} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="font-semibold tabular-nums text-dongwu">{index + 1}.</span>
        <span>{safeText(action)}</span>
        <button type="button" className="text-link text-xs" disabled={busy} onClick={() => onAsk("可以帮我拆解这项行动吗？" + action)}>追问这一项</button>
      </li>)}</ol>
    </section>}
    {!!answer.understood_signals?.length && <div className="studio-callout lake"><h3>AI 参谋这样理解你的意思</h3>
      <Tags items={answer.understood_signals} color="lake" /></div>}
    {!!answer.excluded_notes?.length && <div className="studio-callout amber"><h3>已考虑你的排除偏好</h3>
      <BulletList items={answer.excluded_notes} /></div>}
    {!resourcesOnly && <p className="max-w-prose whitespace-pre-line text-sm leading-7">
      {answer.reply.split("\n").map((line) => safeText(policyDisplayText(line), officialLines.has(line), officialLines.has(line))).join("\n")}
    </p>}
    {!!catalogLinks.length && <nav className="flex flex-wrap gap-2" aria-label="参谋推荐资源">
      {catalogLinks.map(({ target, label, key }) => <ResourceButton key={key} onClick={() => onOpen(target)}>{label}</ResourceButton>)}
    </nav>}
    {answer.skill_gap_summary && Object.keys(answer.skill_gap_summary).length > 0 &&
      <SkillGapSummary summary={answer.skill_gap_summary} labs={answer.recommended_labs} />}
    <CareerInsights answer={answer} onOpen={onOpen} />
    {Boolean(answer.recommended_outlets?.length) && <section>
      <h3 className="section-title mb-2">推荐细分工作岗位</h3>
      <div className="advisor-cards direction-cards">
        {answer.recommended_outlets.map((row) => <article key={row.outlet_id} className="advisor-card">
          <h4>{safeText(row.title)}</h4>
          {row.ai_impact_warning && <span className="advisor-risk" data-level={row.ai_impact_warning.risk_level}>
            AI · {row.ai_impact_warning.risk_level} {row.ai_impact_warning.risk_score}/5</span>}
          <Tags items={[row.degree_preference ?? "", row.suzhou_ecosystem_fit ?? ""].filter(Boolean)} color="pine" />
          <h5>必备硬技能</h5><Tags items={outletRequiredSkills(row)} color="lake" />
          <h5>高频 JD 要点</h5><BulletList items={row.jd_core_requirements.slice(0, 2)} />
          <BookmarkButton item={{ type: "outlet", id: row.outlet_id, title: row.title }} />
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "outlets", id: row.outlet_id })}>打开岗位与能力路线</ResourceButton>
        </article>)}
      </div>
    </section>}
    {answer.show_all_directions_picker && <DirectionPicker representatives={answer.recommended_directions} busy={busy} onAsk={onAsk} />}
    {!answer.show_all_directions_picker && Boolean(answer.recommended_directions?.length) && <section>
      <h3 className="section-title mb-2">推荐方向与学习路线</h3>
      <div className="advisor-cards direction-cards">
        {answer.recommended_directions.map((row) => <article key={row.direction_id} className="advisor-card">
          <h4>{safeText(row.name)}</h4>
          <Tags items={row.languages_and_tools.slice(0, 6)} />
          <div><h5>课外核心知识</h5><BulletList items={row.what_to_learn.extracurricular_core.slice(0, 2)} /></div>
          <div><h5>校内基础课</h5><p>{safeText(row.what_to_learn.campus_foundations.join("、"))}</p></div>
          <div><h5>大概要做什么</h5><p>{safeText(row.what_to_do[0] ?? row.tagline)}</p></div>
          <BookmarkButton item={{ type: "direction", id: row.direction_id, title: row.name }} />
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "directions", id: row.direction_id })}>展开完整方向详情</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.recommended_labs?.length) && <section>
      <h3 className="section-title mb-2">跨学院苏大课题组</h3>
      <div className="advisor-cards">
        {answer.recommended_labs.map((row) => <article key={row.lab_id} className="advisor-card">
          <p className="text-xs text-ink-muted">{safeText(row.college)} · {safeText(row.advisor_name)}</p>
          <h4>{safeText(row.lab_name)}</h4>
          {row.matched_excerpt && <p className="text-xs text-ink-muted">
            {row.match_mode === "exact" ? "直接命中" : row.match_mode === "adjacent" ? "邻近方向" : "仅条件匹配"}
            {" · "}{safeText(row.matched_excerpt)}
          </p>}
          <LabMatchInsight lab={row} />
          <Tags items={row.required_skills.core_tech.slice(0, 4)} />
          <p className="break-all text-xs">公开办公邮箱 {row.public_email}</p>
          <BookmarkButton item={{ type: "lab", id: row.lab_id, title: row.lab_name }} />
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "labs", id: row.lab_id, mode: row.match_mode === "skill_match" || row.match_mode === "undecided_major_infer" ? row.match_mode : undefined })}>去课题组详情 / 写自荐信</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.recommended_competitions?.length) && <section>
      <h3 className="section-title mb-2">分档竞赛</h3>
      <div className="advisor-cards">
        {answer.recommended_competitions.map((row) => <article key={row.comp_id} className="advisor-card">
          <h4><Tier tier={row.tier} /> {safeText(row.name)}</h4>
          {row.hard_tech_track && <Tags items={[row.hard_tech_track]} color="lake" />}
          <p>企业认可度 {safeText(row.enterprise_recognition)} · 保研认可度 {safeText(row.postgrad_recognition)}</p>
          <BookmarkButton item={competitionBookmark(row)} />
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "competitions", id: row.comp_id })}>查看竞赛详情</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.policy_cards?.length) && <section>
      <h3 className="section-title mb-2">政策直达</h3>
      <div className="advisor-cards">
        {answer.policy_cards.map((row, i) => {
          const target = policyTarget(row);
          return <article key={row.title + i} className="advisor-card">
            <h4>{safeText(policyDisplayText(row.title))}</h4>
            {answer.intent_mode !== "policy_guidance" && <p>{safeText(policyDisplayText(row.summary), Boolean(row.official_policy_text), Boolean(row.official_policy_text))}</p>}
            <ProvenanceBadge compact status={row.confidence_status} sourceUrl={row.source_url} collectedAt={row.collected_at} />
            <BookmarkButton item={{ type: "policy", id: target.id, title: row.title,
              policyView: target.view === "grad_paths" || target.view === "public_party" || target.view === "awards_academies" ? target.view : undefined,
              policySectionId: "sectionId" in target ? target.sectionId : undefined }} />
            <ResourceButton onClick={() => onOpen(target)}>查看政策专题</ResourceButton>
          </article>;
        })}
      </div>
    </section>}
    {!resourcesOnly && (questions.length > 0 || answer.cited_sources.length > 0) && <div className="space-y-3 border-t border-stone pt-3">
      <div className="flex flex-wrap gap-2">
        {questions.slice(0, 3).map((question) => <button type="button" key={question} className="follow-up" disabled={busy}
          onClick={() => onAsk(question)}>{safeText(question)}<ArrowRight size={14} className="shrink-0" /></button>)}
      </div>
      {answer.cited_sources.length > 0 && <details>
        <summary className="cursor-pointer text-xs font-medium text-ink-muted">参考来源（{answer.cited_sources.length}）</summary>
        <ul className="mt-2 space-y-2">
          {answer.cited_sources.map((row, i) => <li key={row.title + i} className="flex flex-wrap items-center gap-2 text-xs">
            {safeText(row.title)}<ProvenanceBadge status={row.status.split(" · ")[0]} sourceUrl={row.url} collectedAt={row.collected_at} />
          </li>)}
        </ul>
      </details>}
    </div>}
  </div>;
}
