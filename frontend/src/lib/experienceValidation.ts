import contractJson from "../../../backend/app/experience_v7_contract.json";
import type { V6Experiences } from "@/types/api";

type Rule = string | readonly [Rule, number, number?] | { readonly [key: string]: unknown };
const contract: Record<string, Rule> = contractJson as unknown as Record<string, Rule>;

function matches(value: unknown, rule: Rule): boolean {
  if (rule === "text") return typeof value === "string" && value.trim().length > 0;
  if (rule === "number") return typeof value === "number" && Number.isFinite(value);
  if (typeof rule === "string") return matches(value, contract[rule]);
  if (Array.isArray(rule)) {
    const [child, min, max] = rule as readonly [Rule, number, number?];
    return Array.isArray(value) && value.length >= min && (max === undefined || value.length <= max) &&
      value.every((item) => matches(item, child));
  }
  const shape = rule as Record<string, unknown>;
  if (Array.isArray(shape.$enum)) return shape.$enum.includes(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (shape.$closed && Object.keys(record).some((key) => !(Object.hasOwn(shape, key) || Object.hasOwn(shape, key + "?")))) {
    return false;
  }
  if (Array.isArray(shape.$oneOf) && !shape.$oneOf.some((choice: Rule) => matches(value, choice))) return false;
  return Object.entries(shape).every(([field, child]) => {
    if (field.startsWith("$")) return true;
    const optional = field.endsWith("?");
    const key = optional ? field.slice(0, -1) : field;
    return Object.hasOwn(record, key) ? matches(record[key], child as Rule) : optional;
  });
}

export function completeExperiences(value: unknown): value is V6Experiences {
  return matches(value, "Experience") &&
    (value as V6Experiences).persona_quiz.questions.filter(({ mode }) => mode === "quick").length === 8;
}

export function completeSimulator(value: unknown): value is V6Experiences["life_simulator"] {
  return matches(value, "Simulator");
}

export const experienceError = "互动体验数据不完整或版本不兼容，请重试。";
