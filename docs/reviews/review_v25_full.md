# SooPath Advisor v25.0 — Wave 5C 独立双轨代码审查与修复总表

> **审查方式**：2 路全新上下文只读 `Gemini Neon (XHigh)` 独立审校（Backend/Proxy/Concurrency 轨 + Frontend State/UI/Security 轨），全部发现均经实测复现。  
> **修复策略**：全部 **3 项 P0**、**18 项 P1** 与 **12 项 P2** 逐条手术刀修复，并补充自动化回归测试。

## 一、后端、并发与云代理轨（1 P0 / 7 P1 / 6 P2）

- **B-P0-1**：`memory_guardrail.py` / `agent_proxy_core.mjs` / `longTermMemory.ts` / `agent_prompts_v22.py` — `fact.id` 允许下划线/前缀拼接手机号/学号/证件号（如 `m_138_0000_1234`）及最多 456 字符 ASCII 文本进入 System Prompt。→ 三端统一归一化 `_`/`-` 并阻断分隔符 PII 与敏感词；`system_prompt` / `prepareChat` 仅向模型投影 `{category, text}` 不透传客户端 `id`。
- **B-P1-1**：`deepseek_stream_client.py` / `agent_proxy_core.mjs` — 标准 OpenAI/DeepSeek 工具流式分片带 `"type": null` 导致崩溃。→ 允许 `None`/`null` 与 `"function"`。
- **B-P1-2**：`react_runtime.py` — 被拒的 `request_student_clarification` 将 `arguments` 改写为 `"{}"`，在 `cloud_proxy` 模式 Round 1 触发确定性 HTTP 400。→ 改用符合 Schema 的中性占位参数。
- **B-P1-3**：`deepseek_stream_client.py` / `agent_proxy_core.mjs` — `finish_reason="content_filter"` 在终结包仍先输出 `delta.content`。→ 先拦截 `content_filter` 再处理正文。
- **B-P1-4**：`deepseek_stream_client.py` / `react_helpers.py` / `agent_proxy_core.mjs` — `cloud_proxy` 仍允许带工具请求使用 `deepseek-reasoner`；直连模式全拒工具批次丢失 `reasoning_content`。→ 代理带工具时降级 `deepseek-reasoner`，直连模式保留本轮全量 assistant `reasoning_content`。
- **B-P1-5**：`react_runtime.py` — `prepare_request` 抛 `ValueError`（如仅含 `\u200b`）未收敛剩余 `plan_step` 也未发 `done`，触发前端意外回退静态循环。→ 收敛剩余步骤为 `skipped` 并下发终态 `done`。
- **B-P1-6**：`agent_proxy_core.mjs` — `cleanTree` 漏拦 `8613800001234` / `-13800001234` / `13800001234.5` 等数值 PII。→ 对齐 Python `Math.abs(value) >= 1e7` 规则。
- **B-P1-7**：`main.py` — 422 校验处理器仅对 `long_term_memory` 脱敏 `extra_forbidden` 字段名，回显了 `PinnedEntityRef`/`LocalAttachmentSummary` 未知字段名。→ 全局对所有 `extra_forbidden` 剥离末段字段名。
- **B-P2-1 ～ B-P2-6**：三端记忆规则对齐（`m_20k`、`Default_Ignorable_Code_Point`、单值槽位去重、`目标 GPA >= 1`）、分片 `tool_calls.id` 同字符拼接修复、代理 `callId()` 兼容 `call_00000001`、`_fit_proxy_body` 防孤立 `tool` 与误删记忆/画布、多轮前导正文 `POLICY_GUARANTEE` 审校与 `streamed` 防回退、`critic_review` `semantic_status` 区分 `unavailable` 与 `timeout`。

## 二、前端核心、状态、UI 与安全轨（2 P0 / 11 P1 / 6 P2）

