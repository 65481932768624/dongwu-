# 17. 东吴学途参谋（v21.0 分层解耦终版）依赖梳理与分层架构地图

本文档记录东吴学途参谋（SooPath Advisor）截至 **v21.0**（含 P0-Core Contextual RAG / Hop-2 自适应召回 / Critic 反假阳性、Wave 1 ID-Only 动态引导 / 6 类版本化动作插件 / 辅导员治理洞察、Wave 2 前端可执行产物工作台，以及本次全栈 8 处热点手术刀式分层解耦重构）的完整依赖层级关系、模块职责边界与自动化门禁实测结果。

> 自动化守护脚本：[scripts/check_architecture.py](../scripts/check_architecture.py) 与单元测试 [tests/test_architecture_boundaries.py](../tests/test_architecture_boundaries.py)，每次回归自动校验 **0 循环依赖、0 跨层违规、0 UI 越层直连静态引擎**。

---

## 一、v21.0 全栈架构健康度总览（`check_architecture.py` 实测）

| 指标维度 | v21.0 重构前基线（`26e1c99`） | v21.0 分层解耦终版 | 变化说明 |
| --- | --- | --- | --- |
| 后端模块总数（Backend） | 56 modules | **62 modules** | +6 高内聚子模块（`actions/*`、`tool_descriptors`、`turn_orchestration`） |
| 后端内部依赖边 | 168 edges | **187 edges** | 严格单向 DAG，核心状态机出度减半 |
| 后端循环依赖 / 越层违规 | 0 / 0 | **0 / 0** | `L0_CORE → L5_BOOTSTRAP` 零越界 |
| 前端模块总数（Frontend） | 105 modules | **117 modules** | +12 高内聚子模块（`core/actions/*`、`staticTurnHelpers`、`artifacts/*`、`AdvisorReplySection`、`CounselorGovernancePanels`） |
| 前端内部依赖边 | 418 edges | **466 edges** | 严格单向 DAG，L4/L5 严禁绕过 L3 直连 L2 |
| 前端循环依赖 / 越层违规 | 0 / 0 | **0 / 0** | `L0_TYPES → L5_UI` 零越界、零旁路 |
| 向后兼容与受保护基线 | — | **100% 兼容** | 所有原入口保留薄门面/re-export；`provider.py`、`bootstrap.json` 0 改动 |

---

## 二、本次 8 处核心热点重构前后实测对比表

| # | 端 / 层级 | 热点入口文件 | 重构前行数 | 重构后行数 | 体积变化 | 重构前出度 | 重构后出度 | 拆出的高内聚子模块（均归属同层） |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | Backend `L2_ENGINES` | `backend/app/engines/agent_tools/action_builder.py` | 878 | **159** | **-81.9%** | 7 | **3** | `actions/__init__.py` (50)、`actions/plan_academic.py` (313)、`actions/outreach_calendar.py` (310)、`actions/shortcuts.py` (215) |
| 2 | Backend `L2_ENGINES` | `backend/app/engines/agent_tools/registry.py` | 756 | **437** | **-42.2%** | 6 | 7（门面 +1） | `tool_descriptors.py` (348，内部出度 **0**) |
| 3 | Backend `L3_LLM` | `backend/app/llm/agent_runtime.py` | 560 | **275** | **-50.9%** | 13 | **7** (-46.2%) | `turn_orchestration.py` (478) |
| 4 | Frontend `L1_CORE` | `frontend/src/lib/core/actionProposals.ts` | 914 | **24** | **-97.4%** | 5 | **3** | `actions/planMath.ts` (74，出度 1)、`actions/validators.ts` (251，出度 1)、`actions/builders.ts` (614) |
| 5 | Frontend `L2_STATIC` | `frontend/src/lib/static/staticAgentRuntime.ts` | 616 | **355** | **-42.4%** | 12 | **8** (-33.3%) | `staticTurnHelpers.ts` (552) |
| 6 | Frontend `L5_UI` | `frontend/src/components/advisor/ActionArtifactCards.tsx` | 1,358 | **164** | **-87.9%** | 8 | 9（分发容器） | `artifacts/shared.tsx` (49，出度 0)、`WeeklyPlanCard.tsx` (297)、`OutreachEmailCard.tsx` (190)、`CreditChecklistCard.tsx` (275)、`CompareAndShortcutCards.tsx` (275)、`CompetitionIcsCard.tsx` (138) |
| 7 | Frontend `L5_UI` | `frontend/src/components/ConversationalHubView.tsx` | 871 | **584** | **-33.0%** | 21 | **16** (-23.8%) | `advisor/AdvisorReplySection.tsx` (295，承载 `Reply`/`SkillRadar`/`SkillGapSummary`/`DirectionPicker`/`LabCompareTray`/`AdvisorWelcomeSection`/`policyTarget`/`catalogTarget`) |
| 8 | Frontend `L5_UI` | `frontend/src/components/CounselorDashboardView.tsx` | 726 | **364** | **-49.9%** | 4 | 5（治理面板抽离） | `counselor/CounselorGovernancePanels.tsx` (471，承载角色演示门禁、先修课卡点、校区科研缺口、数智学工合规规范卡) |

