# 18. 东吴学途参谋 v22.0 真智能体架构蓝图与六层分层解耦规范

> **制定者**：Antigravity 项目总监  
> **执行主程**：OpenAI Codex CLI（`gpt-6.3-astra`，`model_reasoning_effort="xhigh"`）+ 总监复核兜底  
> **基线提交**：`8e2fc1b`（v21.1）  
> **目标版本**：`v22.0`（DeepSeek 原生 Tool-Use + SSE 流式对话 + 双源知识边界 + 可演进产物画布 + 极简 Agent 工作台）

---

## 一、第一性原理重构目标（解决 v21.1 跑偏根因）

v21.1 在底层知识库、安全脱敏与架构门禁上积累了扎实资产，但在核心智能体对话体验上出现了 4 个系统性跑偏：
1. **大模型被架空**：`reconcileStaticCalls()` 用硬编码正则覆盖规划；`groundingCritic` 对通用建议数字误杀触发整段回退离线模板；无本地检索命中时甚至直接拒绝调用大模型；两次串行非流式调用导致 10–18 秒白屏等待。
2. **多轮交互易断片**：靠正则切分话题动辄清空 `history`，且 assistant 历史被截断至 260 字，追问上下文缺失。
3. **任务交付与对话割裂**：6 类动作卡片脱离大模型由静态模板硬拼，无法根据多轮对话内容定制，也无法通过下一轮对话直接修订产物。
4. **产品界面过度堆砌**：主导航塞入 10 个页面及人生模拟器、辩论台、30 秒盲盒、旧版 6 步表单等非核心噪音，稀释了「智能体创新应用」主轴。

### v22.0 核心设计原则（对齐赛事 5 维评分 × 2 项硬性能力）
- **技术路径聚焦“精而不堆”**（对应文件“或”字原则）：打穿 **提示词设计 + 苏大校本知识库 RAG + 原生插件调用（Tool Use + Artifact Actions）+ 可观测有界 ReAct 工作流** 四条主干，不制造增加延迟的虚假多智能体。
- **双源分层知识边界（Dual-Source Grounding）**：
  - **校内硬事实（本地知识库精准查证）**：苏大 1,105 课题组、143 专业培养方案与先修学分、校内政策（保研/奖助/转专业/征兵/选调/校历）、227 研招目录（408）、175 竞赛白名单、235 长三角实习企业 → 由 DeepSeek 按需调用查证工具核实，附 `[E#]` 溯源，目录未收录时坦诚说明。
  - **通用学科与学业规划（充分释放 DeepSeek 自由度）**：前沿方向路线、学习方法、备考拆解、跨专业策略、套磁表达与面试准备 → 放手让 DeepSeek 发挥通用推理能力，**允许 0 工具直接秒级流式高质量作答**。
- **精准红线守门员（Surgical Redline Guardrail）**：彻底废除破坏性整段回退，仅对 5 条真实红线做外科手术式局部拦截/标注（PII 脱敏、零薪资拦截、未核实 `@suda.edu.cn` 邮箱替换、未核实 URL 清理、虚假保研/免修绝对承诺纠偏提示）。离线模板仅在断网/无密钥/额度耗尽/上游故障时兜底。
- **真正的多轮上下文 + 可演进产物工作台（Artifact Canvas）**：保留最近 12 轮完整对话上下文（单条 assistant 上限 2,400 字），支持最多 3 步有界 ReAct 循环；右侧可展开/收起的 **Artifact Canvas** 承载 3 类可由 Agent 创建、在多轮对话中持续修订（v1 → v2 → v3）并一键导出的真任务产物。
- **极简 Antigravity 风格工作台 + 保留「苏小吴桌宠」与 7 项校本知识库入口**：默认首屏直入纯粹的「东吴学途 Agent」双栏工作台（流式对话 + 折叠工具步骤胶囊 + 右侧任务画布），仅保留 `DongwuMascotPet` 陪伴桌宠；主导航保留「智能体工作台（东吴学途 Agent）」、「学业与能力探索（培养方案与学分计分表 / 岗位与课外自学能力 / 全校 29 学院课题组 / 竞赛分档与甘特作战图）」、「升学 · 体制 · 奖助政策（考研·保研·海外留学 / 考公·选调·当兵·党团 / 奖助学金·双创·书院）」及顶栏「辅导员脱敏看板」，从主导航与首屏移除人生模拟器、辩论台、30 秒盲盒与旧版 6 步表单噪音。

---

## 二、部署形态与统一协议设计（解释并解决双端割裂）

