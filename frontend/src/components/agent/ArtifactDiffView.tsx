"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { diffArtifactVersions, type ArtifactChange } from "@/lib/core/artifactDiff";
import type { AgentArtifact } from "@/types/agentStream";

const names: Record<string, string> = {
  title: "标题", weekly_hours: "每周小时数", total_minutes: "总分钟", focus_summary: "本周重点", tasks: "任务",
  category: "类别", minutes: "分钟", day_hint: "日期", deliverable: "交付物", done: "已完成", evidence_id: "依据",
  subject: "邮件主题", prep_checklist: "准备清单", prep_done: "已核对项", recipient_email: "收件邮箱",
  requires_confirmation: "需人工确认", auto_send: "自动发送", body: "正文行",
  total_credits_required: "毕业总学分", module_gaps: "模块缺口",
  completed_credits: "已修学分", remaining_credits: "待修学分", completed_course_ids: "已修课程",
  transfer_diff: "转专业差额", priority_actions: "优先行动", blocked_courses: "先修阻塞", pending_core_courses: "待修核心课",
  course_id: "课程编号", credits: "学分", recommended_semester: "建议学期", missing_prereq_names: "待修先修课",
  missing_prereqs: "先修课编号", inputs: "输入参数", gpa_projection: "绩点推算", target_gpa: "目标 GPA",
  required_future_gpa: "所需均绩", required_future_score: "所需均分", max_possible_gpa: "最高可达绩点",
  achievable: "可达", tracks: "资格", status: "状态", note: "说明", met: "已满足", unmet: "未满足", unknown: "待核实",
  decision_question: "决策问题", recommendation_summary: "推荐结论", criteria: "维度", options: "方案",
  label: "名称", weight: "权重", name: "名称", scores: "分项", weighted_score: "总分", rank: "排序",
  tagline: "特点", fit_for: "适合", pros: "优势", cons: "代价", risks: "风险", evidence_ids: "依据",
  postgrad: "推免保研", scholarship: "国奖与校奖", transfer: "校内转专业", xuandiao: "江苏选调与党团",
};

const label = (key: string) => (Object.hasOwn(names, key) ? names[key] : key);

function describe(value: unknown): string {
  if (value == null || value === "") return "空";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (Array.isArray(value)) return value.map(describe).join("、") || "无";
  if (typeof value === "object") {
    return Object.entries(value).map(([k, v]) => label(k) + " " + describe(v)).join(" · ");
  }
  return String(value);
}

function defaultBaseVersion(versions: AgentArtifact[], afterVer: number, explicitBase?: number): number {
  if (explicitBase !== undefined) return explicitBase;
  const idx = versions.findIndex(v => v.version === afterVer);
  if (idx > 0) return versions[idx - 1].version;
  return versions[0]?.version ?? afterVer;
}

export interface ArtifactDiffViewProps {
  stack: AgentArtifact[];
  version: number;
  baseVersion?: number;
}

export function ArtifactDiffView({ stack, version, baseVersion }: ArtifactDiffViewProps) {
  const currentItem = stack.filter(a => a.version === version).at(-1) ?? stack.at(-1);
  const sameStack = currentItem
    ? stack.filter(a => a.artifact_id === currentItem.artifact_id && a.kind === currentItem.kind)
    : stack;

  const versionKey = sameStack.map(a => a.version).join(",");
  const [afterVer, setAfterVer] = useState(version);
  const [beforeVer, setBeforeVer] = useState(() => defaultBaseVersion(sameStack, version, baseVersion));

  useEffect(() => {
    setAfterVer(version);
    setBeforeVer(defaultBaseVersion(sameStack, version, baseVersion));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, baseVersion, currentItem?.artifact_id, versionKey]);

  const validVersions = new Set(sameStack.map(a => a.version));
  const effectiveAfter = validVersions.has(afterVer) ? afterVer : (currentItem?.version ?? afterVer);
  const effectiveBefore = validVersions.has(beforeVer)
    ? beforeVer
    : defaultBaseVersion(
        sameStack,
        effectiveAfter,
        baseVersion !== undefined && validVersions.has(baseVersion) ? baseVersion : undefined,
      );

  let changes: ArtifactChange[] = [];
  let diffError = "";
  try {
    changes = diffArtifactVersions(sameStack, effectiveAfter, effectiveBefore);
  } catch (err) {
    diffError = err instanceof Error ? err.message : "无法比较所选版本";
  }

  return (
    <section className="aw-diff">
      <div className="aw-diff-controls" role="group" aria-label="任意版本对比选择">
        <label>
          <span>基线版本</span>
          <select
            aria-label="基线版本"
            value={effectiveBefore}
            onChange={e => setBeforeVer(Number(e.target.value))}
          >
            {sameStack.map(a => (
              <option key={a.version} value={a.version}>
                v{a.version} · {a.revision_note || (a.version === 1 ? "初稿" : "修订稿")}
              </option>
            ))}
          </select>
        </label>
        <span className="aw-diff-arrow" aria-hidden="true">→</span>
        <label>
          <span>比较版本</span>
          <select
            aria-label="比较版本"
            value={effectiveAfter}
            onChange={e => setAfterVer(Number(e.target.value))}
          >
            {sameStack.map(a => (
              <option key={a.version} value={a.version}>
                v{a.version} · {a.revision_note || (a.version === 1 ? "初稿" : "修订稿")}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="aw-diff-swap"
          aria-label="交换对比方向"
          title="交换基线版本与比较版本"
          onClick={() => {
            setBeforeVer(effectiveAfter);
            setAfterVer(effectiveBefore);
          }}
        >
          <ArrowLeftRight size={13} />⇄
        </button>
      </div>

      <h2>v{effectiveBefore} → v{effectiveAfter} · {changes.length} 处变更</h2>
      {diffError && <p role="alert">{diffError}</p>}
      {!diffError && !changes.length && (
        <p>{effectiveBefore === effectiveAfter ? "选择了相同版本，无差异。" : "两个版本的主要内容相同。"}</p>
      )}
      {!diffError && changes.map(({ path, type, before, after, delta_minutes }, i) => {
        let old = before;
        let next = after;
        if (
          type === "changed" &&
          before &&
          after &&
          typeof before === "object" &&
          typeof after === "object" &&
          !Array.isArray(before) &&
          !Array.isArray(after)
        ) {
          const changed = (a: object, b: object) =>
            Object.fromEntries(
              Object.entries(a).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((b as Record<string, unknown>)[k])),
            );
          old = changed(before, after);
          next = changed(after, before);
        }
        return (
          <article key={i}>
            <header>
              <b>{path.split(".").map(label).join(" · ")}</b>
              {!!delta_minutes && (
                <strong data-side={delta_minutes > 0 ? "add" : "remove"}>
                  {delta_minutes > 0 ? "+" : ""}{delta_minutes} 分钟
                </strong>
              )}
            </header>
            {type !== "added" && <p data-side="remove"><span>−</span>{describe(old)}</p>}
            {type !== "removed" && <p data-side="add"><span>+</span>{describe(next)}</p>}
          </article>
        );
      })}
    </section>
  );
}
