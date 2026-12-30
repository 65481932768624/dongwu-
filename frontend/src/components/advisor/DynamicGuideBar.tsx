"use client";

import { AlertTriangle, ArrowRight, BookOpen, Compass, GraduationCap, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { grades, safeText, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import type { ControlledCandidate, DynamicGuideChip, MajorGuideResponse } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { Failure, Loading, MajorPicker } from "../WorkspaceUI";

const kindLabels: Record<DynamicGuideChip["kind"], string> = {
  course: "核心课程",
  direction: "专业方向",
  lab: "校内课题组",
  competition: "学科竞赛",
  policy: "学业政策",
};

export function DynamicGuideBar({
  profile,
  active,
  busy,
  guideMode,
  onGuideModeChange,
  onProfile,
  onAsk,
  onOpen,
  initialGuide,
}: {
  profile: Profile;
  active: boolean;
  busy: boolean;
  guideMode: boolean;
  onGuideModeChange: (next: boolean) => void;
  onProfile?: (next: Profile) => void;
  onAsk: (prompt: string, candidateId?: string) => void;
  onOpen?: (target: ResourceTarget) => void;
  initialGuide?: MajorGuideResponse;
}) {
  const catalog = useRemote("majors-catalog", () => api.getMajorsCatalog(), active);
  const guideQuery = useRemote(
    profile.major ? `major-guide-${profile.major}-${profile.grade}` : "major-guide-idle",
    () => api.getMajorGuide(profile.major, profile.grade),
    active && Boolean(profile.major) && !initialGuide,
  );
  const guide = initialGuide ?? guideQuery.data;
  const selectedMajor = catalog.data?.majors.find((row) => row.major_id === profile.major);
  const maxYears = undergraduateYears(selectedMajor?.duration_years ?? guide?.duration_years);
  const visibleGrades = grades.slice(0, maxYears);

  function handleMajorChange(nextMajorId: string) {
    if (busy || !onProfile) return;
    const picked = catalog.data?.majors.find((row) => row.major_id === nextMajorId);
    const nextMax = undergraduateYears(picked?.duration_years);
    onProfile({
      ...profile,
      major: nextMajorId,
      grade: Math.min(Math.max(1, profile.grade || 1), nextMax),
    });
  }

  function handleGradeChange(nextGrade: number) {
    if (busy || !onProfile) return;
    onProfile({ ...profile, grade: nextGrade });
  }

  const officialCandidates: ControlledCandidate[] = (guide?.controlled_candidates ?? []).filter(
    (item) => item.scope === "official_major_track",
  );
  const researchCandidates: ControlledCandidate[] = (guide?.controlled_candidates ?? []).filter(
    (item) => item.scope === "research_interest",
  );

  return (
    <section className="advisor-dynamic-guide" aria-label="快速学籍定位与本专业动态引导">
      <div className="advisor-locator-row">
        <div className="advisor-locator-grade">
          <div className="advisor-locator-label">
            <GraduationCap size={15} className="text-dongwu" aria-hidden="true" />
            <span>1 秒学籍定位</span>
          </div>
          <div className="advisor-grade-pills" role="group" aria-label="选择当前年级">
            {visibleGrades.map((label, index) => {
              const value = index + 1;
              const pressed = profile.grade === value;
              return (
                <button
                  key={label}
                  type="button"
                  className={pressed ? "studio-primary" : "studio-button"}
                  aria-pressed={pressed}
                  disabled={busy}
                  onClick={() => handleGradeChange(value)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="advisor-guide-toggle"
            data-active={guideMode}
            aria-pressed={guideMode}
            disabled={busy}
            onClick={() => onGuideModeChange(!guideMode)}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>AI 动态深度诊断</span>
            <small>{guideMode ? "已开启 · 最多2轮可跳过" : "已关闭"}</small>
          </button>
        </div>

        <div className="advisor-locator-major">
          <MajorPicker disabled={busy} value={profile.major} onChange={handleMajorChange} label="当前本科专业" />
        </div>
      </div>

      {!profile.major && (
        <p className="text-xs text-ink-muted">
          请选择本科专业后，1 秒本地生成本专业核心课概况、起手问题与受控候选方向。
        </p>
      )}

      {profile.major && !initialGuide && guideQuery.loading && !guide && (
        <Loading label="正在本地加载本专业培养方案与起手引导…" />
      )}
      {profile.major && !initialGuide && guideQuery.error && !guide && (
        <Failure message={guideQuery.error} retry={guideQuery.retry} />
      )}

      {guide && (
        <div className="advisor-guide-body">
          <div className="advisor-curriculum-strip">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink">
                <BookOpen size={14} className="mr-1 inline text-lake" aria-hidden="true" />
                {safeText(guide.major_name)}
              </span>
              {guide.college && <span className="text-xs text-ink-muted">{safeText(guide.college)}</span>}
              <span className="studio-tag studio-tag-lake tabular-nums">
                总学分参考 {guide.curriculum_summary.total_credits_required}
              </span>
              <span className="studio-tag studio-tag-neutral tabular-nums">
                第 {guide.curriculum_summary.current_semester} 学期核心课 {guide.curriculum_summary.stage_core_courses.length} 门
              </span>
              {guide.plan_verified ? (
                <span className="studio-tag studio-tag-pine">培养方案已核验</span>
              ) : (
                <span className="studio-tag studio-tag-ginkgo">
                  {guide.curriculum_summary.has_detailed_dag && guide.curriculum_summary.has_prerequisites &&
                    guide.curriculum_summary.confidence_status === "待核实" && !guide.curriculum_summary.stale_warning
                    ? "含先修图谱 · 来源待核实" : "待核对"}
                </span>
              )}
              {guide.collected_at && (
                <span className="text-xs text-ink-muted tabular-nums">采集日 {guide.collected_at}</span>
              )}
            </div>
            {guide.curriculum_summary.stage_core_courses.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary">
                <span className="text-ink-muted">本阶段核心课：</span>
                {guide.curriculum_summary.stage_core_courses.slice(0, 4).map((course) => (
                  <span key={course.course_id} className="studio-tag studio-tag-neutral">
                    {safeText(course.name)}（{course.credits}学分）
                  </span>
                ))}
              </div>
            )}
          </div>

          {!guide.plan_verified && (
            <div className="advisor-unverified-notice" role="status">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-ginkgo" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs leading-5 text-ink">
                  <strong className="mr-1.5 text-ginkgo">待核对</strong>
                  {safeText(
                    guide.missing_plan_notice ||
                      "当前专业为目录参考培养方案（待核对），请结合本入学年份教务处培养方案目录核验。",
                  )}
                </p>
              </div>
              {onOpen && (
                <button
                  type="button"
                  className="studio-button shrink-0 text-xs"
                  onClick={() => onOpen({ view: "courses", id: guide.major_id })}
                >
                  查看培养方案目录 <ArrowRight size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {guide.starter_chips.length > 0 && (
            <div className="advisor-starter-section">
              <div className="advisor-subsection-head">
                <h3>
                  <Compass size={14} className="inline text-dongwu" aria-hidden="true" /> 本专业起手问题（
                  {guide.starter_chips.length}）
                </h3>
                <span className="text-xs text-ink-muted">基于本校培养方案与目录本地生成，点击即问</span>
              </div>
              <div className="advisor-starter-chips">
                {guide.starter_chips.map((chip) => (
                  <button
                    key={chip.chip_id}
                    type="button"
                    className="advisor-starter-chip"
                    disabled={busy}
                    onClick={() => onAsk(chip.prompt_text, chip.candidate_id)}
                  >
                    <span className="advisor-chip-top">
                      <span className="studio-tag studio-tag-lake">{kindLabels[chip.kind]}</span>
                      <strong>{safeText(chip.label)}</strong>
                    </span>
                    {chip.reason && <span className="advisor-chip-reason">{safeText(chip.reason)}</span>}
                    {chip.collected_at && (
                      <span className="advisor-chip-meta">来源采集日 {chip.collected_at}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(officialCandidates.length > 0 || researchCandidates.length > 0) && (
            <details className="advisor-candidates-drawer">
              <summary>
                <span>
                  展开受控候选方向：学校正式专业方向 / 课程（{officialCandidates.length}）· 研究兴趣 / 课题组（
                  {researchCandidates.length}）
                </span>
                <span className="text-xs text-ink-muted">ID-Only 本地目录受控池 · 零编造</span>
              </summary>
              <div className="advisor-candidates-grid">
                <div className="advisor-candidate-col">
                  <h4>学校正式专业方向与培养方案课程</h4>
                  {officialCandidates.length === 0 ? (
                    <p className="text-xs text-ink-muted">当前专业暂无额外正式方向条目，可点击上方查看培养方案目录。</p>
                  ) : (
                    <div className="advisor-candidate-list">
                      {officialCandidates.map((cand) => (
                        <button
                          key={cand.candidate_id}
                          type="button"
                          className="advisor-candidate-btn"
                          data-scope="official"
                          disabled={busy}
                          onClick={() => onAsk(cand.prompt_text, cand.candidate_id)}
                        >
                          <span className="advisor-candidate-title">{safeText(cand.label)}</span>
                          <span className="advisor-candidate-sub">
                            {safeText(cand.subtitle)}
                            {cand.credits != null ? ` · ${cand.credits}学分` : ""}
                            {cand.semester != null ? ` · 第${cand.semester}学期` : ""}
                          </span>
                          <span className="advisor-candidate-meta">
                            {safeText(cand.scope_label)} · 采集日 {cand.collected_at}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="advisor-candidate-col">
                  <h4>研究兴趣与校内课题组 / 竞赛受控候选</h4>
                  {researchCandidates.length === 0 ? (
                    <p className="text-xs text-ink-muted">暂无研究兴趣受控候选，可在下方自由输入探索方向。</p>
                  ) : (
                    <div className="advisor-candidate-list">
                      {researchCandidates.map((cand) => (
                        <button
                          key={cand.candidate_id}
                          type="button"
                          className="advisor-candidate-btn"
                          data-scope="research"
                          disabled={busy}
                          onClick={() => onAsk(cand.prompt_text, cand.candidate_id)}
                        >
                          <span className="advisor-candidate-title">{safeText(cand.label)}</span>
                          <span className="advisor-candidate-sub">
                            {safeText(cand.subtitle)}
                            {cand.campus ? ` · ${safeText(cand.campus)}` : ""}
                          </span>
                          <span className="advisor-candidate-meta">
                            {safeText(cand.scope_label)} · 采集日 {cand.collected_at}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

export function DynamicChipsPanel({
  chips,
  clarifyRounds = 0,
  disabled = false,
  onAsk,
  onSkip,
  onFocusComposer,
}: {
  chips: DynamicGuideChip[];
  clarifyRounds?: number;
  disabled?: boolean;
  onAsk: (prompt: string, candidateId?: string) => void;
  onSkip: () => void;
  onFocusComposer?: () => void;
}) {
  if (!chips.length) return null;
  const roundsDisplay = Math.min(2, Math.max(0, clarifyRounds));

  return (
    <section className="advisor-dynamic-chips" aria-label="本轮动态引导追问建议">
      <div className="advisor-subsection-head">
        <h4>
          <Sparkles size={14} className="inline text-pine" aria-hidden="true" /> 动态深度引导选项（ID-Only 本地回填）
        </h4>
        <span className="studio-tag studio-tag-pine tabular-nums">追问进度 {roundsDisplay}/2 轮 · 可随时跳过</span>
      </div>
      <div className="advisor-dynamic-chip-grid">
        {chips.map((chip) => (
          <button
            key={chip.chip_id}
            type="button"
            className="advisor-dynamic-chip-btn"
            disabled={disabled}
            onClick={() => onAsk(chip.prompt_text, chip.candidate_id)}
          >
            <span className="advisor-chip-top">
              <span className="studio-tag studio-tag-neutral">{kindLabels[chip.kind]}</span>
              <strong>{safeText(chip.label)}</strong>
            </span>
            {chip.reason && <span className="advisor-chip-reason">{safeText(chip.reason)}</span>}
            {chip.collected_at && <span className="advisor-chip-meta">目录采集日 {chip.collected_at}</span>}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
        <button type="button" className="text-link" disabled={disabled} onClick={onSkip}>
          跳过追问，按现有信息给出建议
        </button>
        {onFocusComposer && (
          <button type="button" className="text-link" disabled={disabled} onClick={onFocusComposer}>
            跳过并自由输入问题
          </button>
        )}
      </div>
    </section>
  );
}