- **F-P0-1**：`localAttachmentParser.ts` / `LocalAttachmentDialog.tsx` — 含 `课程代码` 列的真实苏大 `jwyy` 成绩单因培养方案无教务代码导致整表 `course_count: 0`，且 8 位教务课程码误计入 `redacted_count`。→ 仅在代码命中目录且与课程名冲突时跳过，未收录代码按课程名核对并温和提示，不将课程代码列计入 PII 脱敏数。
- **F-P0-2**：`agent-v22.css` / `EvidenceCitationPopover.tsx` — `.aw-reply` 动画终态保留 `transform: translateY(0)` 形成持久包含块与层叠上下文，导致 390px 移动端 `position: fixed` 浮卡错位、桌面端被后续消息与桌宠遮挡及被 `.aw-scroll` 右侧裁剪。→ 动画终态改为 `transform: none`；浮卡客户端 `createPortal` 到 `document.body` 并动态计算视口安全坐标（移动端底部抽屉）+ 桌宠避让。
- **F-P1-1**：`ArtifactCanvasPanel.tsx` / `useArtifactActions.ts` — 影子 `setCanvasOpen` 导致移动端每次键入抢回关闭按钮焦点。→ 导出 memoized `setCanvasOpen` 并收窄依赖 `[canvasOpen, setRightRailMode]`。
- **F-P1-2**：`AgentMessageTurns.tsx` — `editAndResendTurn` 复用原 `turn.id` 导致编辑框提交后不关闭。→ 提交接受后调用 `setDraft(undefined)`。
- **F-P1-3**：`AgentMarkdown.tsx` — 加粗嵌套内 `citeKey` 碰撞同时打开两个浮卡。→ 将父路径下标纳入递归 `path`。
- **F-P1-4**：`EvidenceCitationPopover.tsx` / `AgentMarkdown.tsx` — 内联 `onClose` 每次父渲染抢焦点，且冒泡阶段 `Escape` 连带关闭画布。→ `useCallback` 稳定 `onClose`，挂载态单独聚焦，`keydown` 改为捕获阶段并配 `pointerdown`。
- **F-P1-5**：`agentStreamClient.ts` — 服务端显式返回 pre-commit `error` 时仍回退静态循环。→ `hasCommittedOutput || hasReportedError` 均终止回退。
- **F-P1-6**：`useAgentPersistence.ts` — 第 15 条会话编辑分支时 `backupBranch` 挤掉当前活跃会话引发误报冲突。→ 切片前保留当前活跃会话。
- **F-P1-7**：`longTermMemory.ts` — `selectMemoryForRequest` 无词边界匹配导致 `"C"` 命中 `"CCF"`、`"R"` 命中 `"RAG"` 及泛词“校区/每周”误删记忆。→ 改为词边界匹配与显式新值覆盖检测。
- **F-P1-8**：`useAgentSession.ts` / 画布与卡片组件 — 局部修订/工坊卡/证据动作卡走 `sendMessage` 误吞输入框附件、技能或误结澄清卡。→ 改为显式干净 `routing` 并在 `pendingClarification` 时禁用。
- **F-P1-9**：`GpaDiagnosticCanvas.tsx` / `AcademicChecklistCanvas.tsx` — `advisor_notes` 渲染 `<AgentMarkdown>` 未传 `evidence` 致有效 `[E#]` 变“未找到依据”。→ 关联对应轮次 `evidence`（回退 `item.citationSources`）。
- **F-P1-10**：`AgentTransparencyModal.tsx` — 默认 FastAPI 部署首轮前误报「离线检索兜底」，且 `lastAssistant.mode` 遮盖刚切换的模型配置。→ 探测 `api.agentStatus(true)` 并严格分离配置态与执行态。
- **F-P1-11**：`RightSnapshotPanel.tsx` / `AgentTransparencyModal.tsx` — 移动端点击主动校历任务未关闭右侧浮层。→ `<= 1180px` 自动收起右侧栏。
- **F-P2-1 ～ F-P2-6**：GPA 滑块与情景卡片边界舍入一致性、恢复套磁信后补查邮箱持久化 `persist=true`、`useAgentMemory` 切换开关保留原 `source`/`updated_at` 与隔离提示不被覆盖、模态框外禁用按钮与重开附件警告样式、`ArtifactDiffView` 12 版滑窗同步与 `artifactDiff` 空行前瞻保护、`nativeCompletionClient` 轮次对齐与 `useAgentSession` 精确拒答正则。
