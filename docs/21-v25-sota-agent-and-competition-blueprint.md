# 21. 东吴学途参谋 v25.0 第一性原理深度优化与大赛能力 100% 展现蓝图

> **制定者**：Antigravity 项目总监（第一性原理深度审计）  
> **架构精修**：OpenAI Codex CLI（`gpt-6.3-astra`, `--effort high`）独立批评与 ADR 定稿  
> **代码实现与审查**：OpenAI Codex CLI（`gpt-6.3-astra`, `--effort xhigh`），若额度耗尽则由 `Gemini Neon (XHigh)` 子代理无缝接力完成编码、审查、修复与分层解耦  
> **工程基线**：v24.0 + 阿里云 ECS 生产部署版（commit `05e11ed`，320 项测试全绿，后端 73 模块/223 边/0 环，前端 155 模块/641 边/0 环）  
> **大赛对齐**：苏州大学学生校园人工智能应用大赛（学字﹝2026﹞88号）· 赛道一「智能体创新应用」· 选题二「学业发展支持」

---

## 一、第一性原理深度反思：从「功能齐全」到「100% 可感知的一线智能体」

在写任何一行新代码前，先用第一性原理做一次毫不留情的剥离与审视：

### 1.1 现网 v24.0 的真实处境：强引擎、弱显性、局部缺闭环
v24.0 已经具备了极强的底座：DeepSeek 真流式 ReAct + 11 个原生工具 + 61 份校本 JSON / 2,695 条 RAG 文档 + 8 大 `/技能` + `@实体引用` + 浏览器端零外泄成绩单解析 + 5 类可演进画布 + 三角色深度协同 + 阿里云 ECS 公网部署。

但站在 **评委 3–5 分钟实测视角** 与 **2026–2027 一线商业 Agent（ChatGPT、Claude、Cursor/Trae、Manus、Perplexity、Antigravity）** 对标，仍存在 **6 个核心落差**：

| 维度 | 一线 Agent 标杆范式 | v24.0 现状短板 | v25.0 第一性原理补强方案 | 直击大赛要求 |
|---|---|---|---|---|
| **1. 跨会话长期记忆** | ChatGPT Memory / Claude Projects：跨对话记住用户已确认的长期事实，且完全可控可删 | `sessionMemory.ts` 仅在单会话内有效，一开「新对话」绩点/目标/偏好/已有项目全部清零 | **本地长期学业记忆库（Student Long-Term Memory）**：`localStorage` 零 PII 存储 + 用户完全可见/可开关/可编辑/可一键遗忘 + 对话中自动识别候选记忆条并由用户一键「记住」 | 硬性能力①多轮交互<br>场景价值 20%<br>用户体验 20%<br>合规安全 20% |
| **2. 显性实时执行计划 + 思维链透明** | Antigravity `update_steps` / Manus Live Plan / DeepSeek 深度思考折叠栏 | `ToolStepTimeline` 只有扁平步骤条；`deepseek_stream_client.py` 忽略 `reasoning_content`，切到思考模型会丢思维链且多轮工具调用报错 | ① 新增 `plan_step` SSE 事件与实时动态任务规划清单（规划 → 查证 → 推理 → 交付 → 审校）<br>② 新增 `reasoning_delta` SSE 事件 + 多轮 `reasoning_content` 规范回传 + 前端可折叠「深度思考过程」<br>③ 侦察员 `scout()` 并行并发查证（按索引保持 `[E#]` 确定性） | 五路径：工作流编排、提示词设计、多智能体协同<br>创新性 20% |
| **3. 行内可验证溯源浮卡** | Perplexity / Claude Inline Citations：点击/悬停 `[E1]` 当场看到原句证据与可信度 | `AgentMarkdown.tsx` 中 `[E1]` 只是普通外链角标，必须拉到底部展开来源列表才能看证据详情与 `exact/adjacent` 匹配度 | **行内交互式证据溯源卡片（Inline Citation Popover）**：点击 `[E1]` 当场弹出证据标题、`exact/adjacent` 徽章、命中摘录、采集日期、核验状态与一键「查看校本详情 / 基于此条继续追问」 | 五路径：知识库构建<br>技术可行性 20%<br>防幻觉合规 20% |
| **4. 画布局部定向修订 + 任意版本时光机** | ChatGPT Canvas Inline Edits / Cursor Checkpoints | 只能整张画布重来，Diff 只能看相邻上一版 `v(n-1)`，无法回滚恢复历史版本 | ① 各画布增加 **局部定向操作**（周计划单任务拆分/移至周末、套磁信字数压缩/中英切换、决策矩阵一键加维度/加方案、GPA 画布实时“如果均分 90”模拟）<br>② **多版本时光机**：支持任意两版 `vA ↔ vB` Diff 对比 + 一键「恢复此版本为最新副本」 | 硬性能力②完成具体任务<br>用户体验 20%<br>创新性 20% |
| **5. 主动式校历任务触发 + 智能体透明舱** | WorkBuddy Proactive Missions / Cursor Context Inspector | 校历红线仅触发纯文本；评委 3 分钟内看不到 5 条技术路径、11 工具、61 知识库、数智学工对接预案与脱敏审计的全景 | ① 校历红线卡片升级为 **主动任务触发器**（一键同时挂载对应 `/技能` + `@政策` + `深度协同`）<br>② 顶部低调入口 **「透明舱 · 架构与合规」抽屉**：实时展示 5 技术路径映射、11 工具契约、61 知识库指标、脱敏审计统计、数智学工 CAS/OAuth2 对接规范 + 一键导出当前会话脱敏审计 JSON + 3 套一键可复现多轮演示剧本 | **100% 显性展现大赛 5 路径 × 2 能力 × 5 评分维** |
| **6. 附件零外泄解析增强** | WorkBuddy / Claude 本地文档直投 | `LocalAttachmentDialog.tsx` 仅支持选文件/粘贴，无拖拽区，对苏大 `jwyy` 教务网页直接复制的带学期表头/课程代码多列制表符成绩表兼容不够细 | 增强 `localAttachmentParser.ts`（支持苏大教务网常见多列复制粘贴格式 + 文件拖拽导入 + 脱敏前后字段对照摘要预览，严守原件不出浏览器） | 场景价值 20%<br>合规与安全 20% |

