"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { api } from "@/lib/api";
import { searchKey } from "@/lib/matching";
import { ACADEMIC_SKILLS } from "@/lib/core/academicSkills";
import { latestArtifactsList } from "@/lib/core/artifactStore";
import type { AgentSession } from "@/lib/state/useAgentSession";
import type { AcademicSkillId, AgentArtifactKind, PinnedEntityRef } from "@/types/agentStream";

const labels = { lab: "课题组", competition: "竞赛", policy: "政策", major: "专业", artifact: "画布" };
const canvases: Record<AgentArtifactKind, string> = {
  weekly_plan: "周计划", outreach_email: "套磁信", academic_checklist: "学分单",
  gpa_diagnostic: "GPA诊断", decision_matrix: "决策矩阵",
};
interface Row {
  title: string;
  detail: string;
  category: string;
  key: string;
  entity?: PinnedEntityRef;
  skill?: AcademicSkillId;
}

function row(entity_type: PinnedEntityRef["entity_type"], entity_id: string, title: string, detail: string): Row {
  const category = labels[entity_type];
  return { title, detail, category, key: searchKey([category, title, detail, entity_id].join(" ")),
    entity: { entity_type, entity_id, title } };
}

async function loadCatalog() {
  const groups = await Promise.allSettled([
    api.getMajorsCatalog().then(d => d.majors.map(m => row("major", m.major_id, m.major_name, m.college + " · " + m.major_code))),
    api.listLabs().then(labs => labs.map(l => row("lab", l.lab_id, l.lab_name,
      [l.advisor_name, l.college, ...l.research_directions].filter(Boolean).join(" · ")))),
    api.listCompetitions().then(list => list.map(c => row("competition", c.comp_id, c.name,
      [c.tier_label, ...(c.aliases ?? [])].join(" · ")))),
    api.listPolicyReferences().then(list => list.map(p => row("policy", p.entity_id, p.title, p.summary))),
  ]);
  return { rows: groups.flatMap(g => g.status === "fulfilled" ? g.value : []), partial: groups.some(g => g.status === "rejected") };
}

const skills: Row[] = ACADEMIC_SKILLS.map(s => ({
  title: s.command, category: "技能", detail: s.instruction.split(" 流程")[0], skill: s.id,
  key: searchKey(s.command + s.query + s.instruction),
}));

type Token = { symbol: "@" | "/"; start: number; end: number; query: string };

