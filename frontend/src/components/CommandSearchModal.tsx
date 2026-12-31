"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { searchKey } from "@/lib/matching";
import { policyTabs } from "@/lib/policyNavigation";
import { useRemote } from "@/lib/workspace";
import type { ResourceTarget } from "@/types/navigation";
import { Empty, Failure, Loading, Modal } from "./WorkspaceUI";

interface SearchRow {
  title: string;
  detail: string;
  fields: string[];
  target: ResourceTarget;
}

async function loadIndex(agentOnly = false): Promise<Record<string, SearchRow[]>> {
  const [majors, labs, jobs, competitions, directions, policies, experiences, graduate, companies] = await Promise.all([
    api.getMajorsCatalog(), api.listLabs(), api.listOutlets(), api.listCompetitions(), api.listDirections(), api.getPolicies(), agentOnly ? undefined : api.getExperiences(),
    api.listGraduatePrograms(), api.listCompanies(),
  ]);
  return {
    专业: majors.majors.map((row) => ({ title: row.major_name, detail: row.college, fields: [row.major_code, row.major_id],
      target: { view: "courses", id: row.major_id } })),
    课题组: labs.map((row) => ({ title: row.lab_name, detail: [row.advisor_name, row.college, row.campus].filter(Boolean).join(" · "),
      fields: [...row.research_directions, ...(row.secondary_campuses ?? []), ...Object.values(row.required_skills).flatMap((entry) => entry ?? [])],
      target: { view: "labs", id: row.lab_id } })),
    岗位: [
      { title: "工作岗位与 AI 预警（306 岗位）", detail: "就业岗位全库", fields: ["校招", "AI 冲击", "工作岗位"],
        target: { view: "outlets", id: "" } },
      ...jobs.map((row): SearchRow => ({ title: row.title, detail: row.category,
        fields: [row.role_summary, row.industry_sector, row.degree_preference ?? "", row.suzhou_ecosystem_fit ?? "",
          row.cross_major_difficulty ?? "", row.ai_impact_warning?.risk_level ?? "", ...row.must_have_skills],
        target: { view: "outlets", id: row.outlet_id } })),
    ],
    研究生方向: graduate.programs.map((row) => ({ title: row.program_name, detail: row.program_code + " · " + row.college,
      fields: [row.degree_type, row.study_mode, ...row.preliminary_subjects, ...row.research_directions, ...row.related_undergrad_majors],
      target: { view: "grad_paths", id: "graduate_programs", sectionId: row.program_id } })),
    实习企业: [
      { title: "江浙沪优质实习企业库（235 家）", detail: "企业目录", fields: ["长三角", "实习公司", "企业库"],
        target: { view: "companies", id: "" } },
      ...companies.map((row): SearchRow => ({ title: row.company_name, detail: row.city + " · " + row.district_or_park,
        fields: [row.short_name, row.company_type, row.industry_sector, ...row.suited_majors, ...row.typical_intern_roles],
        target: { view: "companies", id: row.company_id } })),
    ],
    竞赛: competitions.map((row) => ({ title: row.name, detail: row.tier_label, fields: [...(row.aliases ?? []), ...row.required_skills, row.registration_window ?? "",
      row.hard_tech_track ?? "", row.tier_reason ?? "", row.tier],
      target: { view: "competitions", id: row.comp_id } })),
    方向: directions.directions.map((row) => ({ title: row.name, detail: row.domain_group, fields: [row.tagline, row.summary, ...row.recommended_skills],
      target: { view: "directions", id: row.direction_id } })),
    互动沙盘与辩题: !experiences ? [] : [
      ...experiences.crossroads_debates.map((row): SearchRow => ({ title: row.title, detail: row.category,
        fields: [row.option_a, row.option_b, row.hook_question, row.debate_id], target: { view: "play", id: "debates", debateId: row.debate_id } })),
      ...experiences.persona_quiz.archetypes.map((row): SearchRow => ({ title: row.name, detail: row.campus_landmark,
        fields: [row.rarity_tag, row.tagline, ...row.traits, row.archetype_id], target: { view: "play", id: "quiz", archetypeId: row.archetype_id } })),
    ],
    政策: policyTabs.flatMap(({ view, id, label, aliases }) => {
      const guide = policies.policy_decoders?.guides?.[id];
      return [{ title: label, detail: "政策图解", fields: [...aliases, guide?.headline ?? "", guide?.plain_tldr.what_is_it ?? ""], target: { view, id } },
        ...(guide?.jargon_buster ?? []).map((term) => ({ title: term.term, detail: label, fields: [term.plain_meaning],
          target: { view, id, jargon: term.term } }))];
    }),
  };
}

