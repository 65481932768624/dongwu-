/**
 * Deterministic SUDA 4.0 parabolic GPA reverse-solver and four-track eligibility engine.
 * Pure L1_CORE module isomorphic with backend/app/engines/agent_tools/gpa_eligibility.py.
 */
export type EligibilityTrackId = "postgrad" | "scholarship" | "transfer" | "xuandiao";

export interface GpaScenario {
  avg_score: number;
  future_gpa: number;
  projected_gpa: number;
  reaches_target: boolean;
}

export interface GpaProjection {
  has_projection: boolean;
  missing_fields?: string[];
  current_gpa?: number;
  completed_gpa_credits?: number;
  remaining_gpa_credits?: number;
  target_gpa?: number;
  required_future_gpa?: number;
  required_future_score?: number | null;
  max_possible_gpa?: number;
  achievable?: boolean;
  difficulty?: string;
  scenarios?: GpaScenario[];
}

export interface EligibilityTrackDiagnosis {
  track_id: EligibilityTrackId;
  title: string;
  status: "高度匹配" | "冲刺边缘" | "待核实前提" | "暂不满足";
  met: string[];
  unmet: string[];
  unknown: string[];
  note: string;
}

export interface GpaEligibilityEvaluation {
  inputs: Record<string, number | boolean | null>;
  gpa_projection: GpaProjection;
  tracks: EligibilityTrackDiagnosis[];
  formula_note: string;
  disclaimer: string;
}

const ALL_TRACKS: EligibilityTrackId[] = ["postgrad", "scholarship", "transfer", "xuandiao"];
export const FORMULA_NOTE = "苏大 4.0 分段抛物线公式：成绩 < 60 计 0；60–100 计 4 - 3 × (100 - 成绩)² / 1600。";
export const DISCLAIMER = "诊断结果基于公开规则确定性测算，不构成保研、获奖或转专业保证，具体以学校与学院当年正式通知为准。";

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

export function sudaGpaFromScore(score: number): number {
  if (!Number.isFinite(score) || score < 60) return 0;
  const clamped = Math.min(100, score);
  return round(4 - (3 * (100 - clamped) ** 2) / 1600, 4);
}

export function sudaScoreFromGpa(gpa: number): number | null {
  if (!Number.isFinite(gpa) || gpa > 4) return null;
  if (gpa <= 1) return 60;
  return round(100 - Math.sqrt(((4 - gpa) * 1600) / 3), 2);
}

function num(value: unknown, low: number, high: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value >= low && value <= high ? value : null;
}

export function computeGpaProjection(
  currentGpa: number | null,
  completedCredits: number | null,
  remainingCredits: number | null,
  targetGpa: number | null,
): GpaProjection {
  const missing: string[] = [];
  if (currentGpa === null) missing.push("当前累计 GPA");
  if (completedCredits === null) missing.push("已修计绩学分");
  if (remainingCredits === null || remainingCredits <= 0) missing.push("剩余计绩学分");
  if (targetGpa === null) missing.push("目标累计 GPA");
  if (missing.length) return { has_projection: false, missing_fields: missing };

  const cur = currentGpa!;
  const comp = completedCredits!;
  const rem = remainingCredits!;
  const target = targetGpa!;
  const total = comp + rem;
  const requiredGpa = (target * total - cur * comp) / rem;
  const maxPossible = (cur * comp + 4 * rem) / total;
  const achievable = requiredGpa <= 4 + 1e-9;

  let difficulty: string;
  let requiredScore: number | null;
  if (cur >= target || requiredGpa <= 0) {
    difficulty = "已达标";
    requiredScore = 60;
  } else if (!achievable) {
    difficulty = "需重修提分或下调目标";
    requiredScore = null;
  } else if (requiredGpa <= 3.3) {
    difficulty = "稳妥可达";
    requiredScore = sudaScoreFromGpa(Math.max(1, requiredGpa));
  } else if (requiredGpa <= 3.7) {
    difficulty = "发力冲刺";
    requiredScore = sudaScoreFromGpa(requiredGpa);
  } else {
    difficulty = "高难度冲刺";
    requiredScore = sudaScoreFromGpa(Math.min(4, requiredGpa));
  }

  const scenarios: GpaScenario[] = [85, 90, 95].map(avgScore => {
    const futureGpa = sudaGpaFromScore(avgScore);
    const projected = (cur * comp + futureGpa * rem) / total;
    return {
      avg_score: avgScore,
      future_gpa: round(futureGpa, 2),
      projected_gpa: round(projected, 2),
      reaches_target: projected + 1e-9 >= target,
    };
  });

  return {
    has_projection: true,
    current_gpa: round(cur, 2),
    completed_gpa_credits: round(comp, 2),
    remaining_gpa_credits: round(rem, 2),
    target_gpa: round(target, 2),
    required_future_gpa: round(Math.max(0, requiredGpa), 2),
    required_future_score: requiredScore,
    max_possible_gpa: round(maxPossible, 2),
    achievable,
    difficulty,
    scenarios,
  };
}

