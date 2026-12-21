import type { PersonaArchetype, PersonaDimension } from "@/types/api";

export function bestArchetype(archetypes: PersonaArchetype[], scores: Record<PersonaDimension, number>) {
  const dimensions = Object.keys(scores) as PersonaDimension[];
  // The norm of the student's vector is constant across candidates.
  const similarity = (row: PersonaArchetype) => {
    const weights = row.dimension_weights ?? Object.fromEntries(dimensions.map((key) => [
      key, key === row.primary_dimension ? 2 : key === row.secondary_dimension ? 1 : 0,
    ])) as Record<PersonaDimension, number>;
    const norm = Math.hypot(...dimensions.map((key) => weights[key]));
    return norm ? dimensions.reduce((sum, key) => sum + scores[key] * weights[key], 0) / norm : 0;
  };
  return archetypes.reduce((best, row) => similarity(row) > similarity(best) ? row : best);
}
