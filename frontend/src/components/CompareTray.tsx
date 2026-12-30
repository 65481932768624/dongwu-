"use client";

import { createContext, useContext, useRef, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import { outletRequiredSkills, searchKey, unique } from "@/lib/matching";
import { safeText } from "@/lib/workspace";
import type { CompetitionItem, DirectionItem, LabItem, OutletItem } from "@/types/api";
import { BulletList, Modal, Tags } from "./WorkspaceUI";

export interface CompareItem {
  id: string;
  title: string;
  summary: string;
  skills: string[];
  projects: string[];
  majors: string[];
  destinations: string[];
  degree?: string;
  crossMajor?: string;
  ecosystem?: string;
}

export type CompareAddResult = "added" | "exists" | "full";

export function outletCompare(row: OutletItem): CompareItem {
  return { id: row.outlet_id, title: row.title, summary: row.role_summary,
    skills: outletRequiredSkills(row),
    projects: row.recommended_projects, majors: row.related_majors, destinations: row.typical_employers,
    degree: row.degree_preference, crossMajor: row.cross_major_difficulty, ecosystem: row.suzhou_ecosystem_fit };
}

export function directionCompare(row: DirectionItem): CompareItem {
  return { id: row.direction_id, title: row.name, summary: row.summary, skills: row.recommended_skills,
    projects: row.what_to_do, majors: unique([...(row.suitable_majors ?? []), ...(row.suitable_disciplines ?? [])]),
    destinations: row.related_comp_keywords };
}

export function useComparePool() {
  const [items, setItems] = useState<CompareItem[]>([]);
  const latest = useRef<CompareItem[]>([]);
  latest.current = items;

  function toggle(item: CompareItem) {
    const previous = latest.current;
    const next = previous.some((row) => row.id === item.id)
      ? previous.filter((row) => row.id !== item.id)
      : previous.length < 2
        ? [...previous, item]
        : previous;
    latest.current = next;
    setItems(next);
  }

  function add(item: CompareItem): CompareAddResult {
    const previous = latest.current;
    if (previous.some((row) => row.id === item.id)) return "exists";
    if (previous.length >= 2) return "full";
    const next = [...previous, item];
    latest.current = next;
    setItems(next);
    return "added";
  }

  function replaceAt(index: 0 | 1, item: CompareItem) {
    const previous = latest.current;
    if (index !== 0 && index !== 1) return;
    if (previous.some((row) => row.id === item.id)) return;
    const next = [...previous];
    if (index < next.length) next[index] = item;
    else if (next.length < 2) next.push(item);
    latest.current = next;
    setItems(next);
  }

  return { items, toggle, add, replaceAt };
}

export type CompareState = ReturnType<typeof useComparePool>;
type CompareKind = "outlets" | "directions" | "labs" | "competitions";
const emptyPool: CompareState = { items: [], toggle: () => {}, add: () => "full", replaceAt: () => {} };
export const CompareContext = createContext<Record<CompareKind, CompareState>>({
  outlets: emptyPool, directions: emptyPool, labs: emptyPool, competitions: emptyPool,
});
export function useCompare(kind: CompareKind) {
  return useContext(CompareContext)[kind];
}
export function labCompare(row: LabItem): CompareItem {
  return { id: row.lab_id, title: row.lab_name,
    summary: [row.advisor_name, row.college, row.campus].filter(Boolean).join(" · "),
    skills: unique([...row.required_skills.core_tech, ...(row.required_skills.programming_and_tools ?? [])]),
    projects: row.research_directions, majors: row.related_majors, destinations: row.achievements };
}
export function competitionCompare(row: CompetitionItem): CompareItem {
  return { id: row.comp_id, title: row.name,
    summary: `${row.tier_label} · 升学认可度 ${row.postgrad_recognition} · 企业认可度 ${row.enterprise_recognition}`,
    skills: row.required_skills, projects: row.cross_major_team_blueprint ?? row.cross_major_roles.map((role) => role.role),
    majors: row.suitable_majors?.length ? row.suitable_majors : row.related_majors,
    destinations: [
      `报名 ${row.registration_window || "查当年通知"}`, `校选 ${row.school_selection_window || "查当年通知"}`,
      `初赛 ${row.preliminary_window || "查当年通知"}`, `决赛 ${row.final_window || "查当年通知"}`, row.frequency ?? "",
    ].filter(Boolean) };
}

export function CompareButton({ item, compare, label = "" }: { item: CompareItem; compare: CompareState; label?: string }) {
  const selected = compare.items.some((row) => row.id === item.id);
  return <button type="button" className="studio-button" aria-pressed={selected}
    disabled={!selected && compare.items.length >= 2} onClick={() => compare.toggle(item)}>
    {selected ? "移出 PK 对比" : label ? `加入${label} PK` : "加入 PK 对比"}
  </button>;
}

export function CompareTray({ compare, kind }: { compare: CompareState; kind: "outlet" | "direction" | "lab" | "competition" }) {
  const [open, setOpen] = useState(false);
  const { items, toggle } = compare;
  if (!items.length) return null;
  const common = items.length === 2 ? unique(items[0].skills.filter((value) =>
    items[1].skills.some((other) => searchKey(other) === searchKey(value)))) : [];
  const commonKeys = new Set(common.map(searchKey));
  return <>
    <div className="compare-tray" aria-label="已选对比项">
      <span className="text-sm font-semibold tabular-nums">PK 对比 {items.length}/2</span>
      {items.map((row) => <button className="filter-chip" type="button" key={row.id} onClick={() => {
        if (items.length === 1) setOpen(false);
        toggle(row);
      }} aria-label={`移除对比项 ${row.title}`}>{row.title} <X size={13} /></button>)}
      <button type="button" className="studio-primary" onClick={() => setOpen(true)}>开始横向 PK 对比 <ArrowRight size={15} /></button>
    </div>
    <Modal open={open} onClose={() => setOpen(false)} label="横向 PK 对比" wide>
      <div className="section-bar"><h2 className="section-title">横向 PK 对比</h2>
        <button className="studio-button" type="button" aria-label="关闭对比" onClick={() => setOpen(false)}><X size={17} /></button></div>
      <div className="table-scroll">
        <table className="studio-table compare-table">
          <thead><tr><th scope="col">对比项目</th>{items.map((row) => <th scope="col" key={row.id}>{row.title}</th>)}</tr></thead>
          <tbody>
            <tr><th scope="row">核心简介</th>{items.map((row) => <td key={row.id}>{safeText(row.summary)}</td>)}</tr>
            {kind === "outlet" && ([["学历门槛", "degree"], ["跨专业难度", "crossMajor"], ["苏州生态", "ecosystem"]] as const)
              .map(([label, field]) => <tr key={field}><th scope="row">{label}</th>{items.map((row) =>
                <td key={row.id}>{safeText(row[field] || "待核实")}</td>)}</tr>)}
            <tr><th scope="row">重合必备技能</th><td colSpan={items.length}>{common.length ? <Tags items={common} color="pine" />
              : items.length === 1 ? "选入第二项后查看重合技能" : "暂无重合技能"}</td></tr>
            <tr><th scope="row">{items.length === 1 ? "必备技能" : "各自独有技能"}</th>{items.map((row, i) =>
              <td key={row.id}><Tags items={row.skills.filter((value) => !commonKeys.has(searchKey(value)))} color={i ? "dongwu" : "lake"} /></td>)}</tr>
            <tr><th scope="row">{kind === "lab" ? "研究方向" : kind === "competition" ? "跨专业组队" : "推荐作品 / 项目"}</th>{items.map((row) => <td key={row.id}><BulletList items={row.projects} /></td>)}</tr>
            <tr><th scope="row">适配专业</th>{items.map((row) => <td key={row.id}><Tags items={row.majors} /></td>)}</tr>
            <tr><th scope="row">{{ outlet: "典型雇主", direction: "相关竞赛", lab: "课题成果", competition: "赛程与周期" }[kind]}</th>{items.map((row) =>
              <td key={row.id}><Tags items={row.destinations} /></td>)}</tr>
          </tbody>
        </table>
      </div>
    </Modal>
  </>;
}
