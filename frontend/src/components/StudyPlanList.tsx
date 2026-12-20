"use client";

import { useContext } from "react";
import { BookmarkContext, Empty } from "./WorkspaceUI";
import { bookmarkKey, bookmarkLabels, buildStudyPlanMarkdown, type BookmarkItem, type Profile } from "@/lib/workspace";

export interface StudyPlanProps {
  profile: Profile;
  majorName: string;
  completedCount: number;
  totalCredits: number;
  onJump: (item: BookmarkItem) => void;
}

export function StudyPlanList({ profile, majorName, completedCount, totalCredits, onJump, drawer }: StudyPlanProps & { drawer?: boolean }) {
  const { bookmarks, onToggleBookmark } = useContext(BookmarkContext);
  const exportPlan = () => {
    const url = URL.createObjectURL(new Blob([buildStudyPlanMarkdown(profile, majorName, bookmarks, completedCount, totalCredits)],
      { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "东吴学途规划书.md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="space-y-4 p-4">
    <div className="no-print flex flex-wrap gap-2">
      <button type="button" className="studio-primary" onClick={exportPlan}>{drawer ? "下载规划书 (.md)" : "下载 Markdown 规划书"}</button>
      <button type="button" className="studio-button" onClick={() => window.print()}>{drawer ? "打印 / 导出 PDF" : "打印 / 保存 PDF"}</button>
    </div>
    {!bookmarks.length && <Empty>收藏岗位、方向、课题组、竞赛或政策后，可在这里集中查看。</Empty>}
    {Object.entries(bookmarkLabels).map(([type, label]) => {
      const rows = bookmarks.filter((item) => item.type === type);
      return rows.length ? <section key={type} className="space-y-1">
        <h3 className="text-xs font-semibold text-ink-muted">{label} · {rows.length}</h3>
        <ul className="divide-y divide-stone border-y border-stone">{rows.map((item) =>
          <li key={bookmarkKey(item)} className="flex items-center justify-between gap-3 py-2">
            <button type="button" className="text-link text-left" onClick={() => onJump(item)}>{item.title}
              {item.subtitle && <span className="block text-xs font-normal text-ink-muted">{item.subtitle}</span>}</button>
            <button type="button" className="studio-button shrink-0" aria-label={`移除 ${item.title}`} onClick={() => onToggleBookmark(item)}>移除</button>
          </li>)}</ul>
      </section> : null;
    })}
  </div>;
}

export function PrintStudyPlan({ profile, majorName, completedCount, totalCredits }: Omit<StudyPlanProps, "onJump">) {
  const { bookmarks } = useContext(BookmarkContext);
  const report = buildStudyPlanMarkdown(profile, majorName, bookmarks, completedCount, totalCredits);
  return <article className="study-plan-print">
    {report.split("\n").map((line, index) => {
      if (line.startsWith("# ")) return <h1 key={index}>{line.slice(2)}</h1>;
      if (line.startsWith("## ")) return <h2 key={index}>{line.slice(3)}</h2>;
      if (line.startsWith("### ")) return <h3 key={index}>{line.slice(4)}</h3>;
      return line ? <p key={index}>{line.replace(/\*\*/g, "").replace(/^\- /, "• ")}</p> : null;
    })}
  </article>;
}