### 1.2 第一性原理克制红线（绝不做的 5 件事）
1. **工具数锁定在 11 个正交原生工具**：不盲目增加第 12–15 个零碎工具（所有新增能力通过 `plan_step` / `reasoning_delta` / 本地记忆上下文注入 / 画布局部修订指令实现，保证 LLM 选工具准确率）。
2. **绝不破坏「烟雨东吴」克制宣纸美学**：主对话区保持安静留白，绝不堆满花哨 KPI 横幅或“大赛评委请看这里”的营销牛皮癣；架构全景与演示剧本统一收纳于顶部克制按钮「透明舱」抽屉内。
3. **绝不把长期记忆上传或落盘到后端数据库**：长期学业记忆 100% 存在用户浏览器本地 `localStorage`（经过严格 6 类 PII + 零薪资清洗，禁止存姓名/学号/手机/私人邮箱），随单轮请求作为脱敏 `long_term_memory` 摘要数组传入。
4. **绝不编造调研数据、绝不修改受保护基线**：严禁触碰 `backend/app/llm/provider.py` 与 `frontend/public/data-chunks/bootstrap.json`；严禁破坏现有 320 项测试与历史 API 路由。
5. **代码先设计边界、终局必做分层解耦**：绝不继续往 613 行（出度 22）的 `AgentChatWorkbench.tsx` 和 709 行的 `useAgentSession.ts` 里堆代码；本版本包含专门的 **Wave 5D 全栈依赖梳理与分层解耦重构**。

---

## 二、大赛评分维度 × 五大技术路径 100% 显性展现映射矩阵

