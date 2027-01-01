import type {
  AgentArtifact,
  AgentArtifactKind,
  AgentBackendMode,
  AgentChatTurn,
  AgentEvidenceItem,
  AgentTaskLaunch,
  PinnedEntityRef,
} from "@/types/agentStream";
import type { CourseItem } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import type { AgentSession } from "@/lib/state/useAgentSession";

export type { AgentArtifactKind };

export const ENGINE_MODE_LABELS: Record<AgentBackendMode, string> = {
  cloud_proxy: "DeepSeek 云端",
  cloud_api: "DeepSeek 云端",
  local_gguf: "本地模型",
  direct_api: "自定义 API",
  offline_hybrid: "离线检索兜底",
};

export const CANVAS_TAB_TITLES: Record<AgentArtifactKind, string> = {
  weekly_plan: "周计划",
  outreach_email: "套磁信",
  academic_checklist: "学分单",
  gpa_diagnostic: "GPA与资格",
  decision_matrix: "方案权衡",
};

export const CANVAS_FULL_TITLES: Record<AgentArtifactKind, string> = {
  weekly_plan: "周行动计划",
  outreach_email: "导师套磁信",
  academic_checklist: "学分核对单",
  decision_matrix: "多方案加权决策矩阵",
  gpa_diagnostic: "GPA 冲刺与四轨资格诊断",
};

export const CANVAS_STARTER_PROMPTS: Record<AgentArtifactKind, string> = {
  weekly_plan: "请根据我们聊到的目标制定每周 6 小时的行动计划，放进任务画布。",
  outreach_email: "请根据对话中的研究方向查证合适的苏大课题组，为我起草一封导师套磁信。缺少经历时留空让我补充。",
  academic_checklist: "请核对我的培养方案和已修课，生成学分核对单，标注先修缺口。",
  decision_matrix: "请比较备选方案并生成加权决策矩阵。",
  gpa_diagnostic: "请用苏大 4.0 绩点公式帮我测算 GPA 冲刺目标并诊断推免、奖学金、转专业与选调四轨资格，生成诊断画布。",
};

export interface CanvasPanelProps {
  item: AgentArtifact;
  session: AgentSession;
  readOnly: boolean;
  onOpenResource?: (target: ResourceTarget) => void;
}

export interface CanvasContainerProps {
  session: AgentSession;
  major: string;
  completed: string[];
  courses: CourseItem[];
  toggleCourse: (id: string) => void;
  openCourses: (major: string) => void;
  onOpenResource?: (target: ResourceTarget) => void;
}

export function resolveArtifactEvidence(item: AgentArtifact, turns: readonly AgentChatTurn[]): AgentEvidenceItem[] {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (
      turn.evidence?.length &&
      turn.artifactRefs?.some(
        r => r.kind === item.kind && r.artifact_id === item.artifact_id && r.version === item.version,
      )
    ) {
      return turn.evidence;
    }
  }
  if (item.citationSources?.length) {
    return item.citationSources.map(s => ({
      eid: s.eid,
      entity_type: "policy",
      entity_id: s.eid,
      title: s.title,
      snippet: "",
      source_url: s.url,
      confidence_status: s.status,
      collected_at: s.collected_at,
    }));
  }
  return [];
}

export function resolveEvidenceResourceTarget(
  item: AgentEvidenceItem,
): { label: string; target: ResourceTarget } | null {
  switch (item.entity_type) {
    case "lab":
      return { label: "课题组详情", target: { view: "labs", id: item.lab_id || item.entity_id } };
    case "competition":
      return { label: "竞赛甘特图", target: { view: "competitions", id: item.entity_id } };
    case "major":
      return { label: "先修图谱", target: { view: "courses", id: item.entity_id } };
    case "grad_program":
    case "grad":
      return { label: "研招目录", target: { view: "grad_paths", id: "graduate_programs" } };
    case "company":
      return { label: "企业目录", target: { view: "companies", id: item.entity_id } };
    case "outlet":
      return { label: "岗位能力", target: { view: "outlets", id: item.entity_id } };
    case "policy": {
      const text = `${item.title} ${item.snippet}`;
      if (/推免|保研|考研|留学/.test(text)) {
        return { label: "查看政策原文", target: { view: "grad_paths", id: "postgrad_recommendation" } };
      }
      if (/考公|选调|征兵|入伍|入党/.test(text)) {
        return { label: "查看政策原文", target: { view: "public_party", id: "xuandiao" } };
      }
      return { label: "查看政策原文", target: { view: "awards_academies", id: "all_advancement" } };
    }
    default:
      return null;
  }
}

const PINNABLE_ENTITY_TYPES = new Set<PinnedEntityRef["entity_type"]>(["lab", "major", "competition", "policy"]);

export function buildCitationAskTask(item: AgentEvidenceItem): AgentTaskLaunch {
  const entityId = (item.entity_type === "lab" ? item.lab_id || item.entity_id : item.entity_id || "").trim();
  const title = (item.title || "").trim().slice(0, 200);
  const canPin =
    PINNABLE_ENTITY_TYPES.has(item.entity_type as PinnedEntityRef["entity_type"]) &&
    entityId.length > 0 &&
    entityId.length <= 128 &&
    title.length > 0;

  if (canPin) {
    return {
      message: "请进一步核对这条资料的适用条件、限制和下一步行动。",
      active_skill_id: null,
      collaboration_mode: "deep_multi_agent",
      pinned_entities: [
        {
          entity_type: item.entity_type as PinnedEntityRef["entity_type"],
          entity_id: entityId,
          title,
        },
      ],
    };
  }

  const label = title ? `「${title.slice(0, 80)}」` : `[${item.eid}]`;
  return {
    message: `请结合本轮查证资料 ${label}，进一步核对它的适用条件、限制和下一步行动，不编造未核实信息。`,
    active_skill_id: null,
    collaboration_mode: "deep_multi_agent",
    pinned_entities: [],
  };
}
