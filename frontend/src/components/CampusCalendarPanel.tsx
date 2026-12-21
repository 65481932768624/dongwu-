"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Download } from "lucide-react";
import { api } from "@/lib/api";
import { safeSourceUrl } from "@/lib/privacy";
import { checklistItemKey, grades, safeStudentText, useCalendarChecks, useRemote, type Profile } from "@/lib/workspace";
import type { CalendarEvent } from "@/types/api";
import { policyTabs } from "@/lib/policyNavigation";
import type { ResourceTarget } from "./ConversationalHubView";
import { Empty, Failure, Loading, Source } from "./WorkspaceUI";

const categories: Record<string, string> = {
  保研: "lake", 党团奖助: "dongwu", 就业实习: "pine", 竞赛大创: "ginkgo",
  考公选调: "lake", 考研: "ginkgo", 选课学业: "neutral", 征兵入伍: "dongwu", 国际留学: "lake",
};
const urgencies = ["红线必办", "重点提前筹备", "常规关注"] as const;
const urgencyTone = ["dongwu", "ginkgo", "neutral"];
const months = Array.from({ length: 12 }, (_, index) => index + 1);
const views = [["radar", "未来 60 天紧迫雷达"], ["heat", "12 个月学年热力网格"], ["agenda", "全年日程与打卡清单"]] as const;
const eventUrgency = (event: CalendarEvent) => event.urgency && urgencies.includes(event.urgency) ? event.urgency : "常规关注";
const gradeMatch = (event: CalendarEvent, grade: string) => event.target_grades.includes(grade) || event.target_grades.includes("全体本科生");
const eventText = (value: string) => safeStudentText(value, undefined, true);

function policyTarget(event: CalendarEvent): ResourceTarget | undefined {
  const { policy_view: view, policy_tab: id } = event;
  if (view === "courses" && id === "credits" || view === "competitions" && id === "gantt") return { view, id };
  const policy = policyTabs.find((tab) => tab.view === view && tab.id === id);
  if (policy) return { view: policy.view, id: policy.id };
  return undefined;
}

function shanghaiDate(now: Date) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const part = (key: string) => Number(parts.find(({ type }) => type === key)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r\n|[\r\n]/g, "\\n").replace(/[;,]/g, "\\$&");

function foldIcsLine(line: string) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let folded = "";
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      folded += "\r\n ";
      bytes = 1;
    }
    folded += char;
    bytes += size;
  }
  return folded;
}

const invalidCalendarText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const dayMs = 86_400_000;
const utcStamp = (time: Date) => time.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function calendarOccurrence(event: CalendarEvent, now: Date) {
  const today = shanghaiDate(now);
  if (!Number.isInteger(event.month) || event.month < 1 || event.month > 12) return null;
  const monthAnchor = new Date(Date.UTC(today.year + Number(event.month < today.month), event.month - 1, 1));
  const occurrence = event.occurrence_date ? new Date(event.occurrence_date + "T00:00:00Z") : monthAnchor;
  if (!Number.isFinite(+occurrence) || (event.occurrence_date &&
      (occurrence.toISOString().slice(0, 10) !== event.occurrence_date || occurrence.getUTCMonth() + 1 !== event.month))) return null;
  return {
    year: occurrence.getUTCFullYear(),
    date: utcStamp(occurrence).slice(0, 8),
    daysAway: (+occurrence - Date.UTC(today.year, today.month - 1, today.day)) / dayMs,
    timestamp: +occurrence,
  };
}

export function calendarRadar(events: CalendarEvent[], now: Date) {
  return events.filter((event) => {
    const date = calendarOccurrence(event, now);
    return date !== null && date.daysAway >= 0 && date.daysAway <= 60;
  });
}

export function calendarCheckKey(event: CalendarEvent, now: Date) {
  return calendarOccurrence(event, now)?.year + ":" + encodeURIComponent(event.event_id);
}