> 注：以上全部行数与出度（模块级内部静态导入数）均由 `scripts/check_architecture.py` AST/正则依赖图实时统计，不含外部三方库依赖。

---

## 三、后端六层单向依赖架构（Backend `backend/app/`，62 模块）

依赖约束：**高层只能依赖低层或同层无环模块，严禁反向依赖与循环依赖（`L5 → L4 → L3 → L2 → L1 → L0`）**。

```mermaid
flowchart TD
    L5["L5_BOOTSTRAP (1)\nmain.py"]
    L4["L4_ROUTERS (9)\nrouters/{api,deps,auth,academic,catalog,advisor,planner,feedback}"]
    L3["L3_LLM (7)\nllm/agent_runtime.py (S0-S5)\nllm/turn_orchestration.py · llm/agent_prompts.py\nllm/model_client.py · llm/provider.py · llm/guardrail.py"]
    L2["L2_ENGINES (27)\nagent_tools/{registry,tool_descriptors,action_builder,fallback_router,grounding_critic}\nagent_tools/actions/{plan_academic,outreach_calendar,shortcuts}\nadvisor/{dynamic_guide,policy_index,interview_options,chat_engine,interview_engine}\nrag/hybrid_index · counselor_insights · academic_graph · catalog_query · text_matching · intent_nlu · planner"]
    L1["L1_DATA (7)\ndata/{provenance,parsers,repository,rag_store}\ndata_loader.py (facade) · student_auth.py"]
    L0["L0_CORE (11)\ncore/{agent_schemas,catalog_schemas,credits,guardrail}\nconfig.py · schemas.py · career_sources.py\nexperience_validation.py · catalog_privacy.py"]

    L5 --> L4
    L5 --> L3
    L5 --> L1
    L5 --> L0
    L4 --> L3
    L4 --> L2
    L4 --> L1
    L4 --> L0
    L3 --> L2
    L3 --> L1
    L3 --> L0
    L2 --> L1
    L2 --> L0
    L1 --> L0
```

### 后端各层模块数与核心解耦设计
- **`L0_CORE`（11 模块）**：纯配置、Pydantic Schema（`core/agent_schemas.py`、`core/catalog_schemas.py`）、零薪资与 PII 护栏内核（`core/guardrail.py`）、纯学分工具（`core/credits.py`）与脱敏规则。
- **`L1_DATA`（7 模块）**：数据溯源与解析（`data/provenance.py`、`data/parsers.py`）、目录仓库（`data/repository.py`）、RAG 索引加载（`data/rag_store.py`）、学生认证与兼容门面 `data_loader.py`。
- **`L2_ENGINES`（27 模块）**：
  - **动作提案子包 `engines/agent_tools/actions/`**：将 878 行的 `action_builder.py` 拆为 `plan_academic.py`（周计划整数分钟守恒 + 学分先修缺口核算）、`outreach_calendar.py`（套磁信草稿 + RFC 5545 `.ics` 日程）、`shortcuts.py`（`compare_add` 校验 + 白名单 `tool_shortcut`），`action_builder.py` 收敛为 159 行薄门面并完整 re-export 所有公开符号。
  - **MCP 工具描述抽离 `engines/agent_tools/tool_descriptors.py`**：承载 8 个查证工具与 6 个动作插件的参数 Schema、`TOOL_ANNOTATIONS`、`ACTION_PLUGIN_ANNOTATIONS` 及 `tool_descriptors()` / `action_plugin_descriptors()`（内部出度 **0**）；`registry.py` 聚焦于校验、执行、证据打包与 Hop-2 邻近扩展，原样 re-export 上述符号。
  - **动态引导与辅导员洞察**：`engines/advisor/dynamic_guide.py`（143 专业 × 5 年级 ID-Only 受控候选池）、`engines/counselor_insights.py`（先修卡点 DAG 与校区科研缺口）。
