import type { ActionProposal } from "@/types/api";

export const ALLOWED_SHORTCUT_VIEWS = new Set([
  "courses",
  "labs",
  "competitions",
  "directions",
  "outlets",
  "companies",
  "career_playbooks",
  "grad_paths",
  "public_party",
  "awards_academies",
  "gpa",
  "planner",
  "calendar",
]);

export const ALLOWED_POLICY_TABS = new Set([
  "postgrad_recommendation",
  "domestic_kaoyan",
  "study_abroad",
  "public_exams",
  "xuandiao",
  "grassroots",
  "military_service",
  "party_youth_league",
  "student_work_and_volunteer_strategy",
  "financial_aid",
  "scholarships",
  "entrepreneurship",
  "all_advancement",
  "opc_startup",
  "curriculum_credit_rules",
  "graduate_programs",
  "policy_decoders",
  "campus_calendar",
]);

export const POLICY_VIEW_BY_TAB: Record<string, string> = {
  postgrad_recommendation: "grad_paths",
  domestic_kaoyan: "grad_paths",
  study_abroad: "grad_paths",
  graduate_programs: "grad_paths",
  all_advancement: "grad_paths",
  public_exams: "public_party",
  xuandiao: "public_party",
  grassroots: "public_party",
  military_service: "public_party",
  party_youth_league: "public_party",
  student_work_and_volunteer_strategy: "public_party",
  financial_aid: "awards_academies",
  scholarships: "awards_academies",
  entrepreneurship: "awards_academies",
  opc_startup: "awards_academies",
  curriculum_credit_rules: "courses",
  campus_calendar: "calendar",
};