| 大赛硬性考核点 | 底层真实实现 | v25.0 评委 10 秒可见交互触点 |
|---|---|---|
| **路径 1 · 提示词设计** | 分层防注入 System Prompt + 8 大声明式 `/Skill` 提示词工作流 + 思考链约束 | 输入框 `/技能` 面板 + `ToolStepTimeline` 技能流程路径 + 「透明舱」查看技能工作流契约 |
| **路径 2 · 工作流编排** | 有界 ReAct（≤3 轮工具 + 1 轮汇总）+ 显性中断恢复（澄清卡）+ `plan_step` 实时状态机 | 对话流顶部 **实时动态执行计划清单**（逐步勾选 `规划 → 查证 → 推理 → 交付 → 审校`）+ 校历红线一键触发复合工作流 |
| **路径 3 · 知识库构建** | 61 份苏大核验 JSON + 2,695 条混合 RAG 文档 + `exact/adjacent/filter_only` 分级溯源 | 侧栏 7 大知识库视图 + 正文 **`[E1]` 行内交互溯源浮卡** + 底部完整核验来源折叠卡 |
| **路径 4 · 插件调用** | 11 个三端同步 OpenAI 原生工具（5 查证 + 1 澄清 + 5 确定性产物计算/校验引擎） | `ToolStepTimeline` 展开查看每步真实入参/耗时/命中数 + 「透明舱」展示 11 工具只读/写入注解 |
| **路径 5 · 多智能体协同** | 「深度协同」三角色接力：并行 **Scout 校本侦察员** → **Strategist 学业参谋长** → **Critic 审校官** | 输入栏一键切换 `深度协同（三角色）` + 三角色接力状态卡 + 独立「审校官复核卡片」 |
| **硬能力 1 · 多轮交互** | 跨会话长期学业记忆库 + 会话内动态记忆约束胶囊 + 澄清卡追问 + 消息编辑分支重发 | 顶部「学业记忆」抽屉（跨会话记住/编辑/遗忘）+ 记忆胶囊脉冲更新 + 编辑重发平行分支 |
| **硬能力 2 · 完成具体任务** | 5 类可演进交互画布 + 局部定向修订 + 任意版本 Diff 与时光机回滚 + `.ics`/`.md`/打印 PDF 整包报告 | 右侧任务画布实时勾选/调权重/局部改写/版本对比/一键导出日历与个人规划总报告 |
| **合规与安全（20%）** | 6 类 PII 零哨兵脱敏 + 零商业薪资红线 + 本地浏览器成绩单零外泄 + L3 心理危机官方求助 + 仅草稿不代发 | 实时红线审校徽章 + 脱敏回执条 + 透明舱导出脱敏会话审计 JSON + 数智学工 CAS/OAuth2 对接蓝图 |

---

## 三、v25.0 六大功能模块技术设计

### 模块 1：后端 + 代理协议增强（`L0_CORE` → `L3_LLM` + `deploy/llm-proxy`）
1. **`AgentStreamRequest` 扩展**（向后完全兼容，均为可选默认空值）：
   - `long_term_memory: list[MemoryFactInput]`（最多 12 条，每条含 `id`, `category`, `text` ≤ 120 字，入口强制 `clean_input` 脱敏且拒绝任何含疑似 PII/prompt injection 的条目）
2. **`AgentStreamEvent` 扩展**（向后兼容旧前端自动忽略未知事件）：
   - `reasoning_delta`：`{ delta: str }`（仅在思考模型输出 `delta.reasoning_content` 时流式下发，经过红线脱敏）
   - `plan_step`：`{ step_id: str, label: str, state: "pending" | "running" | "completed" | "skipped", detail?: str }`（驱动前端实时任务规划清单）
3. **`DeepSeekStreamClient` 思考链规范升级**（`backend/app/llm/deepseek_stream_client.py`）：
   - `_decode` 同步收集 `delta.get("reasoning_content")`，流式 yield `{"type": "reasoning_delta", "delta": ...}` 并在 `message_done` 附带 `"reasoning_content": "".join(reasoning)`。
   - 多轮 tool call 回传 assistant 消息时，若本轮存在非空 `reasoning_content`（思考模型），按 DeepSeek 官方规范保留 `reasoning_content` 字段，彻底打通 `deepseek-reasoner` 多轮原生工具调用。
4. **`multi_agent_orchestrator.py` 真正并行侦察员（Parallel Scout）**：
   - 将 `scout()` 改造为异步 `async_scout(dispatcher, deep)`（保留同步 `scout()` 薄包装以兼容既有测试）：
     - 独立只读检索调用通过 `asyncio.gather(*[asyncio.to_thread(...)])` 并发执行；
     - 收集结果后严格按原始调用顺序归并进 `dispatcher.evidence`，**确保并发提速的同时 `[E1..En]` 编号与确定性顺序 100% 稳定不变**！
   - 在 `react_runtime.py` 中于关键生命周期节点发出 `plan_step` 事件（`plan_context` / `scout_retrieve` / `strategist_reason` / `deliver_canvas` / `critic_audit`）。