- **`L3_LLM`（7 模块）**：
  - **编排辅助抽离 `llm/turn_orchestration.py`**：承接请求清洗、响应字段组装（`cited_sources` / `response_fields` / `balanced` / `interview_evidence` / `prompt_evidence` / `matches_budget` / `action_plan`）、Planner 解析与硬槽位调和、Critic 审校及访谈合成辅助函数。
  - **`llm/agent_runtime.py`（275 行，出度由 13 降至 7）**：清晰聚焦于 `S0 护栏清洗 → S1 规划与回退 → S2 并行工具召回 → S3 证据综合 → S4 事实审校 → S5 产物与追问卡组装` 有界状态机主干，完整 re-export 全部历史公开函数。
  - **`llm/provider.py`（受保护）**：维持零改动，保障历史 `/api/v1/advisor/chat` 与 `/api/v1/advisor/interview` 兼容契约。
- **`L4_ROUTERS`（9 模块）**：按业务域拆分为 `deps`、`auth`、`academic`、`catalog`、`advisor`、`planner`、`feedback`，由 `api.py` 统一挂载。
- **`L5_BOOTSTRAP`（1 模块）**：`main.py` 负责 FastAPI 生命周期装配与中间件配置。

---

## 四、前端六层单向依赖架构（Frontend `frontend/src/`，117 模块）

依赖约束：**严格遵循 `L5_UI → L4_STATE / L3_ADAPTER → L2_STATIC → L1_CORE → L0_TYPES`，严禁任何环路，严禁 `L4_STATE` 或 `L5_UI` 绕过 `lib/api.ts` / `lib/adapter/agentClient.ts` 直接导入 `L2_STATIC` 静态引擎**。

```mermaid
flowchart TD
    F5["L5_UI (63)\napp/{layout,page} · WorkspaceShell · ConversationalHubView · CounselorDashboardView\nadvisor/{ActionArtifactCards,AdvisorReplySection,DynamicGuideBar,ActiveConstraintsBar}\nadvisor/artifacts/{shared,WeeklyPlanCard,OutreachEmailCard,CreditChecklistCard,CompareAndShortcutCards,CompetitionIcsCard}\ncounselor/CounselorGovernancePanels · hope/* · mascot/* · shared/NavigationUI"]
    F4["L4_STATE (5)\nlib/state/{errors,storage,useRemote,hooks} · lib/workspace.ts (facade)"]
    F3["L3_ADAPTER (3)\nlib/api.ts · lib/adapter/agentClient.ts · lib/llmClient.ts"]
    F2["L2_STATIC (16)\nlib/static/{staticAgentRuntime,staticTurnHelpers,hybridRag,ragChunks,turnContext,dynamicGuide}\nlib/static/{chunks,catalogApi,academicAndPlannerApi,advisorPolicy,advisorDirections,advisorChat,advisorInterview}\nlib/{staticDemo,staticAdvisor,staticAuth} (facades)"]
    F1["L1_CORE (25)\nlib/core/{actionProposals,calendarIcs,conceptSynonyms,groundingCritic,policyClaims,profileConstants}\nlib/core/actions/{planMath,validators,builders}\nlib/{academicCredits,advisorPresentation,matching,policyNavigation,privacy,staticIntent,staticReport,...}"]
    F0["L0_TYPES (5)\ntypes/{api,agent,catalog,advisorCatalog,navigation}"]

    F5 --> F4
    F5 --> F3
    F5 --> F1
    F5 --> F0
    F4 --> F3
    F4 --> F1
    F4 --> F0
    F3 --> F2
    F3 --> F1
    F3 --> F0
    F2 --> F1
    F2 --> F0
    F1 --> F0
```

