export type MemoryCategory = "academic" | "goal" | "preference" | "experience";
export interface MemoryFactInput {
  id: string;
  category: MemoryCategory;
  text: string;
}
export interface StoredMemoryFact extends MemoryFactInput {
  enabled: boolean;
  created_at: string;
  updated_at: string;
  source: "manual" | "confirmed_candidate";
}
export interface LongTermMemoryStore {
  schema_version: 1;
  enabled: boolean;
  revision: number;
  facts: StoredMemoryFact[];
}
export type CanonicalFact =
  | { key: "current_gpa" | "target_gpa" | "completed_gpa_credits" | "weekly_hours"; value: number }
  | { key: "campus" | "goal" | "skill" | "experience"; value: string };
export interface MemoryCandidate {
  category: MemoryCategory;
  text: string;
  canonical: CanonicalFact;
  replacesId?: string;
}
export interface MemorySelectionContext {
  userText?: string;
  clarificationAnswers?: Readonly<Record<string, string | string[]>>;
  sessionConstraints?: readonly (CanonicalFact | string)[];
  goals?: readonly string[];
  knownSkills?: readonly string[];
  crisisLevel?: "L1" | "L2" | "L3";
  review_only?: boolean;
}
export type MemoryValidationResult =
  | { ok: true; fact: MemoryFactInput; canonical: CanonicalFact }
  | { ok: false; reason: "invalid" | "sensitive" };
