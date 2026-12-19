import type { MajorPlan, TransferDiffResult } from "@/types/api";

export type TransferCandidate = [sourceIndex: number, targetIndex: number, weight: number, credits: number];

// Mirrors academic_graph.maximum_weight_assignment, including course order when weights tie.
function maximumWeightAssignment(weights: number[][]) {
  if (!weights.length) return [];
  const rows = weights.length;
  const columns = weights[0].length;
  const rowPotential = Array<number>(rows + 1).fill(0);
  const columnPotential = Array<number>(columns + 1).fill(0);
  const assignment = Array<number>(columns + 1).fill(0);
  const predecessor = Array<number>(columns + 1).fill(0);
  for (let row = 1; row <= rows; row += 1) {
    assignment[0] = row;
    let column = 0;
    const distance = Array<number>(columns + 1).fill(Infinity);
    const seen = Array<boolean>(columns + 1).fill(false);
    do {
      seen[column] = true;
      const activeRow = assignment[column];
      let delta = Infinity;
      let nextColumn = 0;
      for (let candidate = 1; candidate <= columns; candidate += 1) {
        if (seen[candidate]) continue;
        const cost = -weights[activeRow - 1][candidate - 1] - rowPotential[activeRow] - columnPotential[candidate];
        if (cost < distance[candidate]) {
          distance[candidate] = cost;
          predecessor[candidate] = column;
        }
        if (distance[candidate] < delta) {
          delta = distance[candidate];
          nextColumn = candidate;
        }
      }
      for (let candidate = 0; candidate <= columns; candidate += 1) {
        if (seen[candidate]) {
          rowPotential[assignment[candidate]] += delta;
          columnPotential[candidate] -= delta;
        } else distance[candidate] -= delta;
      }
      column = nextColumn;
    } while (assignment[column]);
    while (column) {
      const previous = predecessor[column];
      assignment[column] = assignment[previous];
      column = previous;
    }
  }
  return assignment.slice(1);
}

function roundCredits(value: number) {
  const wholeCents = Math.floor(value * 100);
  if (Number.isInteger(value * 8) && value * 100 - wholeCents === 0.5) {
    return (wholeCents + wholeCents % 2) / 100;
  }
  return Number(value.toFixed(2));
}

export function staticTransferDiff(source: MajorPlan, target: MajorPlan, completed: ReadonlySet<string>,
  candidates: TransferCandidate[]): TransferDiffResult {
  const detailed = source.has_detailed_dag && target.has_detailed_dag;
  const completedRows = new Map(source.courses.flatMap((course, index) => completed.has(course.course_id) ? [index] : [])
    .map((index, row) => [index, row]));
  const weights = Array.from({ length: completedRows.size }, () => Array<number>(Math.max(completedRows.size, target.courses.length)).fill(0));
  const credits = weights.map((row) => row.map(() => 0));
  for (const [sourceIndex, targetIndex, weight, credit] of candidates) {
    const row = completedRows.get(sourceIndex);
    if (row === undefined) continue;
    weights[row][targetIndex] = weight;
    credits[row][targetIndex] = credit;
  }
  const assignment = maximumWeightAssignment(weights);
  const recognizedCourses: string[] = [];
  const makeupCourses: string[] = [];
  let recognizedCredits = 0;
  let makeupCredits = 0;
  if (detailed) target.courses.forEach((course, index) => {
    const credit = credits[assignment[index] - 1]?.[index] ?? 0;
    if (credit > 0) {
      recognizedCourses.push(course.name);
      recognizedCredits += credit;
    }
    if (course.is_core && credit < course.credits) {
      makeupCourses.push(course.name);
      makeupCredits += course.credits - credit;
    }
  });
  return {
    target_major_id: target.major_id, target_major_name: target.major_name,
    gpa_requirement: target.transfer_rules?.gpa_requirement ?? "未检索到公开信息",
    assessment_method: target.transfer_rules?.assessment_method ?? "未检索到公开信息",
    recognized_courses: recognizedCourses, recognized_credits: roundCredits(recognizedCredits),
    required_makeup_courses: makeupCourses, makeup_credits: roundCredits(makeupCredits),
    tips: [detailed ? "置换结果为估算，请携带成绩单与课程大纲向接收学院确认课程及学分认定。"
      : "目录专业缺少单门课学分或先修要求，请对照两份执行培养方案确认置换学分与补修课程。",
    ...(target.transfer_rules?.tips ?? [])],
  };
}
