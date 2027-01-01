# 17. 东吴学途参谋（v25.0 分层解耦终版）依赖梳理与分层架构地图

本文档记录东吴学途参谋（SooPath Advisor）截至 **v25.0（Wave 5A–5D 终验版）** 的完整全栈依赖层级关系、真实编译器 AST 依赖度量、核心热点手术刀式解耦实测对比与自动化回归门禁。

> **双 AST 自动化守护**：[scripts/check_architecture.py](../scripts/check_architecture.py) 通过 Python `ast` + [scripts/extract_ts_imports.mjs](../scripts/extract_ts_imports.mjs)（调用 `frontend/node_modules/typescript` 真实 TypeScript 编译器 AST，零新增依赖）执行全栈依赖图校验，配合 [tests/test_architecture_boundaries.py](../tests/test_architecture_boundaries.py) 永久锁定 **0 循环依赖、0 跨层违规、0 `L4/L5 → L2_STATIC` 旁路（含动态 `import()` 与 type-only 导入）、0 `L0_TYPES → L1_CORE` 反向依赖、0 未解析内部导入**，以及 6 大核心热点的行数与扇出回归预算。

---

## 一、全栈架构演进健康度总览（`v21.0 → v24.0 → v25.0` 真实 AST 实测）

| 指标维度 | v21.0 分层解耦终版 | v24.0 基线（`05e11ed`） | v25.0 Wave 5D 终验版 | 演进与校验说明 |
| --- | --- | --- | --- | --- |
| 后端模块数（Python AST） | 62 modules | 73 modules | **75 modules** | +2 高内聚子模块（`memory_guardrail`、`react_helpers`） |
| 后端内部依赖边 | 187 edges | 223 edges | **233 edges** | 严格单向 6 层 DAG，`react_runtime` 出度由 13 降至 **9** |
| 后端循环依赖 / 越层违规 | 0 / 0 | 0 / 0 | **0 / 0** | `L5_BOOTSTRAP → L0_CORE` 零逆向、零环路 |
| 前端模块数 | 117 modules | 155 modules | **185 modules** | v25 新增 30 个受控子模块（覆盖 L0–L5 全部六层） |
| 前端内部依赖边（旧正则） | 466 edges | 641 edges | *已退役* | 旧正则漏计动态 `import()` 与内联 `ImportTypeNode` |
| 前端内部依赖边（**真实 TS AST**） | — | **673 edges**（+32 条隐蔽边） | **819 edges** | 覆盖 `ImportDeclaration` / `ExportDeclaration` / `ImportTypeNode` / `import()` / `require()` |
| 前端循环 / 越层 / 旁路 / 未解析 | 0 / 0 / 0 / — | 0 / 0 / 0 / 0 | **0 / 0 / 0 / 0** | `L4/L5 ↛ L2_STATIC`、`L0_TYPES ↛ L1_CORE` 100% 强制拦截 |
| 受保护基线 Diff | 0 diff | 0 diff | **0 diff** | `backend/app/llm/provider.py` 与 `frontend/public/data-chunks/bootstrap.json` 零改动 |

### v25.0 各层模块规模与最大出度（`check_architecture.py` 实测）

| 后端层级 | 模块数 | 最大出度 | 前端层级 | 模块数 | 最大出度（真实 TS AST） |
| --- | ---: | ---: | --- | ---: | ---: |
| `L0_CORE` | 11 | 2 | `L0_TYPES` | 9 | 4 |
| `L1_DATA` | 7 | 6 | `L1_CORE` | 45 | 7 |
| `L2_ENGINES` | 35 | 10 | `L2_STATIC` | 22 | 11 |
| `L3_LLM` | 12 | 13 | `L3_ADAPTER` | 8 | 12 |
| `L4_ROUTERS` | 9 | 8 | `L4_STATE` | 11 | 12 |
| `L5_BOOTSTRAP` | 1 | 9 | `L5_UI` | 90 | 26（旧 `WorkspaceShell`；主入口 `AgentWorkspaceShell` 已降至 **13**） |

---

## 二、v25.0（Wave 5D）6 大核心热点重构前后实测对比表

