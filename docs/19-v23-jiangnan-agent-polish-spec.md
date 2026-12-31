# 19. 东吴学途参谋 v23.0「烟雨东吴 2.0」真智能体美学、动效与高分能力升级规格

> **制定者**：Antigravity 项目总监  
> **执行主程**：OpenAI Codex CLI（`gpt-6.3-astra`, `--effort xhigh`）+ 总监全量复核  
> **基线**：v22.0 真智能体工作台（已打通本地 DeepSeek 流式对话与 Tool Calling）  
> **升级目标**：彻底消除 v22.0 首屏“素颜、无动效、右栏空洞”的视觉退化，全面回归「烟雨东吴 2.0」宣纸矿石视觉与 60fps 江南微动效体系，同时围绕苏大 AI 大赛 5 维评分补齐 4 项硬核智能体能力。

---

## 一、已拍板决策（User Grill Me Confirmed）

1. **视觉体系（1: A）· 江南新中式智能体工作台「烟雨东吴 2.0」**
   - 重新接入 [JiangnanMotionLayer.tsx](file:///E:/dongwu_xuetu/frontend/src/components/JiangnanMotionLayer.tsx)（顶部流动墨线 `.jn-ink-progress` + 全局黛青泥金水波纹 `.jn-ripple`）。
   - 恢复宣纸肌理、朱砂/黛青/泥金/松青矿石色层次、衬线标题 `var(--jn-serif)`、月洞门金边与雕花窗棂（取消 `display: none`）、漏窗金角 hover、卡片交错入场、工具执行呼吸流光、视图「移步换景」丝绸展开 `.v10-view-stage`、底部 `<ColophonSeal />` + 「养天地正气 · 法古今完人」落款。
2. **右侧空间治空（2: A）· 智能双态右栏（学业实时快照 ↔ 任务交付画布）**
   - 尚未生成产物（或主动切回快照）时，右侧呈现紧凑精致的 **「学业实时快照」** 面板（328px 宽）：
     - 本专业学分进度环（SVG 环形进度 + 已修/总学分 + 直达培养方案图谱）
     - 未来 60 天苏大校历紧迫节点（真实调用 `api.getPolicies()` + `calendarRadar`，展示 3 条最紧迫节点）
     - 4 个一键启动产物生成入口（周行动计划 / 导师套磁信 / 学分核对单 / GPA 冲刺与四轨诊断）
   - 一旦 Agent 调用任意产物工具（或用户切换至已有产物 Tab），右侧平滑 morph 展开为完整 **Artifact Canvas**（440px–520px），支持版本历史 `v1 / v2 / v3`、版本修订说明与快捷修订。
   - 同时保留收起右栏按钮，让需要宽屏专注阅读的用户可以自由折叠。
3. **四大高分智能体能力（3: 1+2+3+4）**
   - **① 第 9 个原生工具 `evaluate_gpa_and_eligibility` + 第 4 类可演进产物 `gpa_diagnostic`**：
     - 严格采用苏大 4.0 分段抛物线绩点公式：`gpa(s) = 0 (s<60), 4 - 3*(100-s)^2/1600 (60<=s<=100)` 与精确反函数 `score(g) = 100 - sqrt((4-g)*1600/3)`，确定性反推目标 GPA 所需未来均分及 85/90/95 分情景推演；
     - 确定性诊断四轨资格（普通推免保研、国奖/苏大校奖、校内转专业、江苏选调/党团），标注 `已达标 / 冲刺边缘 / 待核实 / 暂不满足`，严禁做绝对保研/获奖保证。
   - **② 回复内嵌「校本实证行动卡」（Inline Evidence Action Cards）**：
     - 当回复包含本轮 RAG 查证的课题组、竞赛、培养方案、研招、企业或政策 `evidence` 时，在回复下方呈现精致的矿石色实证卡片（最多 4 张，支持展开更多），直接打通 7 大校本知识库视图与 Agent 行动：
       - 课题组卡：`生成套磁信`（发给 Agent）/ `查看详情`（跳 `labs` 并定位 `lab_id`）
       - 竞赛卡：`加入周计划` / `查甘特图`（跳 `competitions`）
       - 培养方案卡：`查看先修图谱`（跳 `courses`）
       - 政策/研招/企业卡：`查看校本原文`（跳对应政策/岗位视图）
   - **③ 多轮记忆约束条（Active Memory Chips）+ 本地多会话历史（Multi-Session History）**：
     - 对话工作区顶部展示当前生效的上下文与对话记忆胶囊（年级专业、目标、已修课数、以及从对话/画布提取出的每周学时、目标 GPA、关注方向、规避偏好），支持点击 `×` 解除条件，条件更新时触发泥金脉冲高亮；
     - 将完整多轮会话记录持久化到 `localStorage`（最多 15 条会话，每条含标题、更新时间、对话轮次、已解除约束、产物快照），工具栏增加「历史对话」抽屉/弹层，刷新页面绝不丢失对话，答辩现场可一键切换演示案例。
   - **④ 合规与安全显性可视化（直击 20% 评分项）**：
     - 出站本地脱敏实时感知：用户发送内容若触发手机号/学号/证件号/邮箱/商业薪资词本地脱敏，在用户消息旁立刻展示温润的 **「本地脱敏已生效（已拦截：…，原文未出浏览器）」** 保护徽章；
     - 每条助手回复升级 **可观测工作流轨迹（`ToolStepTimeline`）** + **「红线审校通过 / 已修正」可展开徽章**（显示核验来源数、0 隐私外泄、0 商业薪资、0 未核实邮箱与链接）。
4. **苏小吴桌宠智能避让（4: A）**
   - 给 `DongwuMascotPet` 增加可选属性 `avoidRightPx?: number`（兼容旧版 `WorkspaceShell` 默认 0）。当右栏（快照或任务画布）展开时，若桌宠当前处于右栏覆盖区间内且未正在拖拽，自动丝滑左移至右栏左侧安全边界，绝不遮挡画布按钮与导出操作，同时保留自由拖拽、点击交互与顶栏一键召唤/收起。

---

## 二、严格六层架构合规清单

- **受保护基线零改动**：`backend/app/llm/provider.py`、`frontend/public/data-chunks/bootstrap.json`。
- **后端（`L0..L5`）**：
  - `L0_CORE`: `backend/app/core/agent_schemas.py`（`AgentArtifactKind` 新增 `"gpa_diagnostic"`）
  - `L2_ENGINES`: 新增 `backend/app/engines/agent_tools/gpa_eligibility.py`；扩展 `v22_tool_schemas.py`、`artifact_tools.py`、`v22_tool_dispatcher.py`
  - `L3_LLM`: 扩展 `backend/app/llm/agent_prompts_v22.py`
- **云代理（`deploy/llm-proxy/`）**：
  - 更新 `agent_proxy_core.mjs` 中 `CHAT_TOOLS`（新增第 9 个工具，与 `v22_tool_schemas.py` 100% 同步）和 `CHAT_SYSTEM`，运行 `node deploy/llm-proxy/build.mjs` 重新打包 `cloudflare-worker.js` 与 `.bundle/`。
- **前端（`L0..L5`，严禁 `L4`/`L5` 直连 `L2`）**：
  - `L0_TYPES`: `frontend/src/types/agentStream.ts`（新增 `"gpa_diagnostic"`、会话记忆约束、出站脱敏元数据、多会话记录类型）
  - `L1_CORE`: 新增 `frontend/src/lib/core/gpaEligibility.ts`、`frontend/src/lib/core/sessionMemory.ts`；扩展 `toolSchemas.ts`、`artifactStore.ts`
  - `L2_STATIC`: 扩展 `staticToolExecutor.ts`、`reactAgentLoop.ts`
  - `L3_ADAPTER`: 更新 `agentStreamClient.ts` 的 `directPrompt`（包含第 9 个工具说明）
  - `L4_STATE`: 扩展 `useAgentSession.ts`（多会话持久化与切换、活跃记忆约束提取/解除、出站脱敏记录、支持 4 类产物）
  - `L5_UI`: 重构 `agent-v22.css` 为「烟雨东吴 2.0」宣纸矿石与全套动效样式；更新 `AgentWorkspaceShell.tsx`、`AgentChatWorkbench.tsx`、`ArtifactCanvasPanel.tsx`、`ToolStepTimeline.tsx`、`DongwuMascotPet.tsx`；新增 `components/agent/RightSnapshotPanel.tsx`、`components/agent/EvidenceActionCards.tsx`、`components/agent/SessionHistoryPopover.tsx`。

---

## 三、分波次施工

- **波次 3A（引擎与契约层）**：云代理 + 后端 + 前端 `L0/L1/L2/L3`（第 9 个工具 `evaluate_gpa_and_eligibility`、第 4 类产物 `gpa_diagnostic`、会话记忆与脱敏检测纯函数）+ 单元测试全绿 + `check_architecture.py` 0 违规。
- **波次 3B（美学、动效与智能交互层）**：前端 `L4/L5` 全面升级（烟雨东吴 2.0 视觉动效、右栏双态快照↔画布、校本实证行动卡、多轮记忆条+多会话持久化、合规安全显性徽章、苏小吴避让）+ 前后端全量测试 + `typecheck` + 双模式 `build` + 浏览器 1440×900 视觉与交互实测。
