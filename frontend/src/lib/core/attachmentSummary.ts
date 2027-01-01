import type { LocalAttachmentSummary } from "@/types/agentStream";

export const skillTags = "Python Java JavaScript TypeScript C C++ C# Go Rust SQL MATLAB R Git Linux React Vue Node.js PyTorch TensorFlow Docker Excel SPSS".split(" ");
export const domainTags = "人工智能 机器学习 深度学习 计算机视觉 自然语言处理 数据分析 软件开发 前端开发 后端开发 数学建模 机器人 嵌入式 生物医药 金融 科研 竞赛".split(" ");
const validId = (id: string) => typeof id === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) && !/\d{8}/.test(id);
const count = (v: number, max: number) => Number.isInteger(v) && v >= 0 && v <= max;
const estimate = (v: number | null, max: number) => v === null || Number.isFinite(v) && v >= 0 && v <= max;

// Construct a fresh DTO even if a caller passes a File-like object or extra properties.
export function confirmedAttachment(value?: LocalAttachmentSummary | null): LocalAttachmentSummary | undefined {
  if (value?.confirmed_by_user !== true) return;
  const { doc_type, course_count, matched_course_ids, estimated_credits, estimated_gpa, skills, project_domains, redacted_count } = value;
  if (!["transcript", "resume"].includes(doc_type) || !count(course_count, 2000) || !count(redacted_count, 204800) ||
      !estimate(estimated_credits, 2000) || !estimate(estimated_gpa, 4) || !Array.isArray(matched_course_ids) ||
      matched_course_ids.length > 512 || !matched_course_ids.every(validId) || !Array.isArray(skills) || skills.length > 32 ||
      !skills.every(tag => skillTags.includes(tag)) || !Array.isArray(project_domains) || project_domains.length > 32 ||
      !project_domains.every(tag => domainTags.includes(tag))) throw new Error("附件摘要格式无效");
  return { doc_type, course_count, matched_course_ids: [...matched_course_ids], estimated_credits, estimated_gpa,
    skills: [...skills], project_domains: [...project_domains], redacted_count, confirmed_by_user: true };
}