5. **云代理同步**（`deploy/llm-proxy/agent_proxy_core.mjs`）：
   - 保持 11 工具完全一致；在 `handleAgentChat` 中安全清洗并透传 `student_context.long_term_memory`（限 12 条 × 120 字）并在 SSE 转发时保留上游 `reasoning_content` 字段。运行 `node deploy/llm-proxy/build.mjs` 同步产物。

### 模块 2：跨会话「长期学业记忆库」（`L0_TYPES` + `L1_CORE` + `L4_STATE` + `L5_UI`）
- **纯内核 `frontend/src/lib/core/longTermMemory.ts`（`L1_CORE`）**：
  - 存储键：`soopath-v25-long-term-memory`（`localStorage`，最多 20 条启用记忆，入模上限 12 条）。
  - 分类：`academic`（GPA/学分现状）、`goal`（保研/考研/留学/就业/选调方向）、`preference`（校区/每周时间/偏好）、`experience`（已做项目/竞赛/科研技能）。
  - **强脱敏门禁**：写入与读取双层执行 `cleanAgentData` + 拒绝姓名/学号/手机/私人邮箱/商业薪资词，绝不保存原始隐私。
  - **自动候选提取纯函数 `extractMemoryCandidates(userText, artifacts)`**：在对话结束后，从用户输入或新生成的 `gpa_diagnostic` / `weekly_plan` 中确定性提取 1–2 条值得长期记住的新事实（如“目标 GPA 3.65”、“每周可用 8 小时”、“偏好独墅湖校区”），且自动去重。
- **UI 呈现**：
  - 工具栏低调入口「学业记忆（N）」按钮打开抽屉：可随时新增、编辑、开关某条记忆是否参与本轮对话、或一键清空；
  - 对话回复底部若检测到新候选记忆，出现一行轻量确认条「记住：目标 GPA 3.65？ [记住] [忽略]」——**用户永远拥有 100% 记忆主权**。

### 模块 3：实时动态执行计划清单 + 思考过程折叠栏 + 行内 `[E1]` 证据浮卡
1. **实时执行计划清单（`ToolStepTimeline.tsx` 增强）**：
   - 在流式生成与完成后，以紧凑的宣纸步骤条展示本轮执行计划（`① 上下文与记忆装载 → ② 校本知识查证 → ③ 参谋推理与工具执行 → ④ 画布产物交付 → ⑤ 合规与审校复核`），实时跳动当前阶段与耗时。
2. **可折叠「深度思考过程」面板**：
   - 当后端/自定义思考模型下发 `reasoning_delta` 时，在正文上方渲染宣纸细框折叠面板「思考过程（流式展开，完成后自动收起，支持手动展开复看）」。
3. **行内交互式证据溯源浮卡（`AgentMarkdown.tsx` + `EvidenceCitationPopover.tsx`）**：
   - 点击正文任意 `[E1]` 角标不再直接跳走打断阅读，而是原地弹出精美轻量浮卡：
     - 展示标题、实体类型、匹配级别徽章（`精准匹配 exact` / `邻近扩展 adjacent` / `条件筛选`）、核验状态与采集日期、命中原句摘录；
     - 提供操作按钮：「查看校本原文 ↗」（仅已核实安全链接）、「以该条继续追问」（自动发起深度追问）。

### 模块 4：画布「局部定向修订」与「任意版本时光机」
1. **局部定向修订快捷键**（直接嵌入各画布子组件）：
   - `weekly_plan`：每条任务右侧小操作（`拆分更细` / `换轻松任务` / `移到周末`），一键携带精准任务标题发起局部修订；
   - `outreach_email`：快捷局部指令（`压至 250 字精炼版` / `强化科研匹配段` / `附英文版本`）；
   - `decision_matrix`：画布内新增快捷按钮（`补充对比维度` / `新增第 4 个备选方案`）；
   - `gpa_diagnostic`：交互式 **「假设推演滑块」**（拖动“假设剩余课程平均分 75–98 分”，纯前端套用苏大 4.0 抛物线公式实时重算最终累计 GPA，无需重调大模型！）。
