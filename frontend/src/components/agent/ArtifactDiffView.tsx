import { diffArtifactVersions } from "@/lib/core/artifactDiff";
import type { AgentArtifact } from "@/types/agentStream";

const names: Record<string, string> = {
  title: "标题", weekly_hours: "每周小时数", total_minutes: "总分钟", focus_summary: "本周重点", tasks: "任务",
  category: "类别", minutes: "分钟", day_hint: "日期", deliverable: "交付物", done: "已完成", evidence_id: "依据",
  subject: "邮件主题", prep_checklist: "准备清单", recipient_email: "收件邮箱", body: "正文行",
  completed_credits: "已修学分", remaining_credits: "待修学分", completed_course_ids: "已修课程",
  transfer_diff: "转专业差额", priority_actions: "优先行动", blocked_courses: "先修阻塞", pending_core_courses: "待修核心课",
  course_id: "课程编号", credits: "学分", recommended_semester: "建议学期", missing_prereq_names: "待修先修课",
  missing_prereqs: "先修课编号", gpa_projection: "绩点推算", target_gpa: "目标 GPA", required_future_gpa: "所需均绩",
  required_future_score: "所需均分", max_possible_gpa: "最高可达绩点", achievable: "可达", tracks: "资格",
  status: "状态", note: "说明", met: "已满足", unmet: "未满足", unknown: "待核实", decision_question: "决策问题",
  recommendation_summary: "推荐结论", criteria: "维度", options: "方案", label: "名称", weight: "权重",
  name: "名称", scores: "分项", weighted_score: "总分", rank: "排序", tagline: "特点", fit_for: "适合",
  pros: "优势", cons: "代价", risks: "风险", evidence_ids: "依据",
  postgrad: "推免保研", scholarship: "国奖与校奖", transfer: "校内转专业", xuandiao: "江苏选调与党团",
};
const label = (key: string) => Object.hasOwn(names, key) ? names[key] : key;
function describe(value: unknown): string {
  if (value == null || value === "") return "空";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (Array.isArray(value)) return value.map(describe).join("、") || "无";
  if (typeof value === "object") return Object.entries(value).map(([k, v]) => label(k) + " " + describe(v)).join(" · ");
  return String(value);
}

export function ArtifactDiffView({ stack, version }: { stack: AgentArtifact[]; version: number }) {
  const changes = diffArtifactVersions(stack, version);
  return <section className="aw-diff">
    <h2>v{version - 1} → v{version} · {changes.length} 处变更</h2>
    {!changes.length && <p>两个版本的主要内容相同。</p>}
    {changes.map(({ path, type, before, after, delta_minutes }, i) => {
      let old = before, next = after;
      if (type === "changed" && before && after && typeof before === "object" && typeof after === "object" &&
        !Array.isArray(before) && !Array.isArray(after)) {
        const changed = (a: object, b: object) => Object.fromEntries(Object.entries(a)
          .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((b as Record<string, unknown>)[k])));
        old = changed(before, after);
        next = changed(after, before);
      }
      return <article key={i}>
        <header><b>{path.split(".").map(label).join(" · ")}</b>
          {!!delta_minutes && <strong data-side={delta_minutes > 0 ? "add" : "remove"}>
            {delta_minutes > 0 ? "+" : ""}{delta_minutes} 分钟
          </strong>}
        </header>
        {type !== "added" && <p data-side="remove"><span>−</span>{describe(old)}</p>}
        {type !== "removed" && <p data-side="add"><span>+</span>{describe(next)}</p>}
      </article>;
    })}
  </section>;
}