| # | 端 / 层级 | 热点入口文件 | v24.0 基线（`05e11ed`） | v25.0 重构后（真实 AST） | 体积 / 出度变化 | 自动化门禁预算 | 拆出的高内聚子模块（均零逆向依赖） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Backend `L3_LLM` | `backend/app/llm/react_runtime.py` | 296 行 / 出度 13 | **257 行 / 出度 9** | **-13.2% 行 / -30.8% 出度** | ≤ 260 行 / ≤ 9 | `app.llm.react_helpers`（194 行，出度 5，L3）、`app.engines.agent_tools.memory_guardrail`（87 行，出度 4，L2） |
| 2 | Frontend `L5_UI` | `frontend/src/components/agent/AgentChatWorkbench.tsx` | 613 行 / AST 出度 22 | **262 行 / AST 出度 10** | **-57.3% 行 / -54.5% 出度** | ≤ 280 行 / ≤ 12 | `AgentEngineModal`（200 行，出度 7）、`AgentMessageTurns`（307 行，出度 13）、`AgentComposerBar`（204 行，出度 6）、`AgentMemoryDrawer`（376 行，出度 5）、`EvidenceCitationPopover`（224 行，出度 4）、`agentUiTypes`（157 行，出度 4） |
| 3 | Frontend `L5_UI` | `frontend/src/components/agent/ArtifactCanvasPanel.tsx` | 377 行 / AST 出度 10 | **168 行 / AST 出度 9** | **-55.4% 行 / -10.0% 出度** | ≤ 180 行 / ≤ 10 | `canvases/WeeklyPlanCanvas`（132 行，出度 4）、`canvases/OutreachCanvas`（98 行，出度 2）、`canvases/AcademicChecklistCanvas`（131 行，出度 3）、`canvases/GpaDiagnosticCanvas`（249 行，出度 5） |
| 4 | Frontend `L4_STATE` | `frontend/src/lib/state/useAgentSession.ts` | 709 行 / AST 出度 9 | **304 行 / AST 出度 12** | **-57.1% 行 / 受控装配** | ≤ 360 行 / ≤ 12 | `L1_CORE`：`agentStreamReducer`（148 行，出度 4）、`agentEventValidation`（172 行，出度 5）；`L4_STATE`：`useAgentPersistence`（191 行，出度 5）、`useAgentMemory`（174 行，出度 5）、`useArtifactActions`（161 行，出度 6） |
| 5 | Frontend `L2_STATIC` | `frontend/src/lib/static/staticToolExecutor.ts` | 331 行 / AST 出度 14 | **75 行 / AST 出度 5** | **-77.3% 行 / -64.3% 出度** | ≤ 180 行 / ≤ 8 | `staticReadTools`（151 行，出度 9）、`staticArtifactTools`（171 行，出度 9） |
| 6 | Frontend `L5_UI` | `frontend/src/components/agent/AgentWorkspaceShell.tsx` | 426 行 / AST 出度 24（Wave 5B 后 454 行 / 出度 25） | **289 行 / AST 出度 13** | **-36.3% 行 / -48.0% 出度**（较 Wave 5B 峰值） | ≤ 300 行 / ≤ 16 | `AgentLibraryStage`（137 行，出度 11，承载 7 大知识库视图 + 辅导员脱敏看板）、`AgentShellOverlays`（157 行，出度 10，承载离线降级横幅、桌宠、秒搜、透明舱与数据纠错弹窗） |

> **审慎解耦说明（`AgentMessageTurns.tsx`）**：经实测核验，`AgentMessageTurns.tsx`（307 行，AST 出度 13）中 `Reply` 本身依赖 `DongwuSeal`、`GuardCard` 及 10 个对话子组件；单纯抽离 `WelcomeEmptyState` + `GuardCard` 仅移除 `crisisGuardrail`（-1）却新增对新文件的依赖（+1），AST 出度仍为 13 而无法自然降至 ≤ 11。按 ADR-08 禁止人为碎片化与万能 barrel 的原则，保留 `AgentMessageTurns.tsx` 内聚完整，避免无收益拆分。

---

## 三、后端六层单向依赖架构（Backend `backend/app/`，75 模块 / 233 条边）

依赖约束：**高层只能依赖低层或同层无环模块，严禁反向依赖与循环依赖（`L5 → L4 → L3 → L2 → L1 → L0`）**。

