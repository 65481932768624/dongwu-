import type { LabItem } from "@/types/api";
import { Tags } from "./WorkspaceUI";

export function LabMatchInsight({ lab }: { lab: LabItem }) {
  if (lab.match_score == null) return null;
  return <div className="studio-callout lake">
    <div className="flex flex-wrap items-start gap-2">
      <span className="studio-tag studio-tag-lake tabular-nums">{lab.match_score}% 匹配</span>
      {lab.match_reason && <p className="flex-1 text-sm">{lab.match_reason}</p>}
    </div>
    {!!lab.matched_skills?.length && <div className="mt-2"><h3 className="mb-1">{lab.match_mode === "undecided_major_infer" ? "培养方案匹配能力" : "已匹配能力"}</h3><Tags items={lab.matched_skills} color="pine" /></div>}
    {!!lab.missing_skills?.length && <div className="mt-2"><h3 className="mb-1">进组前建议补齐</h3><Tags items={lab.missing_skills} color="ginkgo" /></div>}
  </div>;
}
