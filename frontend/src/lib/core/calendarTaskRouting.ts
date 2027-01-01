import type { AcademicSkillId, AgentTaskLaunch } from "@/types/agentStream";
import type { CalendarEvent } from "@/types/catalog";

type Topic = Pick<CalendarEvent, "event_id" | "title" | "policy_view" | "policy_tab">;
export function resolveCalendarSkill(event: Topic): AcademicSkillId | null {
  const { event_id: id, policy_view: view, policy_tab: tab, title } = event;
  if (/major_transfer|transfer_assess|^transfer/.test(id) || tab === "transfer_minor_honors" || /转专业/.test(title))
    return "transfer_eval";
  if (tab === "postgrad_recommendation" || tab === "baoyan_rules_and_campus_support" ||
      /baoyan|summer_camp|tuimian(?!_exchange)/.test(id) || /推免|保研/.test(title)) return "baoyan_checkup";
  if (view === "competitions" || tab === "gantt" || /competition|_comp_|cumcm/.test(id) || /竞赛|大赛|比赛/.test(title))
    return "competition_gantt";
  if (tab === "public_exams" || tab === "xuandiao" || tab === "grassroots" ||
      /guokao|shengkao|xuandiao|civil_service/.test(id) || /考公|公务员|选调/.test(title)) return "public_sector";
  if (view === "courses" || tab === "credits" || tab === "curriculum_credit_rules" ||
      /credit|course|retake|finals/.test(id) || /学分|重修|选课|补考/.test(title)) return "credit_audit";
  if (/套磁/.test(title)) return "lab_outreach";
  if (/科研|大创/.test(title)) return "research_onboarding";
  return null;
}

export function buildCalendarTask(event: Topic): AgentTaskLaunch {
  return {
    message: "请查证校历事项「" + event.title.trim().slice(0, 160) +
      "」的校本依据、适用条件与准备清单。区分建议准备窗口和正式通知，未核实的截止日请标明待确认。",
    active_skill_id: resolveCalendarSkill(event), collaboration_mode: "deep_multi_agent", pinned_entities: [],
  };
}