```mermaid
flowchart TD
    L5["L5_BOOTSTRAP (1)\nmain.py (422 全局脱敏与中间件装配)"]
    L4["L4_ROUTERS (9)\nrouters/{api,deps,auth,academic,catalog,advisor,planner,feedback}"]
    L3["L3_LLM (12)\nreact_runtime.py · react_helpers.py · multi_agent_orchestrator.py\ndeepseek_stream_client.py · agent_prompts_v22.py\nagent_runtime.py · turn_orchestration.py · agent_prompts.py\nmodel_client.py · provider.py (受保护) · guardrail.py"]
    L2["L2_ENGINES (35)\nagent_tools/{v22_tool_dispatcher,v22_tool_schemas,artifact_tools,gpa_eligibility}\nagent_tools/{memory_guardrail,redline_guardrail,crisis_guardrail,followup_builder}\nagent_tools/{registry,tool_descriptors,action_builder,fallback_router,grounding_critic}\nagent_tools/actions/{plan_academic,outreach_calendar,shortcuts}\nadvisor/{dynamic_guide,policy_index,interview_options,chat_engine,interview_engine}\nrag/hybrid_index · counselor_insights · academic_graph · catalog_query · planner · recommender"]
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

### 后端 v25.0 关键分层边界（ADR-01 ～ ADR-03 / ADR-08）
- **`L0_CORE`（11 模块）**：`core/agent_schemas.py` 定义严格 `MemoryFactInput`（独立 `extra="forbid"`）、`stream_protocol: "v24" | "v25"` 与 `plan_step` 契约，**绝不反向导入 `L2_ENGINES`** 清洗器。
- **`L2_ENGINES`（35 模块）**：
  - 新增 `agent_tools/memory_guardrail.py`（87 行，出度 4）：集中执行长期记忆的 Unicode NFKC 规范化、隐形字符拦截、PII/薪资检测与封闭事实语法核验，含敏感信息整条拒收。
  - `agent_tools/v22_tool_dispatcher.py` 拆出纯只读 `lookup_bundle()` 与单写者 `commit_bundle()`，彻底消除并发 Scout 下的证据池竞态；`rag/hybrid_index.py` 使用只读 `.get()` 避免 `defaultdict` 写入副作用。
- **`L3_LLM`（12 模块）**：
  - 新增 `llm/react_helpers.py`（194 行，出度 5）：承接请求清洗准备、工具调用批解析、`SentenceBuffer` 句子缓冲、单轮安全增量过滤、终态红线审校与 `plan_step` 构造，**严禁反向导入 `react_runtime`**。
  - `llm/react_runtime.py` 收敛至 **257 行、出度 9**，聚焦有界 ReAct（≤3 轮工具 + 1 轮汇总）、`plan_step` 生命周期事件、`L3/L2` 危机抢占、澄清中断与深度协同三角色流式编排。
  - `llm/multi_agent_orchestrator.py` 实现三阶段并行 `async_scout()`（有界并发 ≤4、3 秒软预算、按原始 `job.index` 确定性归并 `[E1..En]`）并保留同步 `scout()` 兼容包装。
  - `llm/deepseek_stream_client.py` 修复工具 ID 分片拼接、EOF 无终结包禁执行工具及 `content_filter` / `length` 终止语义，单轮内安全维持上游 `reasoning_content` 且绝不透传至公网 SSE。
  - `llm/provider.py`（受保护基线）：零改动。

---

## 四、前端六层单向依赖架构（Frontend `frontend/src/`，185 模块 / 819 条真实 AST 边）

依赖约束：**严格遵循 `L5_UI → L4_STATE / L3_ADAPTER → L2_STATIC → L1_CORE → L0_TYPES`；严禁任何循环依赖、严禁 `L0_TYPES → L1_CORE`、严禁 `L4_STATE` 或 `L5_UI` 绕过 `L3_ADAPTER`（`lib/api` / `lib/adapter/*`）直接导入 `L2_STATIC`（涵盖静态、type-only、`ImportTypeNode`、动态 `import()` 与 `require()` 全部语法）**。

```mermaid
flowchart TD
    F5["L5_UI (90)\napp/{layout,page} · components/agent/{AgentWorkspaceShell,AgentLibraryStage,AgentShellOverlays}\ncomponents/agent/{AgentChatWorkbench,AgentEngineModal,AgentMessageTurns,AgentComposerBar}\ncomponents/agent/{AgentMemoryDrawer,AgentTransparencyModal,EvidenceCitationPopover,AgentMarkdown}\ncomponents/agent/{ToolStepTimeline,ArtifactCanvasPanel,ArtifactDiffView,DecisionMatrixPanel,RightSnapshotPanel}\ncomponents/agent/canvases/{WeeklyPlanCanvas,OutreachCanvas,AcademicChecklistCanvas,GpaDiagnosticCanvas}\ncomponents/advisor/* · components/counselor/* · components/hope/* · components/mascot/*"]
    F4["L4_STATE (11)\nlib/state/{useAgentSession,useAgentPersistence,useAgentMemory,useArtifactActions}\nlib/state/{errors,storage,useRemote,hooks,weeklyPlan,useExploreTour} · lib/workspace.ts"]
    F3["L3_ADAPTER (8)\nlib/api.ts · lib/llmClient.ts\nlib/adapter/{agentClient,agentStreamClient,agentSseTransport,nativeCompletionClient,apiBase,backendFallback}"]
    F2["L2_STATIC (22)\nlib/static/{staticToolExecutor,staticReadTools,staticArtifactTools,reactAgentLoop,completionTypes,criticReview}\nlib/static/{staticAgentRuntime,staticTurnHelpers,hybridRag,ragChunks,turnContext,dynamicGuide}\nlib/static/{chunks,catalogApi,academicAndPlannerApi,advisorPolicy,advisorDirections,advisorChat,advisorInterview}\nlib/{staticDemo,staticAdvisor,staticAuth}"]
    F1["L1_CORE (45)\nlib/core/{longTermMemory,agentStreamReducer,agentEventValidation,agentAuditExport,artifactCheckpoint}\nlib/core/{artifactDiff,artifactStore,citationSafety,calendarTaskRouting,sessionMemory,toolSchemas}\nlib/core/{redlineGuardrail,crisisGuardrail,gpaEligibility,localAttachmentParser,profileConstants}\nlib/core/actions/{planMath,validators,builders} · lib/{academicCredits,matching,privacy,...}"]
    F0["L0_TYPES (9)\ntypes/{agentStream,agentMemory,agentPlan,agentAudit,agent,api,catalog,advisorCatalog,navigation}"]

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

### 前端 v25.0 分层解耦要点（ADR-04 ～ ADR-08）
1. **`L0_TYPES`（9 模块）**：新增 `types/agentMemory.ts`、`types/agentPlan.ts`、`types/agentAudit.ts`，与 `types/agentStream.ts` 共同冻结跨层类型契约，严禁依赖 `L1_CORE`。
2. **`L1_CORE`（45 模块）**：新增 7 个无副作用纯函数内核——`longTermMemory.ts`（封闭事实语法与脱敏验证）、`agentStreamReducer.ts`（纯流式状态机归约，零 React/DOM/网络依赖）、`agentEventValidation.ts`（运行时事件校验与 v24 兼容规范化）、`agentAuditExport.ts`（封闭 `SanitizedAuditV1` 零 PII 导出）、`artifactCheckpoint.ts`（历史版本非破坏性恢复校验）、`citationSafety.ts`（本轮证据解析与官方域名安全链接判定）、`calendarTaskRouting.ts`（校历红线到 `/Skill` 与原子任务映射）。
3. **`L2_STATIC`（22 模块）**：将 `staticToolExecutor.ts`（331 行 / 出度 14）拆分为 `staticReadTools.ts`（151 行，只读查证与顺序证据归并）与 `staticArtifactTools.ts`（171 行，5 类产物生成与收件人核验）；主调度器收敛为 **75 行 / 出度 5**，两个子模块均通过窄接口注入上下文、严禁反向导入 `staticToolExecutor`。
4. **`L3_ADAPTER`（8 模块）**：拆出 `agentSseTransport.ts`（70 行，出度 0，纯 SSE 帧解析与缓冲）与 `nativeCompletionClient.ts`（145 行，出度 7，原生直连/代理/本地模型流式适配与容量裁剪），`agentStreamClient.ts` 收敛为 82 行清晰传输编排层，以 `hasCommittedOutput || hasReportedError` 防止已输出或服务端显式报错后误回退。
5. **`L4_STATE`（11 模块）**：将 `useAgentSession.ts`（709 行）按状态所有权拆分为 `useAgentPersistence.ts`（191 行，会话持久化、分支备份与存储错误）、`useAgentMemory.ts`（174 行，长期记忆管理与跨标签页同步）、`useArtifactActions.ts`（161 行，画布编辑、版本恢复与 `restored_snapshot` 防覆盖重算）；主 Hook 收敛至 **304 行 / 出度 12**，统一维护 `StreamIdentity(sessionId, assistantTurnId, epoch)` 防迟到事件污染。
6. **`L5_UI`（90 模块）**：
   - **`AgentWorkspaceShell.tsx`（454 行 / 出度 25 → 289 行 / 出度 13）**：拆出 `AgentLibraryStage.tsx`（137 行，承载 7 大动态知识库视图与辅导员脱敏看板）与 `AgentShellOverlays.tsx`（157 行，承载 `BackendFallbackBanner`、`DongwuMascotPet`、`CommandSearchModal`、`AgentTransparencyModal` 与 `DataCorrectionModal`），完整保留 `AgentWorkspaceShell` 命名导出与所有键盘/布局契约。
   - **`AgentChatWorkbench.tsx`（613 行 / 出度 22 → 262 行 / 出度 10）**：拆出 `AgentEngineModal`、`AgentMessageTurns`、`AgentComposerBar`、`AgentMemoryDrawer`、`EvidenceCitationPopover` 与同层共享类型 `agentUiTypes`。
   - **`ArtifactCanvasPanel.tsx`（377 行 / 出度 10 → 168 行 / 出度 9）**：拆出 `canvases/{WeeklyPlanCanvas,OutreachCanvas,AcademicChecklistCanvas,GpaDiagnosticCanvas}.tsx`，主面板收敛为版本切换、任意两版 Diff、历史快照恢复与分发壳。

---

## 五、历史架构演进记录（`v18.0 → v25.0`）

- **v18.0（循环根除与六层成型）**：一次性消除前端 8 条循环依赖与后端 3 处跨层依赖，建立 `scripts/check_architecture.py` 自动化门禁。
- **v20.0（混合 RAG 与 Agent 状态机引入）**：新增 `rag_store.py`、`rag/hybrid_index.py`、`agent_tools/`、`agent_runtime.py`、`staticAgentRuntime.ts`、`hybridRag.ts`、`agentClient.ts`。
- **v21.0（智能闭环与 8 处热点分层解耦）**：拆解 `action_builder.py`、`registry.py`、`agent_runtime.py`、`actionProposals.ts`、`staticAgentRuntime.ts`、`ActionArtifactCards.tsx`、`ConversationalHubView.tsx`、`CounselorDashboardView.tsx`（后端 62 模块 / 187 边，前端 117 模块 / 466 边）。
- **v24.0（11 工具原生 ReAct 与三角色深度协同）**：引入 `react_runtime.py`、`v22_tool_dispatcher.py`、`multi_agent_orchestrator.py`、`AgentWorkspaceShell.tsx`、`AgentChatWorkbench.tsx`、`ArtifactCanvasPanel.tsx`、`useAgentSession.ts`、`staticToolExecutor.ts`（后端 73 模块 / 223 边，前端 155 模块 / 673 条真实 TS AST 边）。
- **v25.0（真实 TS AST 门禁 + 6 大热点解耦 + 完整大赛能力闭环）**：将架构校验升级为真实 TypeScript AST 提取器（`scripts/extract_ts_imports.mjs`），在 0 环、0 越层、0 旁路、0 未解析导入约束下完成 6 大核心热点手术刀拆解，并写入 `tests/test_architecture_boundaries.py` 永久行数与扇出回归守护（后端 75 模块 / 233 边，前端 185 模块 / 819 条真实 TS AST 边）。

---

## 六、自动化架构守护与终验门禁命令

```powershell
# 1. 全栈 6 层单向依赖、真实 TS AST 与热点扇出检查（Node/TypeScript 缺失时显式报错）
.\.venv\Scripts\python.exe scripts/check_architecture.py

# 2. 架构边界、子模块归属、零逆向导入、热点预算与 AST 违规拦截回归测试
.\.venv\Scripts\python.exe -m unittest tests.test_architecture_boundaries -v

# 3. 前端 TypeScript 严格类型检查
npm --prefix frontend run typecheck

# 4. 校本数据完整性与安全红线扫描
.\.venv\Scripts\python.exe scripts/validate_data.py
.\.venv\Scripts\python.exe scripts/security_scan.py

# 5. 受保护基线零改动核验
git diff --exit-code -- backend/app/llm/provider.py frontend/public/data-chunks/bootstrap.json
```
