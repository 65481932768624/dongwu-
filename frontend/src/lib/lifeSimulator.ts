import type { CatalogMajorItem, LifeChoice, LifeDiscipline, LifeEvent, LifeOrigin, LifeStat, LifeStats, LifeTalent, V6Experiences } from "@/types/api";

type Simulator = V6Experiences["life_simulator"];
type SkillState = { origin: LifeOrigin; talents: LifeTalent[]; stats: LifeStats; semester: number };

export const statKeys: LifeStat[] = ["gpa", "research", "engineering", "campus", "energy"];

function disciplineFor(category: string, major: string): LifeDiscipline {
  if (/医学|农学/.test(category) || /生物|药学|食品|康复/.test(major)) return "med_bio";
  if (/经济学|管理学|法学/.test(category)) return "biz_law";
  if (/文|哲|历史|艺术|教育/.test(category)) return "humanities_art";
  return "stem_hard";
}

export function simulatorDiscipline(major: Pick<CatalogMajorItem, "discipline_category" | "major_name"> | undefined,
  loading: boolean, fallback?: LifeDiscipline) {
  if (loading) return undefined;
  return major ? disciplineFor(major.discipline_category, major.major_name) : fallback;
}

export function shuffle<T>(rows: T[]) {
  const result = [...rows];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function drawEvent(rows: LifeEvent[], random: () => number) {
  const weight = (row: LifeEvent) => row.require_flag || row.forbid_flag ? 4 : row.discipline_group === "all" ? 1 : 2;
  let ticket = random() * rows.reduce((sum, row) => sum + weight(row), 0);
  return rows.find((row) => (ticket -= weight(row)) < 0);
}

export function pickEvents(data: Simulator, semester: number, count: number, discipline: LifeDiscipline,
  flags: string[], random = Math.random) {
  const eligible = data.semester_decks.filter((event) => event.semester === semester &&
    (event.discipline_group === "all" || event.discipline_group === discipline) &&
    (!event.require_flag || flags.includes(event.require_flag)) && (!event.forbid_flag || !flags.includes(event.forbid_flag)));
  const reserved = count === 2 ? eligible.filter((row) => row.discipline_group !== "all" || row.require_flag || row.forbid_flag) : [];
  const first = drawEvent(reserved.length ? reserved : eligible, random);
  if (!first) return [];
  if (count === 1) return [first];
  const second = drawEvent(eligible.filter((row) => row !== first), random);
  return second ? [first, second] : [first];
}

export function apply(stats: LifeStats, deltas: Partial<LifeStats>): LifeStats {
  return Object.fromEntries(statKeys.map((key) => [key, Math.min(100, Math.max(0, stats[key] + Math.round(deltas[key] ?? 0)))])) as LifeStats;
}

export function diff(before: LifeStats, after: LifeStats): LifeStats {
  return Object.fromEntries(statKeys.map((key) => [key, after[key] - before[key]])) as LifeStats;
}

function traitBonus(origin: LifeOrigin, key: LifeStat) {
  return (origin.passive_key === "lab_boost" && key === "research") ||
    (origin.passive_key === "hardware_edge" && key === "engineering") ||
    (origin.passive_key === "social_buff" && key === "campus");
}

export function resolveDeltas(run: SkillState, data: Simulator, deltas: Partial<LifeStats>) {
  const shield = run.talents.reduce((factor, talent) => talent.effect_type === "burnout_shield"
    ? factor * (1 - talent.effect_payload.burnout_reduction) : factor, 1);
  const adjusted = Object.fromEntries(statKeys.map((key) => {
    let value = deltas[key] ?? 0;
    if (value > 0) {
      if (run.origin.passive_key === "freshman_comeback" && run.semester >= 5 && run.semester <= 8) value *= 1.2;
      if (traitBonus(run.origin, key)) value *= 1.2;
      if (run.origin.passive_key === "ai_cross" && (key === "research" || key === "engineering")) value *= 1.1;
      for (const talent of run.talents) {
        if (talent.effect_type === "stat_multiplier" && talent.effect_payload.stat === key) value *= talent.effect_payload.multiplier;
      }
    }
    if (value < 0 && key === "energy") value *= shield;
    if (value < 0 && key === "gpa" && run.origin.passive_key === "gpa_guard") value *= 0.5;
    return [key, value];
  }));
  let stats = apply(run.stats, adjusted);
  const burnout = stats.energy <= data.energy_penalty_rule.threshold;
  if (burnout) {
    const penalty = { ...data.energy_penalty_rule.deltas };
    if (run.origin.passive_key === "gpa_guard") penalty.gpa *= 0.5;
    for (const key of statKeys) if (penalty[key] < 0) penalty[key] *= shield;
    stats = apply(stats, penalty);
  }
  return { stats, burnout, deltas: diff(run.stats, stats) };
}

export function resolveChoice(run: SkillState, data: Simulator, choice: LifeChoice, mode: number, random = Math.random) {
  const check = choice.skill_check;
  const roll = check ? Math.floor(random() * 100) + 1 : undefined;
  const success = check && roll !== undefined ? roll <= checkOdds(run, check).chance : undefined;
  const text = check ? (success ? check.success_text : check.fail_text) : choice.outcome_text;
  const outcome = check ? (success ? check.success_deltas : check.fail_deltas) : choice.deltas;
  // Two events share one semester's event budget in Deep mode.
  const deltas = mode === 2
    ? Object.fromEntries(statKeys.map((key) => [key, outcome[key] / 2]))
    : outcome;
  return { ...resolveDeltas(run, data, deltas), success, roll, text };
}

export function checkOdds(run: SkillState, check: NonNullable<LifeChoice["skill_check"]>) {
  const talentBonus = run.talents.reduce((total, talent) => total + (talent.effect_type === "check_bonus" ? talent.effect_payload.check_bonus : 0), 0);
  const originBonus = traitBonus(run.origin, check.stat) || (run.origin.passive_key === "gpa_guard" && check.stat === "gpa") ? 5 : 0;
  const threshold = Math.max(0, check.threshold - talentBonus - originBonus);
  const chance = Math.max(5, Math.min(95, 75 + 2 * (run.stats[check.stat] - threshold)));
  return { threshold, chance };
}

export function semesterEnergy(talents: LifeTalent[]) {
  return talents.reduce((total, talent) => total + (talent.effect_type === "semester_energy" ? talent.effect_payload.energy : 0), 0);
}


export function findEnding(data: Simulator, stats: LifeStats, flags: string[]) {
  return data.endings.find(({ conditions }) => {
    const { required_flag: flag, ...bounds } = conditions;
    return (!flag || flags.includes(flag)) && Object.entries(bounds).every(([condition, target]) => {
      const stat = condition.slice(4) as LifeStat;
      return condition.startsWith("min_") ? stats[stat] >= target : stats[stat] <= target;
    });
  });
}