function trackResult(
  track_id: EligibilityTrackId,
  title: string,
  met: string[],
  unmet: string[],
  unknown: string[],
  note: string,
  edge = false,
): EligibilityTrackDiagnosis {
  const status: EligibilityTrackDiagnosis["status"] = unmet.length
    ? "暂不满足"
    : edge
      ? "冲刺边缘"
      : unknown.length
        ? "待核实前提"
        : "高度匹配";
  return { track_id, title, status, met, unmet, unknown, note };
}

export function evaluateGpaAndEligibility(
  args: Record<string, unknown>,
  grade: number,
  durationYears = 4,
): GpaEligibilityEvaluation {
  const currentGpa = num(args.current_gpa, 0, 4);
  const completedCredits = num(args.completed_gpa_credits, 0, 300);
  const remainingCredits = num(args.remaining_gpa_credits, 0, 300);
  const targetGpa = num(args.target_gpa, 1, 4);
  const rankPct = num(args.rank_pct, 1, 100);
  const compRankPct = num(args.comprehensive_rank_pct, 1, 100);
  const cet4 = num(args.cet4_score, 0, 710);
  const cet6 = num(args.cet6_score, 0, 710);
  const hasFailed = typeof args.has_failed_course === "boolean" ? args.has_failed_course : null;
  const volunteerHours = num(args.volunteer_hours, 0, 2000);

  const rawTracks = Array.isArray(args.focus_tracks)
    ? args.focus_tracks.filter((t): t is EligibilityTrackId => ALL_TRACKS.includes(t as EligibilityTrackId))
    : [];
  const focusTracks = rawTracks.length ? Array.from(new Set(rawTracks)) : ALL_TRACKS;

  const gpa_projection = computeGpaProjection(currentGpa, completedCredits, remainingCredits, targetGpa);
  const tracks: EligibilityTrackDiagnosis[] = [];

  if (focusTracks.includes("postgrad")) {
    const met: string[] = [], unmet: string[] = [], unknown: string[] = [];
    let edge = false;
    if (hasFailed === false) met.push("无不及格课程记录");
    else if (hasFailed === true) unmet.push("存在不及格课程（需核对学院重修后是否允许推免）");
    else unknown.push("是否全部课程合格且无学术不端/违纪");

    if (rankPct !== null) {
      if (rankPct <= 15) met.push(`学业排名约前 ${rankPct}%（处于推免核心竞争力区间）`);
      else if (rankPct <= 35) {
        edge = true;
        met.push(`学业排名约前 ${rankPct}%（处于保研边缘，建议冲刺并同步备考研）`);
      } else {
        unmet.push(`学业排名约前 ${rankPct}%（距常规推免线差距较大，建议同步准备考研或就业）`);
      }
    } else unknown.push("专业学业成绩排名百分比");

    if (cet6 !== null && cet6 >= 425) met.push(`英语六级 ${Math.round(cet6)} 分（满足多数学院外语基准）`);
    else if (cet4 !== null && cet4 >= 425) unknown.push(`已过四级 ${Math.round(cet4)} 分，请核对本学院是否要求六级达标`);
    else unknown.push("外语水平（四六级或其他认可成绩）是否满足学院当年推免细则");

    if (grade < durationYears) met.push(`当前大${grade}，可在毕业前持续提升绩点与科研竞赛成果`);
    else unknown.push("确认已修满毕业要求总学分的 75% 及核心必修课");

    tracks.push(trackResult(
      "postgrad", "普通推免保研诊断", met, unmet, unknown,
      "苏大教〔2025〕50号实行500分制，首修 GPA×100 占 400 分/80%，发展素质占 100 分/20%，严禁破格。评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。推免名额与外语要求以学院当年细则为准。", edge,
    ));
  }

  if (focusTracks.includes("scholarship")) {
    const met: string[] = [], unmet: string[] = [], unknown: string[] = [];
    let edge = false;
    if (grade >= 2) met.push(`当前大${grade}（符合大二及以上参评年级要求）`);
    else unmet.push("大一新生常规次年参评国家及校设综合奖学金");

    if (hasFailed === false) met.push("上一学年无不及格课程");
    else if (hasFailed === true) unmet.push("存在不及格课程（影响国奖/校奖参评资格）");
    else unknown.push("上一学年无不及格课程且已修满规定学分");

    if (rankPct !== null && compRankPct !== null) {
      const worst = Math.max(rankPct, compRankPct);
      if (worst <= 10) met.push(`学业前 ${rankPct}%、综测前 ${compRankPct}%（达国奖双前 10% 常规线）`);
      else if (worst <= 30) {
        edge = true;
        met.push("双排名均在前 30%（可冲校设学习/综合奖，或凭突出成果申请国奖破格）");
      } else unmet.push("学业/综测排名超出前 30%（建议优先冲刺专项或双创类奖项）");
    } else if (rankPct !== null) {
      if (rankPct <= 10) met.push(`学业排名约前 ${rankPct}%`);
      else if (rankPct <= 30) {
        edge = true;
        met.push(`学业排名约前 ${rankPct}%（双排名在前 30% 具冲奖机会）`);
      } else unmet.push(`学业排名约前 ${rankPct}%（超出常规前 30% 区间）`);
      unknown.push("综合测评排名百分比");
    } else unknown.push("学业成绩排名与综合测评排名百分比");

    if (volunteerHours !== null) {
      if (volunteerHours >= 36) met.push(`累计认证志愿 ${volunteerHours} 小时（满足 36 小时基准）`);
      else unmet.push(`累计志愿 ${volunteerHours} 小时（常规校奖/国奖建议补足至 36 小时）`);
    } else unknown.push("累计认证志愿时长（常规基准 36 小时）与体测/德育等级");

    tracks.push(trackResult(
      "scholarship", "国家奖学金与校奖资格", met, unmet, unknown,
      "评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。国家奖学金与国家励志奖学金同学年互斥不可兼得，具体评审口径以校学工部当年通知为准。", edge,
    ));
  }

  if (focusTracks.includes("transfer")) {
    const met: string[] = [], unmet: string[] = [], unknown: string[] = [];
    let edge = false;
    if (grade <= 2) met.push(`当前大${grade}（处于校内转专业主流申请窗口期）`);
    else unmet.push(`当前大${grade}（通常已过常规大一/大二转专业窗口，请核对特殊政策）`);

    if (hasFailed === false) met.push("无挂科记录，利于满足转入学院学业门槛");
    else if (hasFailed === true) {
      edge = true;
      unknown.push("存在挂科记录，请核对目标学院是否允许存在不及格课程");
    } else unknown.push("是否无违纪处分及无不及格课程");

    if (currentGpa !== null) {
      if (currentGpa >= 3.3) met.push(`当前 GPA ${currentGpa.toFixed(2)}（热门工科/经管类转专业更具竞争力）`);
      else {
        edge = true;
        unknown.push(`当前 GPA ${currentGpa.toFixed(2)}，热门专业建议核对往年笔试面试与绩点竞争线`);
      }
    } else unknown.push("目标学院的绩点排名与加试要求（建议同步生成学分核对单测算补修课）");

    tracks.push(trackResult(
      "transfer", "校内转专业快测", met, unmet, unknown,
      "评奖、推免和转专业看首修成绩，重修不替代首次修读成绩。普通本科生学位外语看公共外语课平均绩点 ≥ 2.3，四六级不是学位硬门槛。转专业考核方式、名额与是否需降级补修由转入学院当年方案确定。", edge,
    ));
  }

  if (focusTracks.includes("xuandiao")) {
    const met: string[] = [], unmet: string[] = [], unknown: string[] = [];
    if (hasFailed === false) met.push("学业无挂科，符合基础学业要求");
    else if (hasFailed === true) unmet.push("存在不及格记录（需核对选调生/公考报考对学业与按期毕业要求）");
    else unknown.push("学业无挂科且能按期取得毕业证与学位证");
    unknown.push("中共党员（含预备党员）、学生干部任职满 1 年或校级以上表彰条件（选调生核心门槛）");
    tracks.push(trackResult(
      "xuandiao", "江苏名校优生选调 / 党团路线", met, unmet, unknown,
      "苏州大学入围江苏省名校优生选调高校名单，具体专业目录与资格条件以当年组织部门公告为准。",
    ));
  }

  return {
    inputs: {
      current_gpa: currentGpa, completed_gpa_credits: completedCredits,
      remaining_gpa_credits: remainingCredits, target_gpa: targetGpa,
      rank_pct: rankPct, comprehensive_rank_pct: compRankPct,
      cet4_score: cet4 !== null ? Math.round(cet4) : null,
      cet6_score: cet6 !== null ? Math.round(cet6) : null,
      has_failed_course: hasFailed, volunteer_hours: volunteerHours,
      grade,
    },
    gpa_projection,
    tracks,
    formula_note: FORMULA_NOTE,
    disclaimer: DISCLAIMER,
  };
}
