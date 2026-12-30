import type { CalendarEvent } from "@/types/api";
import { safeSourceUrl, safeStudentText } from "../privacy";

const invalidCalendarText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const dayMs = 86_400_000;
const utcStamp = (time: Date) => time.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const eventText = (value: string) => safeStudentText(value, undefined, true);

export function shanghaiDate(now: Date) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (key: string) => Number(parts.find(({ type }) => type === key)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

export const icsText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\r\n|[\r\n]/g, "\\n").replace(/[;,]/g, "\\$&");

export function foldIcsLine(line: string) {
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

export function calendarOccurrence(event: CalendarEvent, now: Date) {
  const today = shanghaiDate(now);
  if (!Number.isInteger(event.month) || event.month < 1 || event.month > 12) return null;
  const monthAnchor = new Date(Date.UTC(today.year + Number(event.month < today.month), event.month - 1, 1));
  const occurrence = event.occurrence_date ? new Date(event.occurrence_date + "T00:00:00Z") : monthAnchor;
  if (
    !Number.isFinite(+occurrence) ||
    (event.occurrence_date &&
      (occurrence.toISOString().slice(0, 10) !== event.occurrence_date || occurrence.getUTCMonth() + 1 !== event.month))
  ) {
    return null;
  }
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
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SooPath Advisor//Campus Calendar 8.0//ZH",
    "CALSCALE:GREGORIAN",
  ];
  for (const event of events) {
    const occurrence = calendarOccurrence(event, now);
    if (!occurrence || !event.event_id.trim() || /[\u0000-\u001f\u007f]/.test(event.event_id)) return null;
    const uid = encodeURIComponent(event.event_id) + "-" + occurrence.year + "@soopath.local";
    if (seen.has(uid)) return null;
    seen.add(uid);
    const url = safeSourceUrl(event.source_url).url;
    const details = [event.period_label, event.action_summary, ...(event.checklist_items ?? [])];
    if ([event.title, ...details].some((value) => !value.trim() || invalidCalendarText.test(value))) return null;
    const dateNote = event.occurrence_date
      ? "请以当年正式通知确认日期。"
      : "筹备提醒按该月 1 日生成。具体日期请核对当年正式通知。";
    const description = [...details, dateNote].map(eventText).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + uid,
      "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + occurrence.date,
      "SUMMARY:" + icsText(eventText(event.title)),
      "DESCRIPTION:" + icsText(description),
      "STATUS:TENTATIVE",
      "TRANSP:TRANSPARENT",
    );
    if (url) lines.push("URL:" + new URL(url).href);
    if (event.prep_lead_days && Number.isInteger(event.prep_lead_days) && event.prep_lead_days > 0) {
      // 09:00 in Shanghai is 01:00 UTC for these planning dates.
      const alarm = new Date(occurrence.timestamp - event.prep_lead_days * dayMs + 3_600_000);
      if (+alarm > +now) {
        lines.push(
          "BEGIN:VALARM",
          "TRIGGER;VALUE=DATE-TIME:" + utcStamp(alarm),
          "ACTION:DISPLAY",
          "DESCRIPTION:" + icsText(eventText("提前筹备 · " + event.title)),
          "END:VALARM",
        );
      }
    }
    lines.push("END:VEVENT");
  }
  return [...lines, "END:VCALENDAR"].map(foldIcsLine).join("\r\n") + "\r\n";
}
