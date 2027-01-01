"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, Printer, X } from "lucide-react";
import { buildFullAcademicReportMarkdown, buildFullAcademicReportPrintHtml, latestArtifactsList } from "@/lib/core/artifactStore";
import { safeCopyText } from "@/lib/core/browserSafety";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { Modal } from "../WorkspaceUI";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState("");
  async function copy() {
    setState((await safeCopyText(value)) ? "已复制" : "请手动复制");
  }
  useEffect(() => {
    if (!state) return;
    const timeout = setTimeout(() => setState(""), 2200);
    return () => clearTimeout(timeout);
  }, [state]);
  return <button type="button" onClick={copy}>{state === "已复制" ? <Check size={14} /> : <Copy size={14} />}{state || label}</button>;
}

export function exportFile(value: string, name: string, type: string) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(new Blob([value], { type: type + ";charset=utf-8" }));
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

export function ReportActions({ session }: { session: AgentSession }) {
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const latest = latestArtifactsList(session.artifactHistory);
  function generate(print: boolean) {
    const sources = session.turns.flatMap(t => [...t.sources, ...t.evidence]);
    if (print) {
      try {
        const preview = window.open("", "_blank");
        if (!preview) { setBlocked(true); return; }
        preview.opener = null;
        preview.document.write(buildFullAcademicReportPrintHtml(latest, sources));
        preview.document.close();
        preview.focus();
        preview.print();
      } catch {
        setBlocked(true);
        return;
      }
    } else {
      exportFile(buildFullAcademicReportMarkdown(latest, sources), "东吴学途-个人学业规划报告.md", "text/markdown");
    }
    setOpen(false);
  }
  return <>
    <button type="button" className="aw-report" disabled={!latest.length || session.isStreaming}
      title={latest.length ? "整合全部最新版草稿与来源" : "生成画布后即可导出"}
      onClick={() => { setBlocked(false); setOpen(true); }}><Download size={14} />导出总报告</button>
    {open && <Modal open label="导出总报告" onClose={() => setOpen(false)}>
      <div className="aw-config aw-report-dialog">
        <div className="aw-meter"><h2>东吴学途 · 个人学业规划报告</h2>
          <button type="button" aria-label="关闭导出" onClick={() => setOpen(false)}><X size={17} /></button>
        </div>
        <p>将汇总本会话全部 {latest.length} 份最新版草稿及校内来源索引。请先保存调整后的矩阵权重。</p>
        <ul>{latest.map(a => <li key={a.kind}>{a.title} · v{a.version}</li>)}</ul>
        <div className="aw-actions">
          <button type="button" onClick={() => generate(false)}><Download size={15} />下载 Markdown</button>
          <button type="button" onClick={() => generate(true)}><Printer size={15} />打印 / 另存 PDF</button>
        </div>
        {blocked && <p role="alert">预览窗口被拦截，请允许本站弹窗后重试。</p>}
      </div>
    </Modal>}
  </>;
}