export interface ActionPluginDescriptor {
  name: ActionProposal["kind"];
  kind: ActionProposal["kind"];
  title: string;
  description: string;
  requires_confirmation: boolean;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export const ACTION_PLUGIN_DESCRIPTORS: ActionPluginDescriptor[] = [
  {
    name: "weekly_plan",
    kind: "weekly_plan",
    title: "每周学习计划（整数分钟核算）",
    description: "按每周时长预算严格以整数分钟分配任务，支持单项修改后确定性重算守恒，覆盖已有计划前需确认。",
    requires_confirmation: true,
    inputSchema: {
      type: "object",
      properties: {
        major_id: { type: "string" },
        grade: { type: "integer", minimum: 1, maximum: 5 },
        weekly_hours: { type: ["integer", "null"], minimum: 1, maximum: 84 },
        overwrite_existing_requires_confirm: { type: "boolean" },
        total_minutes: { type: ["integer", "null"] },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "outreach_email",
    kind: "outreach_email",
    title: "课题组套磁信草稿（仅预览）",
    description: "基于已核验 lab_id、目录原文研究方向与公开邮箱生成脱敏自荐信草稿，默认称谓「老师」，禁止自动发送。",
    requires_confirmation: true,
    inputSchema: {
      type: "object",
      required: ["lab_id"],
      properties: {
        lab_id: { type: "string" },
        student_major: { type: "string" },
        student_grade: { type: "integer", minimum: 1, maximum: 5 },
        student_skills: { type: "array", items: { type: "string" } },
        completed_courses: { type: "array", items: { type: "string" } },
        auto_send: { type: "boolean", const: false },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "credit_checklist",
    kind: "credit_checklist",
    title: "培养方案学分与先修缺口核对表",
    description: "严格依据已勾选 completed_course_ids 核算已修/缺口学分与先修阻塞；未勾选时交付待勾选核心课清单。",
    requires_confirmation: true,
    inputSchema: {
      type: "object",
      required: ["major_id"],
      properties: {
        major_id: { type: "string" },
        current_semester: { type: "integer", minimum: 1, maximum: 10 },
        completed_course_ids: { type: "array", items: { type: "string" } },
        target_transfer_major_id: { type: ["string", "null"] },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "competition_ics",
    kind: "competition_ics",
    title: "竞赛与校园日程导出 (.ics)",
    description: "导出 RFC 5545 标准日历文件；精确日期标截止事件，仅有月份标筹备提醒并注明以当年正式通知为准。",
    requires_confirmation: true,
    inputSchema: {
      type: "object",
      properties: {
        filename: { type: "string" },
        event_count: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "compare_add",
    kind: "compare_add",
    title: "课题组对比托盘（幂等加入）",
    description: "将已核验 lab_id 加入对比托盘，重复点击不误取消，满 2 项时提示用户替换。",
    requires_confirmation: false,
    inputSchema: {
      type: "object",
      required: ["item_type", "items"],
      properties: {
        item_type: { type: "string", enum: ["lab"] },
        items: { type: "array", items: { type: "object" } },
        idempotent: { type: "boolean" },
        on_full: { type: "string", enum: ["prompt_replace"] },
        max_compare_items: { type: "integer", const: 2 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "tool_shortcut",
    kind: "tool_shortcut",
    title: "白名单站内工具直达",
    description: "仅允许白名单视图枚举与已核验目录实体 ID 的安全站内跳转，严禁自由拼外链。",
    requires_confirmation: false,
    inputSchema: {
      type: "object",
      required: ["shortcuts"],
      properties: {
        shortcuts: {
          type: "array",
          items: {
            type: "object",
            required: ["view", "entity_id", "label"],
            properties: {
              view: { type: "string" },
              entity_id: { type: "string" },
              label: { type: "string" },
            },
          },
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

export interface ShortcutCatalogSets {
  majors: Set<string>;
  labs: Set<string>;
  competitions: Set<string>;
  directions: Set<string>;
  outlets: Set<string>;
  companies: Set<string>;
  playbooks: Set<string>;
  calendarEvents?: Set<string>;
}

export function validateToolShortcut(
  view: string,
  entityId: string,
  catalog: ShortcutCatalogSets,
  options?: { label?: string; sectionId?: string },
): { view: string; entity_id: string; label: string; section_id?: string } | null {
  if (typeof view !== "string" || !ALLOWED_SHORTCUT_VIEWS.has(view)) return null;
  if (typeof entityId !== "string" || entityId.length > 120) return null;
  if (/:\/\/|\.\.|[<>\s\u0000-\u001f\u007f]|javascript:/i.test(entityId)) return null;
  const eid = entityId.trim();
  let valid = false;
  if (view === "labs") valid = catalog.labs.has(eid);
  else if (view === "courses") valid = catalog.majors.has(eid) || eid === "credits";
  else if (view === "competitions") valid = catalog.competitions.has(eid) || eid === "gantt";
  else if (view === "directions") valid = catalog.directions.has(eid);
  else if (view === "outlets") valid = catalog.outlets.has(eid);
  else if (view === "companies") valid = catalog.companies.has(eid);
  else if (view === "career_playbooks") valid = catalog.playbooks.has(eid);
  else if (view === "grad_paths" || view === "public_party" || view === "awards_academies") valid = ALLOWED_POLICY_TABS.has(eid);
  else if (view === "gpa") valid = eid === "" || eid === "gpa_studio" || catalog.majors.has(eid);
  else if (view === "planner") valid = eid === "" || eid === "weekly_planner" || catalog.majors.has(eid);
  else if (view === "calendar") valid = eid === "" || eid === "campus_calendar" || Boolean(catalog.calendarEvents?.has(eid));
  if (!valid) return null;
  const out: { view: string; entity_id: string; label: string; section_id?: string } = {
    view,
    entity_id: eid,
    label: (options?.label || `前往 ${view}`).trim().slice(0, 80),
  };
  if (options?.sectionId && /^[A-Za-z0-9_-]{1,64}$/.test(options.sectionId)) out.section_id = options.sectionId;
  return out;
}

export function validateCompareAdd(labIds: string[], knownLabIds: Set<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of labIds) {
    if (typeof id === "string" && knownLabIds.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
