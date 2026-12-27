import type { AgentTurnResponse } from "@/types/api";
import { safeSourceUrl, safeText } from "@/lib/privacy";

export function AgentAnswer({ answer }: { answer: AgentTurnResponse }) {
  return <p className="agent-answer">{answer.reply.split(/(\[E\d+\])/g).map((part,i) => {
    const source = /^\[E\d+\]$/.test(part) && answer.cited_sources[Number(part.slice(2,-1))-1];
    if (!source) return part;
    const target = safeSourceUrl(source.url);
    return target.passed && target.url ? <a key={i} className="agent-source" href={target.url}
      target="_blank" rel="noreferrer" title={source.title}>{part}</a> : part;
  })}</p>;
}

export function DecisionTradeoffCards({ answer }: { answer: AgentTurnResponse }) {
  const sources = answer.cited_sources;
  function link(eid: string, full = false) {
    const s = sources[Number(eid.slice(1))-1];
    if (!s) return null;
    const url = safeSourceUrl(s.url);
    const label = <>[{eid}]{full && " "+safeText(s.title)+" · "+s.status}</>;
    return url.passed && /^https?:\/\//i.test(url.url)
      ? <a className="agent-source" key={eid} href={url.url} target="_blank" rel="noreferrer" title={s.title}>{label}</a>
      : <span key={eid}>{label}</span>;
  }
  return <>
    <div className="agent-paths">{answer.decision_tradeoffs.map((c,i) => <article key={i}>
      <div className="agent-path-index">路径 {String(i+1).padStart(2,"0")} {c.evidence_ids.map(e => link(e))}</div>
      <h3>{safeText(c.option_title)}</h3>
      <p><b>适合</b>{safeText(c.fit_for)}</p>
      <p><b>收获</b>{safeText(c.upside)}</p>
      <p className="agent-caution"><b>避坑</b>{safeText(c.risk_warning)}</p>
    </article>)}</div>
    {!!sources.length && <details className="agent-sources"><summary>查阅原始依据 · {sources.length} 条</summary>
      {sources.map((_,i) => link("E"+(i+1),true))}
    </details>}
  </>;
}
