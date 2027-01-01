# SooPath Advisor v24.0 独立代码审查总报告（Wave 4D）

> **审查日期**：2027-01-01  
> **审查模式**：双轨独立只读审查（Track 1 后端/云代理/L0–L3 安全与契约 + Track 2 前端 L4/L5 状态机与交互美学）+ 项目总监复核  
> **结论**：共检出 **4 项 P0（阻塞）**、**11 项 P1（重要）**、**12 项 P2（优化）**，将在本波次全部清零 P0/P1 及高价值 P2 后重新过全量门禁与 1440×900 浏览器验收。

---

## 一、已核实通过的基线项
- 受保护基线 `backend/app/llm/provider.py` 与 `frontend/public/data-chunks/bootstrap.json` 均 **0 修改**。
- `check_architecture.py`（73 后端模块 / 155 前端模块，0 环 0 越层）、`validate_data.py`（61 JSON，0 错误）、`security_scan.py`（0 泄露）、三端 11 工具 Schema 100% 一致。
- `localAttachmentParser.ts` + `attachmentSummary.ts` 闭集 DTO 零原文/文件名泄漏；`buildFullAcademicReportPrintHtml` 严格转义防 XSS；`fast` 模式零额外 LLM 开销；Critic 硬超时 6s、0 重试；「烟雨东吴 2.0」宣纸矿石视觉一致且 1440×900 / ≤980px 零水平溢出。

---

## 二、P0 阻塞问题清单（全部必须修复）

1. **[P0-1 · 安全红线]** 官方座机白名单采用静态 PUA 哨兵 `\ue010...\ue011` 替换，攻击者可通过在手机号/学号/证件号/邮箱中插入 `\ue0109\ue011` 绕过脱敏并重组明文（`backend/app/core/guardrail.py`, `frontend/src/lib/privacy.ts`, `deploy/llm-proxy/agent_proxy_core.mjs`）。
   - **修复**：废弃哨兵删除式替换，改用**匹配区间（span）白名单跳过法**，在学号正则回调中仅跳过命中 7 个官方座机精确区间的子串。
2. **[P0-2 · ADR-03 契约]** `request_student_clarification` 在模型同批反序返回 `[build_decision_matrix, request_student_clarification]` 时未做独占预检，先推送未确认画布再中断（`backend/app/llm/react_runtime.py`, `frontend/src/lib/static/reactAgentLoop.ts`）。
   - **修复**：执行工具批次前先预检有效 `request_student_clarification`，一旦生效即独占执行并丢弃同批其他调用，立即以 `waiting_for_input: true` 结束本轮流。
3. **[P0-3 · 校本真实性]** `sessionMemory.ts` 持久化 `turns`/`evidence`/`artifacts` 时无差别调用 `cleanAgentData`，把全校课题组 2–3 字导师真名（如张民、王进）与核实公开 `@suda.edu.cn` 邮箱存为 `[已脱敏姓名]` / `[已脱敏邮箱]`，刷新后实证行动卡与切换历史套磁信损坏。
   - **修复**：保留已核实校本导师名与 `@suda.edu.cn` 公开邮箱，仅对用户自由输入与未核实文本脱敏，并在回填时覆盖全部会话与实证卡片。
4. **[P0-4 · ADR-04 断连恢复]** `AgentWorkspaceShell.tsx` 顶部断连横幅「重试连接」成功后未通知 `useRemote` 重拉 7 大侧栏视图/专业方案/右栏校历，且 `api.ts` 中 `evaluateAcademic` 中途断连未接入只读降级状态机。
   - **修复**：`backendFallback.ts` 增加 `recoveryCount`（恢复计数），`useRemote` 订阅恢复计数自动重拉，并将 `evaluateAcademic` 纳入确定性降级。

---

## 三、P1 重要缺陷清单（全部必须修复）