- **形态 A（公开零门槛演示）**：GitHub Pages 静态前端 + Cloudflare Workers / 云函数安全代理（`POST /v1/agent/chat`）转发至 DeepSeek API（密钥不出服务端），浏览器端静态知识库执行毫秒级本地 RAG 工具。
- **形态 B（校内私有 / 本地 Docker 复现）**：FastAPI 统一后端（`POST /api/v1/advisor/agent-stream`）直连 DeepSeek API（或经受控代理 / 校内私有模型），配合统一前端构建，并保留数智学工 CAS/SSO 与 RBAC 对接点。
- **解耦统一策略**：两种形态在前端 `L3_ADAPTER`（`agentStreamClient.ts`）之上收敛为**完全一致的流式事件契约 `AsyncIterable<AgentStreamEvent>`** 与**完全一致的原生工具 Schema + Artifact 数据模型**。UI 层（`L5_UI`）和状态层（`L4_STATE`）对底层运行形态完全无感。

---

## 三、严格六层单向依赖架构与分层解耦清单

> **硬性约束**：每次改动后必须通过 `python scripts/check_architecture.py`（**0 循环依赖、0 越层违规、0 L4/L5 绕过 L3 直连 L2**），且**严禁修改**受保护基线 `backend/app/llm/provider.py` 与 `frontend/public/data-chunks/bootstrap.json`。

### 3.1 后端六层 DAG（`backend/app/`：`L5 → L4 → L3 → L2 → L1 → L0`）

| 层级 | 模块路径 | 职责与解耦边界 | 允许依赖 |
|---|---|---|---|
| `L0_CORE` | `backend/app/core/agent_schemas.py`（扩展） | 新增 `AgentArtifact`、`AgentArtifactKind`（`weekly_plan \| outreach_email \| academic_checklist`）、`AgentStreamRequest`、`AgentStreamEvent`、`RedlineNotice`、`RedlineAudit` 契约 | 仅 `L0_CORE` |
| `L1_DATA` | 复用现有 `data/*`（只读零改动） | 143 专业、1,105 课题组、175 竞赛、227 研招、235 企业、政策与 RAG 向量索引 | `L0_CORE` |
| `L2_ENGINES` | `backend/app/engines/agent_tools/v22_tool_schemas.py`（新增） | 纯 OpenAI `tools` JSON Schema 定义（5 查证工具 + 3 产物工具），内部出度 0 | `L0_CORE` |
| `L2_ENGINES` | `backend/app/engines/agent_tools/redline_guardrail.py`（新增） | 精准红线守门员纯函数 `audit_redlines(text, evidence, guardrail)`：仅处理 5 条硬红线，永不整段销毁 LLM 正文 | `L0_CORE` |
| `L2_ENGINES` | `backend/app/engines/agent_tools/artifact_tools.py`（新增） | 执行 3 个可演进任务产物工具：`upsert_weekly_plan`（确定性分钟守恒校验）、`draft_outreach_email`（核对目录课题组与公开邮箱，禁自动外发）、`build_academic_checklist`（调用 `academic_graph` / `credits` 算真实学分先修缺口）；支持读取现有 artifact 做版本递增 `v+1` | `L0_CORE`, `L1_DATA`, `L2_ENGINES`（同层无环） |
| `L2_ENGINES` | `backend/app/engines/agent_tools/v22_tool_dispatcher.py`（新增） | 将 5 个 v22 查证工具映射到现有 `ToolRegistry` 并统一打包 `EvidenceItem`（保留 `[E#]` 与 `match_level`），以及分发 3 个产物工具 | `L0_CORE`, `L1_DATA`, `L2_ENGINES` |
| `L3_LLM` | `backend/app/llm/agent_prompts_v22.py`（新增） | 双源分层系统提示词（校内硬事实查证优先 + 通用学科自由推理 + 主动调用产物工具创建/修改画布 + 零薪资/零编造底线） | `L0_CORE` |
| `L3_LLM` | `backend/app/llm/deepseek_stream_client.py`（新增） | 面向 DeepSeek OpenAI-compatible `/chat/completions` 与云代理 `/v1/agent/chat` 的原生 SSE 流式客户端，支持增量解析 `delta.content` 与 `delta.tool_calls`、出站 PII 过滤与超时控制 | `L0_CORE`, `L3_LLM` |
| `L3_LLM` | `backend/app/llm/react_runtime.py`（新增） | 有界 ReAct 循环（最多 3 轮 Tool Calling），实时产出 `AgentStreamEvent`；流结束后运行 `audit_redlines`；仅在断网/无密钥/上游异常时回退离线检索摘要 | `L0_CORE`, `L1_DATA`, `L2_ENGINES`, `L3_LLM` |
| `L4_ROUTERS` | `backend/app/routers/advisor.py`（扩展） | 新增 `POST /api/v1/advisor/agent-stream`（`StreamingResponse(media_type="text/event-stream")`），100% 保留原有 `/agent-turn`、`agent-status`、`major-guide`、`chat`、`interview` | `L0..L3` |
| `L5_BOOTSTRAP` | `backend/app/main.py`（微调） | 在 `lifespan` 中挂载 `app.state.react_runtime`（复用 `settings`、`store`、`guardrail`、`agent_runtime`） | `L0..L4` |