### 前端各层核心解耦要点（v21.0）
1. **`L1_CORE` 动作内核子包 `lib/core/actions/`**：
   - `planMath.ts`（74 行，出度 1）：整数分钟守恒算法 `rebalancePlanMinutes` 与 Markdown 序列化 `serializeWeeklyPlanMarkdown`。
   - `validators.ts`（251 行，出度 1）：`ACTION_PLUGIN_DESCRIPTORS`、白名单常量与 `validateToolShortcut` / `validateCompareAdd`。
   - `builders.ts`（614 行）：6 类 `ActionProposal` 确定性构造器。
   - 原 `lib/core/actionProposals.ts` 收敛为 24 行纯 barrel 门面，100% 保留原有导出。
2. **`L2_STATIC` 浏览器离线 Agent 辅助抽离 `lib/static/staticTurnHelpers.ts`**：
   - 承接输入清洗（`cleanRequest`）、多轮记忆合并（`mergeSessionMemory`）、追问卡构造、离线证据摘要（`summarizeEvidence`）、工具调和（`reconcileStaticCalls`）、Critic 审校格式化（`auditAndApplyStaticReply`）、周预算任务对齐（`enforceBudgetedTaskPlan`）与动作提案封装。
   - `staticAgentRuntime.ts` 从 616 行（出度 12）瘦身至 355 行（出度 8），清晰呈现 S0→S5 状态机主干。
3. **`L5_UI` 三大展示热点手术刀式解耦**：
   - **6 类动作产物拆卡（`components/advisor/artifacts/`）**：将 1,358 行的 `ActionArtifactCards.tsx` 拆分为 `WeeklyPlanCard.tsx`、`OutreachEmailCard.tsx`、`CreditChecklistCard.tsx`、`CompareAndShortcutCards.tsx`、`CompetitionIcsCard.tsx` 与轻量 `shared.tsx`；原 `ActionArtifactCards.tsx` 收敛为 164 行统一分发与目录校验集合容器，保留 100% 导出与子卡片组件名兼容。
   - **参谋答复区抽离（`components/advisor/AdvisorReplySection.tsx`）**：将 `Reply`、`SkillRadar`、`SkillGapSummary`、`DirectionPicker`、`LabCompareTray`、`AdvisorWelcomeSection`、`policyTarget`、`catalogTarget` 从 `ConversationalHubView.tsx` 抽离，并在原文件完整 re-export；`ConversationalHubView.tsx` 体积减少 287 行（871 → 584 行），直接导入出度由 21 降至 16。
   - **辅导员治理面板抽离（`components/counselor/CounselorGovernancePanels.tsx`）**：将前端演示门禁（`COUNSELOR_DEMO_PASSPHRASE`）、先修课卡点表、各校区科研证据缺口矩阵与数智学工隐私合规规范卡抽离为独立模块，`CounselorDashboardView.tsx` 聚焦主图表、护栏日报与 90 天复核清单（726 → 364 行，减幅 49.9%）。

---

## 五、历史架构演进记录（v18.0 → v21.0）

- **v18.0（循环根除与六层成型）**：一次性消除前端 8 条循环依赖与后端 3 处跨层依赖；拆分 `advisor.py`、`data_loader.py`、`recommender.py`、`routers/api.py`、`staticAdvisor.ts`、`staticDemo.ts`、`workspace.ts`、`HopeCornerModal.tsx`、`MascotRigCanvas.tsx`、`globals.css`，建立 `scripts/check_architecture.py` 自动化门禁。
- **v20.0（混合 RAG 与 Agent 状态机引入）**：新增 `L1_DATA` 的 `rag_store.py`、`L2_ENGINES` 的 `rag/hybrid_index.py` 与 `agent_tools/`、`L3_LLM` 的 `agent_runtime.py`、`L2_STATIC` 的 `staticAgentRuntime.ts` / `hybridRag.ts`、`L3_ADAPTER` 的 `agentClient.ts`。
- **v21.0（智能闭环与 8 处热点分层解耦终版）**：在零循环、零越层约束下完成 8 处大文件与高扇出热点拆解，新增 18 个高内聚子模块并纳入 `tests/test_architecture_boundaries.py` 永久层级断言保护。

---

## 六、自动化架构守护门禁命令

```bash
# 1. 全栈 6 层单向依赖与零环路检查
python scripts/check_architecture.py

# 2. 架构边界与新增子模块层级归属回归测试
python -m unittest tests/test_architecture_boundaries.py -v
```