2. **任意两版 Diff 对比 + 历史版本时光机恢复（`ArtifactDiffView.tsx` + `useAgentSession.ts`）**：
   - Diff 面板允许选择任意基线版本 `v1..v(n-1)` 对比当前版本；
   - 历史版本预览栏新增 **「恢复此版为最新副本」** 按钮（非破坏性追加为 `v(n+1)`，保留完整审计历史，同时支持跨版本回退）。

### 模块 5：主动式校历任务触发器 + 「透明舱 · 智能体架构与合规」抽屉
1. **主动式校历红线触发（`RightSnapshotPanel.tsx`）**：
   - 每条即将到来的苏大校历红线事件自动映射到对应的 `/Skill`（如推免 → `/保研体检`、转专业 → `/转专业评估`、竞赛报名 → `/竞赛甘特`、选课/重修 → `/学分排雷`），点击卡片「一键启动专项研判」自动挂载该 Skill 并切换到 `深度协同` 模式发出精准研判请求。
2. **「透明舱 · 架构与合规」抽屉（`AgentTransparencyModal.tsx`）**：
   - 顶部栏低调按钮「透明舱」打开（不污染主对话留白），包含 3 个干净分页：
     - **Tab 1 · 五大路径与能力实况**：实时读取 `agentStatus` 与本地知识库元信息，结构化展示 5 技术路径、11 工具只读/写入清单、61 校本数据源 / 2,695 RAG 文档、8 技能、5 画布、三角色协同状态；
     - **Tab 2 · 合规脱敏与数智学工对接**：展示当前会话实时拦截/脱敏统计、本地零外泄架构承诺、一键 **「导出脱敏会话审计包 (.json)」**（含版本、工具轨迹、证据 ID、红线审校结果，绝对 0 PII），以及面向苏州大学「数智学工」的 CAS/OAuth2 单点登录 + 最小权限脱敏集成规范；
     - **Tab 3 · 一键典型场景演示剧本**：3 个真实苏大高难多轮场景（① 模糊保研提问 → 主动澄清卡 → 多轮改约束；② 三角色深度协同：多方案决策矩阵 + 权重重排；③ 成绩单本地零外泄解析 → 学分排雷 + GPA 反推），点一下即可直接体验完整能力链。
3. **本地附件解析增强（`localAttachmentParser.ts` + `LocalAttachmentDialog.tsx`）**：
   - 新增拖拽上传区域（`onDragOver` / `onDrop`）；
   - 增强对苏大教务系统 `jwyy` 网页直接复制的带表头/学年学期/课程代码/绩点多列成绩表的解析识别。

---

## 四、Wave 5D 专项规划：全栈依赖关系梳理与分层解耦重构

本轮编码后、终验前，执行专项依赖审计与手术刀式分层解耦，针对当前实测的 **5 大最高耦合热点** 精准降噪（所有新模块严格遵守 `L0 → L5` 单向 DAG，原入口 100% 保留导出兼容）：

| # | 端 / 层级 | 当前耦合热点 | 现状规模 / 出度 | 重构目标与拆分方案 |
|---|---|---|---|---|
| 1 | Frontend `L5_UI` | `components/agent/AgentChatWorkbench.tsx` | 613 行 / **出度 22** | 拆出 `AgentEngineModal.tsx`、`AgentMessageTurns.tsx`、`AgentComposerBar.tsx`；主入口降至 **≤ 280 行、出度 ≤ 12** |
| 2 | Frontend `L5_UI` | `components/agent/ArtifactCanvasPanel.tsx` | 377 行 / 出度 10 | 拆出 `components/agent/canvases/{WeeklyPlanCanvas,OutreachCanvas,AcademicChecklistCanvas,GpaDiagnosticCanvas}.tsx`；主入口收敛为 **≤ 180 行**分发壳 |
| 3 | Frontend `L4_STATE` + `L1_CORE` | `lib/state/useAgentSession.ts` | **709 行** | 纯流式事件归约抽入 `L1_CORE` 的 `lib/core/agentStreamReducer.ts`；会话存储/归档/长期记忆持久化抽入 `L4_STATE` 的 `lib/state/useAgentPersistence.ts`；主 Hook 收敛至 **≤ 360 行** |
| 4 | Frontend `L2_STATIC` | `lib/static/staticToolExecutor.ts` | **出度 14** | 拆出 `lib/static/staticReadTools.ts`（只读查证）与 `lib/static/staticArtifactTools.ts`（产物生成）；`staticToolExecutor.ts` 收敛为薄调度门面 |
| 5 | Backend `L3_LLM` | `backend/app/llm/react_runtime.py` | 296 行 / **出度 13** | 抽离纯护栏/参数解析/流式增量缓冲辅助至同层 `backend/app/llm/react_helpers.py`；主状态机聚焦流式编排，出度降至 **≤ 9** |