1. **[P1-1]** 澄清工具防注入正则删掉了 `@` 且漏拦校园高危 PII/凭据词（QQ号/校园卡号/学籍号/宿舍/密码/passcode/credential），且 `useAgentSession.ts` 防线弱于引擎端。
2. **[P1-2]** `clean_input` / `cleanAgentData` 未锚定正则 `/system|token|salary|wage|^pay$/i` 静默删掉决策矩阵合法英文维度键（如 `ecosystem` / `ecosystem_fit`），导致后端报错或前端刷新后滑块崩盘；且 `DecisionMatrixPanel` 需数组守卫与按键映射状态。
3. **[P1-3]** `backendFallback.ts` 的 `retryBackendConnection()` 在后端返回 404/500、非 JSON HTML 或 `{status:"degraded"}` 时误将状态机复位为 `"online"`。
4. **[P1-4]** `agent_handoff` 未对 Strategist/Critic 发射 `completed`/`skipped` 终态事件致 Critic 跳过时 UI 误显“已完成”；澄清成功步骤缺 `summary`/`hit_count` 致步骤栏误显“未查到对应条目”。
5. **[P1-5]** `buildFullAcademicReportMarkdown` 混用 HTML 实体与反斜杠转义破坏 `.md` 官方链接与正文标点；需与 Print HTML 解耦渲染。
6. **[P1-6]** `useAgentSession.ts` 重新生成最后一条回复（`regenerateTurn`）时跳过按 `priorVersions` 回滚 `artifactHistory`。
7. **[P1-7]** `useAgentSession.ts` 流式切换/新建会话丢半截对话、只读加载历史会话污染 `updatedAt`/专业并置顶、`deleteSession` 删除当前会话残留画布、主输入框直接回复澄清时未保留 `clarificationRound`。
8. **[P1-8]** `ComposerMentionsPopover.tsx` 在英文/数字末尾点 `@ 引用`/`/ 技能` 按钮后敲首字符即闪退；`onBlur={menu.close}` 存在移动端触屏/滚动条冲突。
9. **[P1-9]** `DongwuMascotPet.tsx` 收起态 `.jn-mascot-dock` 未纳入 `@` 浮层、L3 危机卡与移动端聚焦隐藏规则，且与顶栏按压态脱节。
10. **[P1-10]** `DongwuMascotPet.tsx` 当右栏关闭（`avoidRightPx === 0`）从侧栏切回 Agent 时未重新测量 `.aw-bottom`，可能遮挡发送按钮。
11. **[P1-11]** 确定性 Critic 校验缺覆盖第 5 类画布 `decision_matrix`，且 `decision_matrix` 需自动剥离 `evidence_ids` 中的 `[E#]` 方括号。

---

## 四、一并修复的高价值 P2 项
- `agentStreamClient.ts` 联动 `backendFallback` 熔断态，本地 8000 断连时直接快切、免等 6s 超时。
- `localAttachmentParser.ts` 支持苏大五级制成绩（优秀/良好/中等/及格/不及格）并分段处理超 512 字长简历段落。
- `react_runtime.py` 工具结果序列化增加 6000 字符裁剪保底；`ArtifactActions.tsx` 打印弹窗包 `try/catch`；`ArtifactDiffView.tsx` 补齐 GPA 四轨中文名；`ClarificationCard.tsx` 自定义输入框加中文 IME `isComposing` 保护。

---

## 五、修复验收状态（P0 / P1 已全部清零）
- **P0-1（座机白名单哨兵绕过）**：后端 `guardrail.py`、前端 `privacy.ts`、云代理 `agent_proxy_core.mjs`（并已重建 `cloudflare-worker.js` / `.bundle/`）全部改为**零哨兵区间（span）白名单跳过法**，补入 `138123\ue0109\ue01145678` 攻击防回归单测。
- **P0-2（澄清同批反序独占预检）**：后端 `react_runtime.py` 与前端 `reactAgentLoop.ts` 均在批执行前优先预检 `request_student_clarification`，一旦生效即独占中断并丢弃同批产物调用，已补反序批回归单测。
- **P0-3（会话持久化误脱敏校本导师名/邮箱）**：`sessionMemory.ts` 与 `artifactStore.ts` 保留已核实校本导师名及 `@suda.edu.cn` 公开邮箱，刷新/切换历史会话不再出现 `[已脱敏姓名]`。
- **P0-4（断连重连驱动视图重拉 & `previewAcademic` 降级）**：`backendFallback.ts` 增加 `recoveryCount` 且 `useRemote.ts` 自动订阅重拉；`api.ts` `previewAcademic` 走 `publicRead("evaluateAcademic")`。
- **P1-1 ~ P1-11 & 高价值 P2**：全部逐项修复（含澄清防注入升级、锚定敏感键过滤保留 `ecosystem_fit`、`retryBackendConnection` 非 200/非 JSON 保持 `fallback`、`agent_handoff` 终态事件、干净 Markdown 导出、`regenerateTurn` 画布版本回滚、会话只读不脏写、`ComposerMentionsPopover` ASCII 后插空格与 `focus-within` 失焦优化、`DongwuMascotPet` 收起胶囊隐藏规则与 `MutationObserver` 自动重测、五级制成绩单解析与 `DecisionMatrixPanel` 按键权重映射），复验结果见 Wave 4E 全量门禁。