export function useComposerMentions(session: AgentSession, input: RefObject<HTMLTextAreaElement>, text: string, setText: (s: string) => void) {
  const [token, setToken] = useState<Token>();
  const [active, setActive] = useState(0);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof loadCatalog>>>();
  const [needle, setNeedle] = useState("");
  const symbol = token?.symbol;
  const query = token?.query ?? "";
  useEffect(() => {
    if (symbol !== "@") return;
    let live = true;
    if (!catalog || catalog.partial) void loadCatalog().then(data => { if (live) setCatalog(data); });
    return () => { live = false; };
  }, [symbol]); // Retry partial results on the next opening only.

  useEffect(() => {
    if (!query || symbol === "/") { setNeedle(searchKey(query)); return; }
    const timer = setTimeout(() => setNeedle(searchKey(query)), 120);
    return () => clearTimeout(timer);
  }, [query, symbol]);

  const rows = useMemo(() => {
    if (!symbol) return [];
    if (symbol === "/") return skills.filter(s => s.key.includes(needle));
    const drafts = latestArtifactsList(session.artifactHistory).map(a =>
      row("artifact", a.artifact_id, "当前" + canvases[a.kind], a.title + " · v" + a.version));
    const available = [...drafts, ...(catalog?.rows ?? [])].filter(r => !session.pinnedEntities.some(p =>
      p.entity_type === r.entity?.entity_type && p.entity_id === r.entity.entity_id));
    const scored = available.map(r => {
      const title = searchKey(r.title);
      const score = !needle ? 1 : title === needle ? 5 : title.startsWith(needle) ? 4 : title.includes(needle) ? 3 :
        r.key.includes(needle) ? 2 : needle.length > 1 && Array.from(needle).every(c => title.includes(c)) ? 1 : 0;
      return { r, score };
    }).filter(s => s.score).sort((a, b) => b.score - a.score);
    // Give each matching collection a slot before filling the remaining places.
    const first = new Map<string, Row>();
    for (const { r } of scored) if (!first.has(r.category)) first.set(r.category, r);
    return Array.from(new Set([...Array.from(first.values()), ...scored.map(s => s.r)])).slice(0, 8);
  }, [symbol, needle, catalog, session.pinnedEntities, session.artifactHistory]);
  const full = symbol === "@" && session.pinnedEntities.length >= 5;
  const searching = symbol === "@" && searchKey(query) !== needle;
  const options = full || searching ? [] : rows;
  const index = active < options.length ? active : 0;

  function detect(value: string, end: number) {
    const match = value.slice(0, end).match(/([@/])([^@/\s，。！？]{0,60})$/);
    if (!match || match.index === undefined || /[a-z0-9.:/]/i.test(value[match.index - 1] ?? "")) {
      setToken(undefined);
      return;
    }
    setActive(0);
    setToken({ symbol: match[1] as Token["symbol"], query: match[2], start: match.index, end });
  }

  function focusAt(pos: number) {
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(pos, pos); });
  }

  function open(symbol: Token["symbol"]) {
    const start = input.current?.selectionStart ?? text.length;
    const end = input.current?.selectionEnd ?? start;
    const needsSpace = start > 0 && /[a-z0-9.:/]/i.test(text[start - 1] ?? "");
    const prefix = needsSpace ? " " : "";
    const tokenStart = start + prefix.length;
    setText(text.slice(0, start) + prefix + symbol + text.slice(end));
    setToken({ symbol, query: "", start: tokenStart, end: tokenStart + 1 });
    setActive(0);
    focusAt(tokenStart + 1);
  }

  function pick(r: Row) {
    if (!token) return;
    if (r.entity) session.pinEntity(r.entity);
    if (r.skill) session.setActiveSkillId(r.skill);
    setText(text.slice(0, token.start) + text.slice(token.end));
    setToken(undefined);
    focusAt(token.start);
  }

  function handleKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!token || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    if (e.key === "Escape") setToken(undefined);
    else if (e.key === "Enter" && !e.shiftKey) {
      if (options[index]) pick(options[index]);
    } else if (options.length && ["ArrowUp", "ArrowDown"].includes(e.key)) {
      setActive((index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else return false;
    e.preventDefault();
    return true;
  }

  return { open, detect, handleKey, close: () => setToken(undefined), symbol, options, index, pick,
    partial: symbol === "@" && catalog?.partial,
    hint: full ? "已引用 5 项，请先移除一项" : searching || (symbol === "@" && !catalog) ? "正在查找校本条目…" : "没有找到匹配项，换个关键词试试" };
}

export function ComposerMentionsPopover({ menu }: { menu: ReturnType<typeof useComposerMentions> }) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => { selected.current?.scrollIntoView({ block: "nearest" }); }, [menu.index, menu.options]);
  if (!menu.symbol) return null;
  const label = menu.symbol === "@" ? "引用画布与校本资料" : "苏大学业技能";
  return <div className="aw-mentions">
    <header><b>{label}</b><small>↑ ↓ 选择 · Enter 挂载 · Esc 关闭</small></header>
    {menu.partial && <p>部分目录暂不可用，重新打开可重试。</p>}
    <div role="listbox" id="aw-choices" aria-label={label}>
      {menu.options.map((r, i) => <button type="button" key={r.category + (r.entity?.entity_id ?? r.skill)}
        ref={i === menu.index ? selected : undefined} id={"aw-choice-" + i} role="option" tabIndex={-1}
        aria-selected={i === menu.index} onMouseDown={e => e.preventDefault()} onClick={() => menu.pick(r)}>
        <span>{r.category}</span><b>{r.title}</b><small>{r.detail}</small>
      </button>)}
    </div>
    {!menu.options.length && <p role="status">{menu.hint}</p>}
  </div>;
}