### 3.2 云端安全代理层（`deploy/llm-proxy/`，独立零第三方依赖包）

- 修改 `deploy/llm-proxy/agent_proxy_core.mjs`（并更新 `deploy/llm-proxy/node-adapter.mjs`）：
  1. **100% 保留** `/health`、`/v1/agent/plan`、`/v1/agent/synthesize` 原有行为与所有安全检验（保证 `tests/test_v20_phase4_proxy.py` 与 `tests/test_v21_p0_core.py` 全绿）。
  2. **新增 `POST /v1/agent/chat`**：
     - 同样受 Origin 白名单、每分钟 IP 限流、共享/本地日预算熔断、128 KiB 请求体上限保护；
     - 校验入参 `{ messages, tools, student_context, artifacts, stream, model }`：
       - `messages` 最多 24 条，严格仅允许 `user` / `assistant` / `tool` 角色（**彻底丢弃客户端任何 `system` 角色**，防 Prompt Injection）；所有字符串经 `sanitizeText`（PII + 零薪资）递归清洗；
       - `tools` 仅允许白名单内的 8 个 v22 工具名（`search_suda_labs`、`query_major_plan`、`lookup_suda_policies`、`search_competitions_and_grad`、`search_career_and_companies`、`upsert_weekly_plan`、`draft_outreach_email`、`build_academic_checklist`）；
       - 由服务端强制在 `messages[0]` 注入受保护的 **v22 SooPath System Prompt**（含 `student_context` 与当前 `artifacts` 摘要）；
     - 转发至 `endpoint(env.LLM_BASE_URL, "/chat/completions")`，默认模型支持 `deepseek-chat` / `DeepSeek-v4.1-flash-1017` 等白名单模型，超时放宽为 `45000ms`（流式模式下避免长回答被误杀）；
     - **`stream: true` 时**：返回 `Content-Type: text/event-stream; charset=utf-8` 流式响应，逐 SSE 事件清洗 `delta.content` 中的 PII/零薪资（带简单跨 chunk 缓冲或行级清洗），原样转发 `delta.tool_calls`、`finish_reason` 与 `[DONE]`；
     - **`stream: false` 时**：返回清洗后的标准 `{ message: { role, content, tool_calls }, finish_reason, model }` JSON。
  3. 升级 `deploy/llm-proxy/node-adapter.mjs` 的 `nodeHandler`：当响应 `Content-Type` 包含 `text/event-stream` 且存在 `response.body` 时，采用流式 `for await (const chunk of response.body)` 边收边写并 `res.flushHeaders?.()`，而非 `await response.text()` 缓冲阻塞。
  4. 改动后必须运行 `node deploy/llm-proxy/build.mjs` 重新同步 `cloudflare-worker.js`、`aliyun-fc/.bundle/`、`tencent-scf/.bundle/`。

### 3.3 前端六层 DAG（`frontend/src/`：`L5 → L4 → L3 → L2 → L1 → L0`）