export function campusCalendarIcs(events: CalendarEvent[], now = new Date()) {
  if (!events.length) return null;
  const stamp = utcStamp(now);
  const seen = new Set<string>();
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SooPath Advisor//Campus Calendar 8.0//ZH", "CALSCALE:GREGORIAN"];
  for (const event of events) {
    const occurrence = calendarOccurrence(event, now);
    if (!occurrence || !event.event_id.trim() || /[\u0000-\u001f\u007f]/.test(event.event_id)) return null;
    const uid = encodeURIComponent(event.event_id) + "-" + occurrence.year + "@soopath.local";
    if (seen.has(uid)) return null;
    seen.add(uid);
    const url = safeSourceUrl(event.source_url).url;
    const details = [event.period_label, event.action_summary, ...(event.checklist_items ?? [])];
    if ([event.title, ...details].some((value) => !value.trim() || invalidCalendarText.test(value))) return null;
    const dateNote = event.occurrence_date ? "请以当年正式通知确认日期。" : "筹备提醒按该月 1 日生成。具体日期请核对当年正式通知。";
    const description = [...details, dateNote].map(eventText).join("\n");
    lines.push("BEGIN:VEVENT", "UID:" + uid,
      "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + occurrence.date, "SUMMARY:" + icsText(eventText(event.title)),
      "DESCRIPTION:" + icsText(description), "STATUS:TENTATIVE", "TRANSP:TRANSPARENT");
    if (url) lines.push("URL:" + new URL(url).href);
    if (event.prep_lead_days && Number.isInteger(event.prep_lead_days) && event.prep_lead_days > 0) {
      // 09:00 in Shanghai is 01:00 UTC for these planning dates.
      const alarm = new Date(occurrence.timestamp - event.prep_lead_days * dayMs + 3_600_000);
      if (+alarm > +now) lines.push("BEGIN:VALARM", "TRIGGER;VALUE=DATE-TIME:" + utcStamp(alarm), "ACTION:DISPLAY",
        "DESCRIPTION:" + icsText(eventText("提前筹备 · " + event.title)), "END:VALARM");
    }
    lines.push("END:VEVENT");
  }
  return [...lines, "END:VCALENDAR"].map(foldIcsLine).join("\r\n") + "\r\n";
}