同时完成：
- 更新 `scripts/check_architecture.py` 输出各层最大扇出与热点诊断摘要（保持 0 违规门禁）；
- 更新 `tests/test_architecture_boundaries.py` 锁定所有新增子模块的层级归属与扇出上限；
- 更新 `docs/17-layered-architecture-and-dependency-map.md` 至 **v25.0 分层架构与依赖地图**（含重构前后精确对比表与 Mermaid 图）。

---

## 五、分波次执行与质量门禁

1. **Step A（Codex 蓝图精修）**：由 Codex CLI (`gpt-6.3-astra --effort high`) 审查本蓝图并输出 `docs/reviews/review_v25_blueprint_codex.md`（ADR-01..ADR-N），合并修订进本蓝图第六节。
2. **Step B（Wave 5A：后端 + 代理 + 协议与测试）**：Codex (`--effort xhigh`) 实现后端 `L0–L3` + `deploy/llm-proxy` + 单元测试。
3. **Step C（Wave 5B：前端全链路功能实现与测试）**：Codex (`--effort xhigh`) 实现前端 `L0–L5`（长期记忆、实时规划清单、思考过程、行内溯源浮卡、画布局部修订与时光机、主动校历任务、透明舱、教务成绩单解析增强）。
4. **Step D（Wave 5C：独立代码审查 + 全部 P0/P1 修复）**：新上下文审查产出 `docs/reviews/review_v25_full.md`，逐条修复并补回归测试。
5. **Step E（Wave 5D：全栈依赖梳理 + 分层解耦重构）**：完成上述 5 大热点拆解 + 架构文档与门禁更新。
6. **Step F（终验全门禁）**：`unittest` 全量通过 + `check_architecture.py` 0 环 0 违规 + `validate_data.py` 0 错 + `security_scan.py` 0 泄露 + `typecheck` 0 错 + 双模式 Next.js build + `deploy/llm-proxy/build.mjs` + 受保护基线 0 diff + 1440×900 真浏览器端到端验收。

> **额度容灾接力协议**：上述任意波次中，若 Codex CLI 出现额度耗尽 / 限频，立即启动 `Gemini Neon (XHigh)` 子代理无缝接手剩余全部任务，绝不中断交付标准。


---

## 六、Codex 架构精修定稿决议（ADR-01 ～ ADR-08，强制执行准则）

完整 2,321 行独立评审报告见 [review_v25_blueprint_codex.md](reviews/review_v25_blueprint_codex.md)。编码阶段（Wave 5A / 5B / 5D）**全部严格遵循以下 8 条冻结决议**：