| 层级 | 模块路径 | 职责与解耦边界 | 严禁依赖 |
|---|---|---|---|
| `L0_TYPES` | `frontend/src/types/agentStream.ts`（新增） | 定义 `AgentStreamEvent`、`AgentArtifact`（`weekly_plan \| outreach_email \| academic_checklist` 含 `version`、`history`）、`AgentChatTurn`、`AgentToolStep`、`RedlineNotice`、`AgentChatRequest` | 任何上层 |
| `L1_CORE` | `frontend/src/lib/core/toolSchemas.ts`（新增） | 8 个 v22 原生 OpenAI `tools` JSON Schema（与后端 `v22_tool_schemas.py` 严格一致） | `L2..L5` |
| `L1_CORE` | `frontend/src/lib/core/redlineGuardrail.ts`（新增） | 精准红线守门员纯函数 `auditRedlines(text, evidence)`（5 条硬红线局部修正/提示，永不销毁正文） | `L2..L5` |
| `L1_CORE` | `frontend/src/lib/core/artifactStore.ts`（新增） | 纯函数：校验/归一化 3 类 Artifact、分钟守恒校算、生成周计划 Markdown / `.ics` 日历、版本栈 `pushArtifactVersion`、`localStorage` 持久化键与安全序列化 | `L2..L5` |
| `L2_STATIC` | `frontend/src/lib/static/staticToolExecutor.ts`（新增） | 浏览器端执行 5 个查证工具（复用现有 `hybridRag.ts` / `chunks.ts` / `academicAndPlannerApi.ts`）与 3 个 Artifact 工具（返回带 `[E#]` 的真实证据与更新后的 `AgentArtifact`） | `L3..L5` |
| `L2_STATIC` | `frontend/src/lib/static/reactAgentLoop.ts`（新增） | 浏览器端有界 ReAct 引擎（最多 3 轮 Tool Calling）：接收注入的 `chatStreamFn` 回调（由 L3 注入，严禁 L2 反向依赖 L3！），执行 `LLM stream -> tool_calls -> staticToolExecutor -> next LLM stream -> redlineGuardrail`，无远程可用时走优雅离线检索兜底 | `L3..L5`（通过依赖反转回调接收传输层！） |
| `L3_ADAPTER` | `frontend/src/lib/adapter/agentStreamClient.ts`（新增） | **唯一流式适配入口**：① 后端在线且托管时直接消费 `POST /api/v1/advisor/agent-stream` SSE；② 静态 Pages + 云代理模式调用 `POST {proxy}/v1/agent/chat` SSE + 驱动 `reactAgentLoop`；③ 自定义 Direct DeepSeek API 模式直连 `{baseUrl}/chat/completions`（带原生 `tools` + `stream: true`）+ 驱动 `reactAgentLoop`；④ 离线模式走本地兜底 | `L4..L5` |
| `L3_ADAPTER` | `frontend/src/lib/api.ts`（扩展） | 暴露 `api.agentStream(req, signal)` 给 `L4_STATE` / `L5_UI` | `L4..L5` |
| `L4_STATE` | `frontend/src/lib/state/useAgentSession.ts`（新增） | 管理对话消息列表、实时流式 delta 拼接、工具调用时间线、12 轮记忆上下文、Artifact Canvas 当前产物与版本历史、取消请求（AbortController）与重试 | `L2_STATIC`, `L5_UI` |
| `L5_UI` | `frontend/src/components/agent/AgentChatWorkbench.tsx`（新增） | **Antigravity 风格主对话工作台**：极简 1 行学籍定位条（年级+专业）+ 精简状态胶囊 + 干净空态起手提问 + 实时流式 Markdown 渲染 + 内联 `[E#]` 溯源角标 + 底部智能追问建议 + 高效多行输入框（Enter 发送、停止生成按钮） | `L2_STATIC` |
| `L5_UI` | `frontend/src/components/agent/ToolStepTimeline.tsx`（新增） | Antigravity 风格可折叠工具调用轨迹胶囊（实时显示“正在查阅苏大课题组…” → “✓ 查阅课题组 · 命中 4 项 (95ms)” / “✓ 已更新右侧周计划 v2”，展开可看参数与命中证据） | `L2_STATIC` |
| `L5_UI` | `frontend/src/components/agent/ArtifactCanvasPanel.tsx`（新增） | 右侧可展开/收起的**可演进任务交付画布**：Tab 切换当前会话产生的周计划（勾选完成、导出 `.md` / `.ics`、一键对话重排）、导师套磁信（直接编辑、一键复制、快捷微调按钮“语气更谦虚/突出项目经历”）、培养方案学分核对单（勾选已修课实时重算、直达课程图谱）；支持版本历史切换 `v1 / v2 / v3` | `L2_STATIC` |
| `L5_UI` | `frontend/src/components/agent/AgentWorkspaceShell.tsx`（新增，由 `app/page.tsx` 挂载） | 主导航收敛为 3 组 8 项：① **智能体工作台**（东吴学途 Agent，默认首屏）；② **学业与能力探索**（培养方案与学分计分表 / 岗位与课外自学能力 / 全校 29 学院课题组 / 竞赛分档与甘特作战图）；③ **升学 · 体制 · 奖助政策**（考研·保研·海外留学 / 考公·选调·当兵·党团 / 奖助学金·双创·书院）；顶栏保留 **苏小吴桌宠（`DongwuMascotPet`）** 与 **辅导员脱敏看板**，彻底移除人生模拟器、辩论台、30 秒盲盒与旧版 6 步表单噪音 | `L2_STATIC` |