export function CampusCalendarPanel({ profile, onOpen }: { profile: Profile; onOpen: (target: ResourceTarget) => void }) {
  const [now, setNow] = useState(() => new Date());
  const current = shanghaiDate(now).month;
  const [view, setView] = useState<typeof views[number][0]>("radar");
  const [month, setMonth] = useState(0);
  const [category, setCategory] = useState("");
  const [grade, setGrade] = useState("");
  const [urgency, setUrgency] = useState("");
  const [checks, updateChecks, ready] = useCalendarChecks();
  const [jumpToAgenda, setJumpToAgenda] = useState(false);
  const agenda = useRef<HTMLHeadingElement>(null);
  const policies = useRemote("toolbox-calendar", api.getPolicies);
  const calendar = policies.data?.campus_calendar;
  const events = calendar?.events ?? [];
  const myGrade = grades[profile.grade - 1];
  const compare = (a: CalendarEvent, b: CalendarEvent) => urgencies.indexOf(eventUrgency(a)) - urgencies.indexOf(eventUrgency(b)) ||
    Number(gradeMatch(b, myGrade)) - Number(gradeMatch(a, myGrade));
  const radar = calendarRadar(events, now).sort((a, b) => compare(a, b) ||
    calendarOccurrence(a, now)!.daysAway - calendarOccurrence(b, now)!.daysAway);
  const filtered = events.filter((event) => (!month || event.month === month) && (!category || event.category === category) &&
    (!grade || gradeMatch(event, grade)) && (!urgency || eventUrgency(event) === urgency))
    .sort((a, b) => a.month - b.month || compare(a, b));
  const monthGroups = months.map((value) => events.filter((event) => event.month === value).sort(compare));
  const peak = Math.max(1, ...monthGroups.map((group) => group.length));
  const rows = view === "radar" ? radar : filtered;
  const exported = view === "heat" ? monthGroups.flat() : rows;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    setNow(new Date());
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (view === "agenda" && jumpToAgenda && agenda.current) {
      agenda.current.focus({ preventScroll: true });
      agenda.current.scrollIntoView({ block: "start" });
      setJumpToAgenda(false);
    }
  }, [jumpToAgenda, view]);

  function download() {
    const contents = campusCalendarIcs(exported, now);
    if (!contents) return;
    const url = URL.createObjectURL(new Blob([contents], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "苏大全学年作战日历.ics";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="studio-panel policy-editorial v8-panel space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1"><h2 className="v8-headline">苏大全学年作战日历 v8.0</h2>
        <p className="text-sm text-ink-secondary">{events.length > 0 && events.length + " 个节点 · "}{calendar?.categories?.length ?? 9} 个专题 · 上海时间</p></div>
      <button type="button" className="studio-button" onClick={download} disabled={!exported.length}><Download size={15} aria-hidden="true" />导出当前日程 (.ics)</button>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="日历视图">{views.map(([id, label]) =>
      <button type="button" className="filter-chip" key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</nav>
    {policies.loading && <Loading label="正在加载校园日历…" />}
    {policies.error && <Failure message={policies.error} retry={policies.retry} />}
    {calendar && view === "heat" && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {monthGroups.map((group, index) => {
        const value = index + 1;
        const red = group.filter((event) => eventUrgency(event) === "红线必办").length;
        return <button className="v8-month v8-action text-left" type="button" aria-current={value === current ? "date" : undefined}
          key={value} onClick={() => { setMonth(value); setCategory(""); setGrade(""); setUrgency(""); setView("agenda"); setJumpToAgenda(true); }}>
          <span className="flex flex-wrap items-baseline justify-between gap-1"><strong className="text-xl text-lake">{value} 月</strong>
            {value === current && <span className="studio-tag studio-tag-lake">本月</span>}</span>
          <span className="block text-xs">{group.length} 项 · <strong className="text-dongwu">{red} 项红线</strong></span>
          <progress className="v8-progress" value={group.length} max={peak} aria-label={value + " 月活动密度"} />
          <span className="block space-y-1">{group.slice(0, 2).map((event) =>
            <span className="block text-xs leading-5" key={event.event_id}>{eventText(event.title)}</span>)}</span>
        </button>;
      })}
    </div>}
    {calendar && view === "agenda" && <div className="space-y-3">
      <h3 className="section-title v8-anchor" ref={agenda} tabIndex={-1}>{month ? month + " 月详细日程" : "全年详细日程"}</h3>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <label className="v8-field">月份<select className="studio-input" value={month} onChange={(event) => setMonth(Number(event.target.value))}>
          <option value={0}>全部月份</option>{months.map((value) => <option key={value} value={value}>{value} 月</option>)}</select></label>
        <label className="v8-field">类别<select className="studio-input" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">全部类别</option>{calendar.categories?.map((value) => <option key={value} value={value}>{eventText(value)}</option>)}</select></label>
        <label className="v8-field">年级<select className="studio-input" value={grade} onChange={(event) => setGrade(event.target.value)}>
          <option value="">全部年级</option>{grades.map((value) => <option key={value} value={value}>{eventText(value)}</option>)}</select></label>
        <label className="v8-field">紧迫度<select className="studio-input" value={urgency} onChange={(event) => setUrgency(event.target.value)}>
          <option value="">全部紧迫度</option>{urgencies.map((value) => <option key={value} value={value}>{eventText(value)}</option>)}</select></label>
      </div>
    </div>}
    {view === "radar" && calendar && <p className="text-sm text-ink-secondary">未来 60 天 · 优先显示红线事项，并标出适合{myGrade}的日程。</p>}
    {calendar && view !== "heat" && <>
      <p className="text-sm text-ink-muted" aria-live="polite">{rows.length} 项日程 · {rows.filter((event) => checks[calendarCheckKey(event, now)]).length} 项完成</p>
      {!rows.length && <Empty>当前筛选条件下暂无节点。</Empty>}
      <ol className="grid gap-3 xl:grid-cols-2">{rows.map((event) => {
        const target = policyTarget(event);
        const relevant = gradeMatch(event, myGrade);
        const occurrenceKey = calendarCheckKey(event, now);
        const itemKey = (item: string) => occurrenceKey + ":" + checklistItemKey(item);
        const level = eventUrgency(event);
        return <li className="v8-event space-y-3" data-relevant={relevant} key={event.event_id}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={"studio-tag studio-tag-" + (categories[event.category] ?? "neutral")}>{eventText(event.category)}</span>
            <span className={"studio-tag studio-tag-" + urgencyTone[urgencies.indexOf(level)]}>{level}</span>
            {Number.isInteger(event.prep_lead_days) && <span className="studio-tag studio-tag-neutral">提前 {event.prep_lead_days} 天筹备</span>}
            {relevant && <span className="studio-tag studio-tag-pine">适合当前年级</span>}
          </div>
          <h3 className="font-semibold leading-6">{eventText(event.title)}</h3>
          <p className="text-xs text-ink-secondary">{eventText(event.period_label)} · {event.target_grades.map(eventText).join("、")}</p>
          <p className="text-sm leading-6">{eventText(event.action_summary)}</p>
          <label className="v8-check font-medium"><input type="checkbox" checked={Boolean(checks[occurrenceKey])} disabled={!ready}
            onChange={(change) => updateChecks(occurrenceKey, change.target.checked)} />标记完成<span className="sr-only"> · {eventText(event.title)}</span></label>
          {!!event.checklist_items?.length && <details className="v8-details rounded-panel border border-stone">
            <summary>办理清单 · {event.checklist_items.filter((item) => checks[itemKey(item)]).length} / {event.checklist_items.length}</summary>
            <ul className="space-y-2 px-3 pb-3">{event.checklist_items.map((item) => <li key={itemKey(item)}>
              <label className="v8-check"><input type="checkbox" checked={Boolean(checks[itemKey(item)])} disabled={!ready}
                onChange={(change) => updateChecks(itemKey(item), change.target.checked)} />{eventText(item)}</label></li>)}</ul>
          </details>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Source value={{ ...event, source_url: safeSourceUrl(event.source_url).url,
              confidence_status: eventText(event.confidence_status) }} compact />
            {target && <button className="text-link inline-flex items-center gap-1 text-sm" type="button" onClick={() => onOpen(target)}>
              查看对应政策 / 作战图 <ArrowRight size={14} aria-hidden="true" />
            </button>}
          </div>
        </li>;
      })}</ol>
    </>}
    {calendar && <p className="text-xs leading-5 text-ink-secondary">仅有月份的事项按该月 1 日安排筹备提醒。请以当年公告确认实际日期。</p>}
  </section>;
}