export function CommandSearchModal({ open, onClose, onOpen, agentOnly = false }: {
  open: boolean; onClose: () => void; onOpen: (target: ResourceTarget) => void; agentOnly?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const index = useRemote(agentOnly ? "agent-command-index" : "global-command-index", () => loadIndex(agentOnly), open);
  const needle = searchKey(query);
  const groups = Object.entries(index.data ?? index.previous ?? {}).map(([group, items]) => [group, needle ? items.map((row) => {
    const title = searchKey(row.title);
    const score = title === needle ? 4 : title.includes(needle) ? 3
      : row.fields.some((field) => searchKey(field) === needle) ? 2
      : [row.detail, ...row.fields].some((field) => searchKey(field).includes(needle)) ? 1 : 0;
    return { row, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ row }) => row) : items.slice(0, 2)] as const);
  const rows = groups.flatMap(([, items]) => items);
  const selected = Math.min(active, rows.length - 1);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    if (open && selected >= 0) document.getElementById(`${id}-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [open, selected, id]);

  function reset() {
    setQuery("");
    setActive(0);
  }

  function close() {
    reset();
    onClose();
  }

  function openResult(target: ResourceTarget) {
    reset();
    onOpen(target);
  }

  function keyboard(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !rows.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((selected + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openResult(rows[selected].target);
    }
  }

  return <Modal open={open} onClose={close} label="全站秒搜" wide>
    <div className="section-bar"><h2 className="section-title flex items-center gap-2"><Search size={17} className="text-lake" />全站秒搜</h2>
      <button type="button" className="studio-button" onClick={close} aria-label="关闭全站秒搜"><X size={17} /></button></div>
    <div className="space-y-3 p-4">
      <input ref={input} className="studio-input w-full" role="combobox" aria-label="检索苏大学途资源"
        aria-expanded={open} aria-controls={id} aria-autocomplete="list" aria-activedescendant={selected >= 0 ? `${id}-${selected}` : undefined}
        value={query} autoComplete="off" placeholder="搜专业、岗位、实习企业、导师、竞赛或政策"
        onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={keyboard} />
      {index.loading && !index.previous && <Loading label="正在载入全站索引…" />}
      {index.error && <Failure message={index.error} retry={index.retry} />}
      <div id={id} role="listbox" aria-label="搜索结果" className="command-results">
        {groups.map(([group, items]) => items.length ? <div role="group" aria-label={group} key={group}>
          <h3 className="px-3 py-2 text-xs font-semibold text-ink-muted">{group} · {items.length}</h3>
          {items.map((row) => {
            const position = rows.indexOf(row);
            return <div id={`${id}-${position}`} role="option" aria-selected={position === selected} className="command-result"
              key={JSON.stringify(row.target)} onMouseDown={(event) => event.preventDefault()} onClick={() => openResult(row.target)}>
              <span className="font-medium">{row.title}</span><span className="text-xs text-ink-muted">{row.detail}</span>
            </div>;
          })}
        </div> : null)}
      </div>
      {index.data && !rows.length && <Empty>没有找到符合条件的资源。</Empty>}
      <p className="text-xs text-ink-muted">↑ ↓ 选择 · Enter 打开 · Esc 关闭</p>
    </div>
  </Modal>;
}