---

## 四、工具契约清单（OpenAI Native `tools`，前后端 100% 一致）

### 4.1 校本知识库查证工具（5 个，只读免确认）
1. `search_suda_labs`：`{ query: string, campus?: "未来校区"|"天赐庄校区"|"独墅湖校区"|"阳澄湖校区", college?: string, top_k?: number, expanded_queries?: string[] }`
2. `query_major_plan`：`{ major_id?: string, major_query?: string, target_transfer_major_id?: string, current_semester?: number }`
3. `lookup_suda_policies`：`{ query: string, month?: number, grade?: number }`（统一覆盖校内政策条款、保研/奖助/征兵/选调与校园日历）
4. `search_competitions_and_grad`：`{ scope: "competition"|"grad"|"both", query: string, tier?: "T0"|"T1"|"T2"|"T3", uses_408?: boolean, top_k?: number }`
5. `search_career_and_companies`：`{ scope: "outlet"|"company"|"both", query: string, city?: string, top_k?: number }`

### 4.2 可演进任务交付工具（3 个，实时更新右侧 Artifact Canvas）
1. `upsert_weekly_plan`：`{ title: string, weekly_hours: number, focus_summary: string, tasks: Array<{ title: string, category: string, minutes: number, day_hint?: string, deliverable: string, evidence_id?: string }>, revision_note?: string }`
   - 确定性内核自动校验：整数分钟守恒（`sum(minutes) == weekly_hours * 60`，偏差自动按比例校准）、PII/零薪资清洗，版本自动 `+1`。
2. `draft_outreach_email`：`{ lab_id?: string, advisor_name: string, lab_name: string, subject: string, body: string, prep_checklist: string[], revision_note?: string }`
   - 确定性内核自动校验：若 `lab_id` 或 `advisor_name` 命中本轮目录则自动带入已核实的学院公开工作邮箱（否则标记「请以学院官网公开邮箱为准」），严禁自动外发，版本自动 `+1`。
3. `build_academic_checklist`：`{ major_id?: string, target_transfer_major_id?: string, current_semester?: number, advisor_notes: string, priority_actions: string[], revision_note?: string }`
   - 确定性内核自动调学分与先修 DAG 引擎计算真实已修/待修学分、锁死先修链、转专业补修差额，并与 DeepSeek 的 `advisor_notes` / `priority_actions` 合并交付，版本自动 `+1`。

---

## 五、分波次施工与门禁验收标准

### 波次 1（云代理 + 后端 ReAct 流式引擎 + 红线守门员 + 测试）
- 实现范围：`deploy/llm-proxy/{agent_proxy_core.mjs,node-adapter.mjs}` + `build.mjs` 重打包 + `backend/app/` v22 新增/扩展模块 + `tests/test_v22_true_agent.py`。
- 必过验收：
  1. `python -m unittest discover -s tests -p "test_*.py" -v` 全绿（含新旧测试，0 回归）；
  2. `python scripts/check_architecture.py` 输出 `0 circular dependencies, 0 layer boundary violations`；
  3. `python scripts/security_scan.py` 与 `python scripts/validate_data.py` 0 错误；
  4. `git diff --stat -- backend/app/llm/provider.py frontend/public/data-chunks/bootstrap.json` 必须为空。

### 波次 2（前端流式 Agent 内核 + Antigravity 双栏工作台 + 产品瘦身）
- 实现范围：`frontend/src/` v22 新增/重构模块（严格遵循 `L0 → L5` 单向依赖，严禁 L4/L5 直连 L2）+ 前端流式与画布单元测试。
- 必过验收：
  1. `npm --prefix frontend run typecheck` 0 错误；
  2. `npm --prefix frontend run build`（及 `STATIC_EXPORT=1`）成功构建且 First Load JS 维持轻量化（≤ 230 kB）；
  3. `python scripts/check_architecture.py` 0 环 0 越层；
  4. `python -m unittest discover -s tests -p "test_*.py" -v` 全绿；
  5. 真实逻辑核验：无本地命中时仍可正常走 DeepSeek 自由流式作答；包含常规学习时长数字时不被红线守门员误杀回退；多轮追问可连续修订右侧 Artifact Canvas 的周计划 / 套磁信 / 学分核对单并递增版本号；主导航仅保留 Agent 工作台、校内可信资料库、辅导员脱敏看板与苏小吴桌宠。
