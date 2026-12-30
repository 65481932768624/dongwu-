"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckSquare, RotateCw } from "lucide-react";
import { api } from "@/lib/api";
import { requestError, safeText } from "@/lib/workspace";
import type { AcademicEvaluateResponse, ActionProposal } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { asArray, asNumber, asString } from "./shared";

interface PendingCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
  is_core: boolean;
  prerequisites: string[];
  checked: boolean;
}

interface UnlockedCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
}

interface BlockedCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  missing_prereqs: string[];
  missing_prereq_names: string[];
}

export function CreditChecklistArtifactCard({
  proposal,
  completedCourseIds,
  onToggleCompletedCourse,
  onOpen,
}: {
  proposal: ActionProposal;
  completedCourseIds?: string[];
  onToggleCompletedCourse?: (courseId: string, majorId?: string) => void;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const preview = proposal.preview ?? {};
  const majorId = asString(preview.major_id, asString(proposal.parameters?.major_id));
  const majorName = asString(preview.major_name, "本专业");
  const currentSemester = asNumber(preview.current_semester) ?? 1;
  const totalRequired = asNumber(preview.total_credits_required) ?? 0;
  const planVerified = preview.plan_verified === true;
  const pendingSource = preview.has_detailed_dag === true && preview.has_prerequisites === true &&
    preview.confidence_status === "待核实" && !preview.stale_warning;
  const transferId = asString(proposal.parameters?.target_transfer_major_id);
  const pendingCourses = asArray<PendingCourseRow>(preview.pending_check_courses);
  const previewDoneIds = asArray<string>(preview.completed_course_ids);

  const source = JSON.stringify([majorId, completedCourseIds ?? previewDoneIds]);
  const [selection, setSelection] = useState(() => ({ source, ids: completedCourseIds ?? previewDoneIds }));
  const localChecked = selection.source === source ? selection.ids : completedCourseIds ?? previewDoneIds;
  const fingerprint = JSON.stringify([majorId, currentSemester, transferId, [...localChecked].sort()]);
  const sequence = useRef(0);
  const current = useRef(fingerprint);
  const [calculation, setEvaluated] = useState<AcademicEvaluateResponse | null>(null);
  const evaluated = current.current === fingerprint ? calculation : null;
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  useLayoutEffect(() => {
    if (selection.source !== source) setSelection({ source, ids: localChecked });
  }, [source, selection.source, localChecked]);

  useLayoutEffect(() => {
    current.current = fingerprint;
    setEvaluated(null);
    setLoading(false);
    setStatus({ kind: "idle", message: "" });
    return () => { sequence.current++; };
  }, [fingerprint]);

  const checkedSet = new Set(localChecked);
  const showCalculation = !!evaluated ||
    (previewDoneIds.length === checkedSet.size && previewDoneIds.every(id => checkedSet.has(id)));
  const needsInput = localChecked.length === 0;

  const completedCredits = evaluated ? evaluated.completed_credits : asNumber(preview.completed_credits) ?? 0;
  const remainingCredits = evaluated
    ? Math.max(0, Math.round((evaluated.total_credits_required - evaluated.completed_credits) * 100) / 100)
    : asNumber(preview.remaining_credits) ?? totalRequired;
  const completionPct = evaluated ? evaluated.completion_pct : asNumber(preview.completion_pct) ?? 0;

  const unlockedCourses: UnlockedCourseRow[] = evaluated
    ? evaluated.unlocked_next_courses.slice(0, 8).map((c) => ({
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
      }))
    : asArray<UnlockedCourseRow>(preview.unlocked_courses);

  const courseNameLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of pendingCourses) map.set(row.course_id, row.name);
    for (const node of evaluated?.course_nodes ?? []) map.set(node.course_id, node.name);
    return map;
  }, [pendingCourses, evaluated]);

  const blockedCourses: BlockedCourseRow[] = evaluated
    ? evaluated.course_nodes
        .filter((node) => node.status === "locked_by_prereq")
        .slice(0, 8)
        .map((node) => ({
          course_id: node.course_id,
          name: node.name,
          credits: node.credits,
          recommended_semester: node.recommended_semester,
          missing_prereqs: node.missing_prereqs,
          missing_prereq_names: node.missing_prereqs.map((pid) => courseNameLookup.get(pid) ?? pid),
        }))
    : asArray<BlockedCourseRow>(preview.blocked_courses);

  function toggleCourse(courseId: string) {
    sequence.current++;
    setLoading(false);
    setEvaluated(null);
    setSelection(prev => {
      const ids = prev.source === source ? prev.ids : localChecked;
      return { source, ids: ids.includes(courseId) ? ids.filter(id => id !== courseId) : [...ids, courseId] };
    });
    onToggleCompletedCourse?.(courseId, majorId);
    setStatus({ kind: "idle", message: "" });
  }

  async function recalculate() {
    if (!majorId || loading) return;
    const request = ++sequence.current;
    const isCurrent = () => sequence.current === request && current.current === fingerprint;
    setLoading(true);
    setStatus({ kind: "idle", message: "" });
    try {
      const res = await api.evaluateAcademic({
        major_id: majorId,
        current_semester: currentSemester,
        completed_course_ids: [...localChecked],
        ...(transferId && { target_transfer_major_id: transferId }),
      });
      if (!isCurrent()) return;
      setEvaluated(res);
      setStatus({
        kind: "saved",
        message:
          localChecked.length === 0
            ? "当前尚未勾选已修课程（已按 0 门已修重新核算学分与先修依赖）。"
            : `已按勾选的 ${localChecked.length} 门课程完成确定性核算：已修 ${res.completed_credits} 学分，尚缺 ${Math.max(
                0,
                Math.round((res.total_credits_required - res.completed_credits) * 100) / 100,
              )} 学分。`,
      });
    } catch (error) {
      if (!isCurrent()) return;
      setStatus({
        kind: "error",
        message: `学分缺口重算失败：${requestError(error)}`,
      });
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  return (
    <article className="artifact-card" data-kind="credit_checklist">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <CheckSquare size={16} className="text-lake shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-lake">{safeText(majorName)}</span>
          {planVerified ? <span className="studio-tag studio-tag-pine">培养方案已核验</span> :
            <span className="studio-tag studio-tag-ginkgo">{pendingSource ? "含先修图谱 · 来源待核实" : "待核对"}</span>}
        </div>
      </header>

      {!planVerified && <p className="text-xs text-ginkgo">
        {preview.stale_warning ? "采集时间较早" : pendingSource ? "先修关系仅供参考，来源待核实" : "培养方案信息待核对"}，请核对本入学年份教务处正式版本。
      </p>}
      {needsInput && (
        <div className="artifact-confirm-box" role="status">
          <AlertTriangle size={14} className="mr-1 inline text-ginkgo" aria-hidden="true" />
          <strong>仅凭年级与专业无法确认修读完成。</strong>请先在下方勾选你已修完的核心课程，再点击「确认勾选并重算缺口」。
        </div>
      )}

      {showCalculation ? <dl className="artifact-kpi-strip tabular-nums">
        <div>
          <dt>已修学分</dt>
          <dd className="text-pine">{completedCredits}</dd>
        </div>
        <div>
          <dt>毕业总学分</dt>
          <dd>{totalRequired}</dd>
        </div>
        <div>
          <dt>尚缺学分</dt>
          <dd className="text-dongwu">{remainingCredits}</dd>
        </div>
        <div>
          <dt>完成进度</dt>
          <dd className="text-lake">{completionPct}%</dd>
        </div>
      </dl> : <p role="status">已修课程已变更，请重新核算学分与先修依赖。</p> }

      {pendingCourses.length > 0 && (
        <div className="artifact-course-checklist">
          <p className="text-xs font-semibold text-ink-secondary">
            勾选已修课程（已选 {localChecked.length} 门{onToggleCompletedCourse ? " · 实时同步至培养方案进度" : " · 仅本卡片测算"}）
          </p>
          <div className="artifact-course-grid">
            {pendingCourses.slice(0, 12).map((course) => {
              const checked = checkedSet.has(course.course_id);
              return (
                <label key={course.course_id} className="artifact-course-check" data-checked={checked}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCourse(course.course_id)}
                  />
                  <span className="min-w-0 flex-1">
                    <strong>{safeText(course.name)}</strong>
                    <small className="block text-ink-muted">
                      第{course.recommended_semester}学期 · {course.credits}学分{course.is_core ? " · 核心" : ""}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {showCalculation && <div className="artifact-prereq-columns">
        <div>
          <h5 className="text-xs font-semibold text-pine">当前可修 / 已解锁课程（{unlockedCourses.length}）</h5>
          {unlockedCourses.length === 0 ? (
            <p className="text-xs text-ink-muted">暂无新增解锁课程</p>
          ) : (
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {unlockedCourses.slice(0, 6).map((c) => (
                <li key={c.course_id} className="studio-tag studio-tag-pine">
                  {safeText(c.name)}（{c.credits}分）
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h5 className="text-xs font-semibold text-dongwu">受先修阻塞课程（{blockedCourses.length}）</h5>
          {blockedCourses.length === 0 ? (
            <p className="text-xs text-ink-muted">当前无先修阻塞课程</p>
          ) : (
            <ul className="mt-1 space-y-1 text-xs text-ink-secondary">
              {blockedCourses.slice(0, 5).map((c) => (
                <li key={c.course_id}>
                  <strong>{safeText(c.name)}</strong> · 缺先修：{c.missing_prereq_names.map((n) => safeText(n)).join("、")}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>}

      <div className="artifact-actions">
        <button type="button" className="studio-primary" disabled={loading || !majorId} onClick={() => void recalculate()}>
          <RotateCw size={13} aria-hidden="true" /> {loading ? "正在重算…" : "确认勾选并重算缺口"}
        </button>
        {onOpen && majorId && (
          <button
            type="button"
            className="studio-button"
            onClick={() => onOpen({ view: "courses", id: majorId })}
          >
            打开完整培养方案图谱 <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {current.current === fingerprint && status.kind !== "idle" && (
        <div className="artifact-status" data-tone={status.kind} role="status">
          <span>{status.message}</span>
          {status.kind === "error" && (
            <button type="button" className="studio-button text-xs" onClick={() => void recalculate()}>
              <RotateCw size={12} aria-hidden="true" /> 重试重算
            </button>
          )}
        </div>
      )}
    </article>
  );
}