- **ADR-01（请求/事件与三重输入防线）**：`AgentStreamRequest` 增量字段 `stream_protocol: "v24" | "v25" = "v24"`（旧请求 100% 保持 v24 行为）与严格校验的 `long_term_memory: list[MemoryFactInput]`（`max_length=12`，`id` 匹配 `^m_[a-z0-9_-]{1,38}$`，独立 `extra="forbid"`）。新增 `plan_step`（含 `pending | running | completed | skipped | failed` 与单调 `seq`）及规范化 `done`。L0 结构校验 → L2 隐私/薪资/事实语法拦截（含敏感信息整条拒收，不留脱敏残句）→ L3 最小上下文投影。
- **ADR-02（SSE 状态机与 DeepSeek 思考协议分离）**：**不向公网 SSE/历史/持久化/审计暴露原始 `reasoning_content`**（保持代理 `test_native_chat` 安全基线）；修复 Python `_decode()` 3 个真实协议缺陷（工具 ID 分片拼接、无 finish/无 `[DONE]` 的 EOF 禁止执行工具、`finish_reason="length"` 与异常终止判定）；在单轮原生工具循环内部规范保持上游所需 `reasoning_content` 上下文，面向学生展示经审查的确定性「分析与查证过程」（`plan_step` + 安全分析摘要）；前端 `agentStreamClient.ts` 区分 `hasCommittedOutput` 与 `hasReportedError`，确保 `plan_step` 不误阻首轮回退。
- **ADR-03（三阶段并发 Scout 与单写者归并）**：严禁直接并发 `_search()`；拆分为 `build_scout_jobs()` → 并发只读 `lookup_bundle()`（固定有界线程池 ≤8、单轮并发 ≤4、3s 软预算、`HybridIndex.rows.get(...)` 避免 `defaultdict` 写入、编码器串行保护）→ 单线程按原始 `job.index` 顺序 `commit_bundle()`，确保确定性 `[E1..En]` 编号与零竞态。保留同步 `scout()` 薄包装并新增 `async_scout()`。
- **ADR-04（受控封闭事实语法的长期记忆）**：存储键 `soopath-v25-long-term-memory`，总量上限 20 条、入模上限 12 条、新安装默认关闭需显式启用；采用封闭规范化事实模型（`current_gpa`、`target_gpa`、`completed_gpa_credits`、`weekly_hours`、`campus`、`goal`、`skill`、`experience`）杜绝自由文本跨会话提示注入；增加 `serializeStoredTurn()` 白名单持久化投影与跨标签页 `storage` 冲突保护。
- **ADR-05（本轮绑定行内引用浮卡与安全链接）**：`[E#]` 仅在本轮证据内精确解析（修复总报告多轮 `E1` 错绑）；放行链接严格要求 `confidence_status === "已核实" && safe.passed && Boolean(safe.url)`（保留官方校本域名窄兼容以守护 `test_shell_and_safe_markdown`）；WAI-ARIA 非模态 `dialog` 浮卡，零 `dangerouslySetInnerHTML`，继续追问通过受控 `launchTask` 发起。
- **ADR-06（工作副本语义、任意版本 Diff 与无竞态恢复）**：保留 12 版本栈上限与工作副本语义；`diffArtifactVersions(stack, version, baseVersion)` 支持任意非相邻/逆序比较；`restoreArtifactVersion(ref, expectedLatestVersion)` 非破坏性追加新版本，学分单恢复自动进入 `restored_snapshot` 模式避免异步 `previewAcademic` 覆盖恢复内容；GPA 滑块复用 `sudaGpaFromScore()` 并注明“假设剩余计绩课程均取得该分数的情景估算”。
- **ADR-07（透明舱三层诚实口径、封闭审计 DTO 与原子主动任务）**：透明舱从 `V22_OPENAI_TOOLS` 读取 11 工具（避免误读旧版 `/agent-status` 8 工具），明确区分「已支持能力 / 当前配置 / 本轮实际执行」与「61 份数据及索引 JSON · 2,695 条检索文档」；审计导出采用封闭 `SanitizedAuditV1` DTO（绝不包含正文、自由文本、参数、GPA/专业/年级/危机详情）；`ToolStepTimeline` 改为按工具白名单参数预览；校历红线通过原子 `launchTask()` 提交避免 React 闭包陈旧；增强教务多列成绩表解析与拖拽上传。
- **ADR-08（TS AST 精确依赖图与五大热点手术刀拆解）**：Wave 5A/5B 新增代码直接落入最终目标子模块；Wave 5D 升级 `scripts/check_architecture.py` 引入 TypeScript AST 依赖提取（补全 32 条动态/类型边）+ 扇出热点门禁，完成 5 大热点拆解（`AgentChatWorkbench` ≤280行/出度≤12、`ArtifactCanvasPanel` ≤180行/出度≤10、`useAgentSession` ≤360行/出度≤12、`staticToolExecutor` ≤180行/出度≤8、`react_runtime` ≤260行/出度≤9），同步更新 `tests/test_architecture_boundaries.py` 与 `docs/17-layered-architecture-and-dependency-map.md`。
