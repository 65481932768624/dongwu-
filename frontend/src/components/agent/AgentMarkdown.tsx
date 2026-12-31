import type { ReactNode } from "react";
import type { AgentEvidenceItem } from "@/types/agentStream";
import { safeSourceUrl } from "@/lib/privacy";

export function EvidenceLink({ eid, evidence }: { eid: string; evidence: AgentEvidenceItem[] }) {
  const item = evidence.find(e => e.eid === eid);
  const url = item && (!item.confidence_status || item.confidence_status === "已核实") && safeSourceUrl(item.source_url).url;
  return url ? <a className="aw-cite" href={url} target="_blank" rel="noopener noreferrer"
    title={item.title} aria-label={eid + " " + item.title}>{eid}</a> : <sup title={item?.title}>[{eid}]</sup>;
}

export function AgentMarkdown({ text, evidence = [], streaming }: {
  text: string; evidence?: AgentEvidenceItem[]; streaming?: boolean;
}) {
  function inline(line: string): ReactNode[] {
    return line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[E\d+\])/g).map((part, i) => {
      if (i % 2 === 0) return part;
      if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
      if (part.startsWith("**")) return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
      return <EvidenceLink key={i} eid={part.slice(1, -1)} evidence={evidence} />;
    });
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  const bullet = /^\s*[-*+]\s+/;
  const ordered = /^\s*\d+[.)、]\s*/;
  const quote = /^>\s?/;
  const heading = /^(#{1,3})\s+(.+)/;
  const fence = /^```/;
  let i = 0;
  while (i < lines.length) {
    const key = i, line = lines[i];
    const title = line.match(heading);
    if (!line.trim()) { i++; continue; }
    if (fence.test(line)) {
      const source: string[] = [];
      i++;
      while (i < lines.length && !fence.test(lines[i])) source.push(lines[i++]);
      blocks.push(<pre key={key}><code>{source.join("\n")}</code></pre>);
      i++;
    } else if (title) {
      blocks.push(title[1].length === 3 ? <h3 key={key}>{inline(title[2])}</h3> : <h2 key={key}>{inline(title[2])}</h2>);
      i++;
    } else if (bullet.test(line) || ordered.test(line)) {
      const numbered = ordered.test(line);
      const rule = numbered ? ordered : bullet;
      const items: ReactNode[] = [];
      while (i < lines.length && rule.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(rule, ""))}</li>);
        i++;
      }
      blocks.push(numbered ? <ol key={key} start={parseInt(line, 10)}>{items}</ol> : <ul key={key}>{items}</ul>);
    } else if (quote.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && quote.test(lines[i])) rows.push(lines[i++].replace(quote, ""));
      blocks.push(<blockquote key={key}>{inline(rows.join("\n"))}</blockquote>);
    } else {
      const rows = [line];
      i++;
      while (i < lines.length && lines[i].trim() && ![heading, bullet, ordered, quote, fence].some(r => r.test(lines[i]))) rows.push(lines[i++]);
      blocks.push(<p key={key}>{inline(rows.join("\n"))}</p>);
    }
  }
  return <div className={"aw-md" + (streaming ? " aw-writing" : "")}>{blocks}</div>;
}
