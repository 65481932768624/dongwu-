# 20. 东吴学途参谋 v24.0 下一代学业智能体架构与产品升级蓝图

> **制定者**：Antigravity 项目总监  
> **协同审校**：OpenAI Codex CLI（架构与工程审查优化）  
> **编码主程**：OpenAI Codex CLI（`gpt-6.3-astra`, `--effort xhigh`），额度耗尽或中断部分由 Antigravity 无缝接手  
> **知识库采集**：4 路并行 `Gemini Helium (High)` 校本资料采集子代理  
> **工程基线**：v23.0（commit `b5baea6`，DeepSeek 真流式 ReAct + 9 原生工具 + 4 类可演进画布 + 烟雨东吴 2.0 美学）  
> **大赛目标**：苏州大学学生校园人工智能应用大赛（学字﹝2026﹞88号）· 赛道一「智能体创新应用」· 选题二「学业发展支持」

---

## 一、第一性原理复盘：为什么 v23.0 还不够「像真正的下一代 Agent」？

v23.0 已经打通了「真流式 DeepSeek ReAct + 校本 RAG + 4 类任务画布 + 江南宣纸美学」，但若把 v23.0 放到 **2026–2027 一线商业 Agent 标杆（ChatGPT、WorkBuddy、Trae、Antigravity）** 同台对标，仍存在 **6 个结构性落差** 和 **1 个实测线上/本地体验硬伤**：

### 1.1 已定位体验硬伤（来自实测截图诊断）
- **问题现象**：本地访问 `http://127.0.0.1:3000/` 时，当 8000 端口 FastAPI 后端未启动或重启中断，侧栏 7 大校本知识库视图（培养方案、岗位能力、29 院课题组、竞赛甘特、升学/考公/奖助政策）全部报错 `暂时无法连接服务。请检查网络或确认后端已启动，然后重试。`
- **根因**：[api.ts](file:///E:/dongwu_xuetu/frontend/src/lib/api.ts) 仅在构建环境变量 `NEXT_PUBLIC_STATIC_DEMO === "1"` 时才走 `loadStaticDemo()`，未在本地后端断连时自动降级读取本地已打包的 `public/data-chunks/` 静态分片。
- **v24.0 根治方案**：在 `L3_ADAPTER`（`lib/api.ts`）引入 **「本地后端断连无感降级静态知识库分片 + 顶部可重连状态胶囊」**，确保无论后端是否运行，7 大知识库视图 100% 秒开不崩。

### 1.2 四大一线 Agent 标杆能力拆解与第一性原理取舍

| 标杆产品 | 其最核心的 Agent 体验范式 | v23.0 当前短板 | v24.0 精准引入方案（去芜存菁，不堆砌） | 直击大赛评分维 |
|---|---|---|---|---|
| **Antigravity** | **主动澄清选择卡（`ask_question`）+ 实时任务清单（`update_steps`）+ 并行多代理 + 产物系统** | 模糊提问时要么乱猜、要么吐 6 个问题让学生手打；`suggested_followups` 仍硬编码；仅单 ReAct 循环 | ① 第 10 工具 `request_student_clarification`（流内交互多选/单选卡片）<br>② 实时动态执行计划清单 `AgentStepPlanCard` + 上下文动态追问<br>③ 可切换「**三角色多智能体协同模式**（侦察员 → 参谋长 → 审校官）」 | 用户体验 20%<br>创新性 20%<br>（覆盖五路径之「多智能体协同」） |
| **Trae** | **`@` 精准上下文实体锚定 + Plan-Confirm-Execute + 可视化 Diff 版本对比** | 拥有 1105 课题组/143 专业/175 竞赛却无法在输入框 `@` 精准指定；画布有 v1/v2 但看不到改了什么 | ① 输入框 **`@` 校本实体/画布精准引用器**（`@课题组/@专业/@竞赛/@当前画布`）<br>② 画布 **版本 Diff 对比视图**（纯确定性算法高亮增删改） | 技术可行性 20%<br>用户体验 20% |
| **WorkBuddy** | **模块化 `/Skills` 技能目录 + 本地文档脱敏入参 + 面向交付物的工坊与校历主动提醒** | 每次都要靠长提示词触发特定流程；学生无法导入自己的成绩单/简历文本；交付物无法整包导出 | ① 输入框 **`/` 8 大苏大学业技能面板（Skills）**（声明式工作流契约）<br>② **浏览器端零外泄本地文件/成绩单解析器**（`.csv/.txt/.md` 先脱敏再入模，原件不出浏览器）<br>③ **一键合成可打印/PDF 学业规划总报告** | 场景价值 20%<br>合规与安全 20% |
| **ChatGPT** | **Canvas 局部迭代 + 多方案权衡 + 编辑重发/分支探索 + 深度研究开关 + 情绪安全兜底** | 缺少多方案对比产物（如“保研 vs 考研 vs 留学”或“A 组 vs B 组”）；不能编辑前文重演假设情景；心理/学业崩溃无官方兜底 | ① 第 11 工具 `build_decision_matrix` + **第 5 类画布「多方案加权决策矩阵」**（可拖滑块实时重排）<br>② **消息编辑重发 / 分支重新生成 / 一键复制与质量反馈**<br>③ **学业危机与心理安全红线守护**（对接苏大心理中心与学业指导中心官方渠道） | 创新性 20%<br>用户体验 20%<br>合规与安全 20% |

> **第一性原理克制原则（反堆砌声明）**：
> - 绝不为了“像 ChatGPT/Trae”而做无用的代码终端、语音播报或花哨多窗口；所有新增能力必须服务于**「更精准地理解苏大学生处境 → 更可靠地查证校本事实 → 更低摩擦地交付可演进决策产物 → 更透明地守住隐私与学术合规红线」**。
> - 工具总数严格控制在 **11 个正交原生工具**（5 查证 + 1 主动澄清 + 5 产物交付），绝不碎片化为 20+ 小工具导致 LLM 选错工具。

---

## 二、核心能力详细设计（七大升级模块）

### 模块 1：Antigravity 级「流内主动澄清卡片」+ 动态追问（Tool #10）
- **工具名**：`request_student_clarification`（三端契约 100% 同步：`v22_tool_schemas.py` / `agent_proxy_core.mjs` / `toolSchemas.ts`）
- **触发时机**：当学生诉求关键条件缺失且直接猜测会导致规划失真时（如“我想保研但没给当前 GPA 和剩余学分”、“帮我排计划但没说每周学几小时和目标方向”），模型调用此工具而非输出冗长问卷文本。
- **参数 Schema**：
  ```json
  {
    "title": "补充 2 项关键信息，为你生成精确方案",
    "reason": "用于套用苏大 4.0 抛物线绩点公式并匹配对应赛道",
    "questions": [
      {
        "id": "weekly_hours",
        "question": "你每周能稳定投入课外提升/竞赛/科研的时长大约是？",
        "multi_select": false,
        "options": ["4 小时（课业紧张）", "6 小时（均衡推荐）", "10 小时（全力冲刺）", "15 小时以上"]
      }
    ]
  }
  ```
- **SSE 事件**：新增 `clarification_request` 事件，前端在对话流中渲染宣纸矿石风格 **交互式选择卡片**（支持单选/多选 + “自定义补充”输入框 + 「跳过直接按常规估算」按钮）。点击「确认提交」后自动拼装为结构化自然语言回复并继续原会话流。
- **顺手修复**：彻底消灭 `react_runtime.py` 第 219 行硬编码的 `suggested_followups`，改为基于本轮调用的工具类型、生成产物与证据实体动态生成 3 条高相关追问（后端 `L2_ENGINES` 与前端 `L1_CORE` 同构纯函数 `build_dynamic_followups`，零额外 LLM 耗时）。

---

### 模块 2：Trae + WorkBuddy 级「`@` 实体精准引用 + `/` 苏大学业技能面板」
#### 2.1 输入框 `@` 上下文实体引用（`@Mentions`）
- 用户在输入框键入 `@`（或点击输入栏 `@ 引用` 按钮）弹出轻量模糊搜索浮层，实时检索：
  - **已生成画布**：`@当前周计划`、`@当前套磁信`、`@当前学分单`、`@当前GPA诊断`、`@当前决策矩阵`
  - **校本知识库实体**（复用现有全站秒搜/静态分片索引，防抖 120ms，最多展示前 8 条）：
    - 课题组（1,105 组）→ 附带 `entity_type: "lab", entity_id: lab_id`
    - 专业培养方案（143 专业）→ 附带 `entity_type: "major", entity_id: major_id`
    - 学科竞赛（175 项）→ 附带 `entity_type: "competition", entity_id: comp_id`
    - 校本政策与办事指南 → 附带 `entity_type: "policy", entity_id: policy_id`
- 选中后在输入框上方挂载矿石色上下文胶囊 `[@实体名 ×]`，随 `AgentStreamRequest.pinned_entities`（最多 5 项，经红线脱敏与白名单字段投影）直传后端/浏览器 ReAct 引擎，**直接预注入精准证据上下文，消灭同名/简称检索歧义**。

#### 2.2 输入框 `/` 声明式学业技能目录（8 大 SUDA Skills）
- 定义于 `L1_CORE` (`frontend/src/lib/core/academicSkills.ts`) 与 `L0_CORE`/`L3_LLM` 同步规范：
  1. `/保研体检` — 组合 `evaluate_gpa_and_eligibility` + `lookup_suda_policies` + `upsert_weekly_plan`
  2. `/导师套磁` — 组合 `search_suda_labs` + `draft_outreach_email`（强制核验公开邮箱，缺经历先用澄清卡追问）
  3. `/转专业评估` — 组合 `query_major_plan` + `lookup_suda_policies` + `build_academic_checklist` + `build_decision_matrix`
  4. `/学分排雷` — 组合 `build_academic_checklist` + 教务重修/缓考/预警红线查证
  5. `/竞赛甘特` — 组合 `search_competitions_and_grad` + `upsert_weekly_plan`（含 `.ics` 导出提醒）
  6. `/科研入门` — 组合前沿路线推理 + 图书馆数据库/AIGC 学术规范核查 + `upsert_weekly_plan`
  7. `/考公选调` — 组合 `lookup_suda_policies` + `evaluate_gpa_and_eligibility`（选调/党团轨）
  8. `/多方案权衡` — 组合 `build_decision_matrix` 交付可交互加权对比矩阵
- 用户键入 `/` 或点输入栏「技能」按钮选择技能后，以**技能徽章**挂载到本次请求（`active_skill_id`），在 `ToolStepTimeline` 中清晰呈现所激活的技能工作流，直观向评委展示**「提示词工程 + 工作流编排 + 技能化扩展」**。

---

### 模块 3：WorkBuddy + ChatGPT 级「浏览器端零外泄本地文件解析器（Privacy-First Local Ingestion）」
- **场景痛点**：学生想让 Agent 帮看成绩单算学分/GPA、或看自己的项目简历改套磁信，但担心隐私外泄、且不愿手工逐项录入。
- **硬核合规设计（100% 浏览器端 `L1_CORE` 纯前端解析，零原件上传！）**：
  - 模块位置：`frontend/src/lib/core/localAttachmentParser.ts`（零外部依赖，纯 TypeScript）
  - 支持方式：点击输入框 `📎 附成绩单/简历` 按钮上传 `.csv` / `.txt` / `.md` / `.tsv`（单文件 ≤ 200KB，纯文本读取），或弹出「粘贴教务成绩表 / 个人简历文本」快捷框。
  - **四步本地处理流水线（原件永不出浏览器）**：
    1. **智能识别类型**：区分「成绩单/课程表（提取课程名、学分、百分制成绩/绩点、估算已修学分与加权 GPA）」vs「个人经历/简历文档（提取技术栈、竞赛、项目摘要）」。
    2. **本地强制红线清洗**：调用 `cleanAgentData` + 增强脱敏规则，彻底擦除姓名、学号、手机号、身份证号、个人邮箱、家庭地址、商业薪资词。
    3. **可视化隐私保护回执**：发送前在输入框上方展示可展开的脱敏预览卡：`已本地脱敏解析：识别 22 门课（约 58 学分，估算 GPA 3.48），已擦除 3 项个人隐私字段，原件未离开浏览器`。
    4. **一键联动**：若识别出已修课程与本地培养方案匹配，提供「同步勾选到培养方案」按钮；若发送给 Agent，仅把**脱敏后的结构化摘要**随 `attachments_summary` 字段入模！

---

### 模块 4：第 11 个原生工具 `build_decision_matrix` + 第 5 类画布 + 画布 Diff 与整包导出
#### 4.1 第 5 类可演进画布：`decision_matrix`（多方案加权决策矩阵）
- **工具名**：`build_decision_matrix`
- **适用场景**：保研 vs 考研 vs 就业对比、A/B/C 三个苏大课题组对比、两个转专业方向对比、多项竞赛优先级权衡。
- **数据结构**：
  - `title`, `decision_question`, `criteria: [{ key, label, weight (1-5) }]`, `options: [{ name, tagline, fit_for, scores: Record<key, 1..5>, pros[], cons[], risks[], evidence_ids[] }]`, `recommendation_summary`, `revision_note`
- **画布内交互亮点**：
  - 学生可在右侧画布**直接拖动各维度权重滑块（1–5 星）**，前端实时重算各选项加权总分与推荐排序（无需重新调大模型！），并可点击「按当前权重生成周行动计划」一键联动 `weekly_plan` 画布！

#### 4.2 Trae 级「画布版本 Diff 对比视图」
- 模块：`frontend/src/lib/core/artifactDiff.ts`（`L1_CORE` 纯函数）
- 当某个画布存在 `v2+` 版本时，版本栏出现 **「对比上一版 Diff」** 切换按钮：
  - `weekly_plan`：高亮新增/删除/改时的任务条及分钟变化（如 `+30 分钟` / `-20 分钟`）
  - `outreach_email`：按行高亮主题与正文增删（松青绿 `+` / 朱砂淡红 `-`）
  - `gpa_diagnostic`：对比目标 GPA、所需均分与四轨状态跃迁
  - `academic_checklist`：对比已修学分与先修解锁变化
  - `decision_matrix`：对比选项增减与推荐结论变化

#### 4.3 一键导出「东吴学途 · 个人学业规划报告（打印 / PDF 视图）」
- 在画布工具栏及快照面板增加 **「导出规划总报告」** 按钮：将当前会话已生成的全部最新画布（周计划 + GPA 诊断 + 学分核对单 + 套磁信草稿 + 决策矩阵）合成为一份带宣纸印章抬头、完整校内来源索引 `[E1..En]`、生成日期与官方合规免责声明的精美 Markdown 或独立打印窗口（`window.print()` 一键存为 PDF）。

---

### 模块 5：可观测「三角色多智能体协同模式（Deep Collaborate）」+ 对话工程化体验
#### 5.1 务实可控的多智能体协同架构（直击大赛 5 路径之「多智能体协同」）
- **模式开关**：输入框工具栏提供二态切换胶囊：
  - **「极速参谋」**（默认）：单循环流式 ReAct，首字延迟最低，适合常规查证与单步问答。
  - **「深度协同」**（多智能体模式，对应 `collaboration_mode: "deep_multi_agent"`）：自动在单次 SSE 流内串联 3 个职责正交的角色，并通过新增 `agent_handoff` SSE 事件在 `ToolStepTimeline` 中可视化呈现角色接力：
    1. **角色 1 · 校本侦察员（Scout Agent）**：并行确定性预检索（结合问题意图、`@` 引用实体、当前专业与年级，并发查证培养方案 + 政策/校历 + 课题组/竞赛/研招，构建初版证据池与结构化案情简报；纯检索零额外 LLM 耗时）。
    2. **角色 2 · 学业参谋长（Strategist Agent）**：基于侦察员简报执行深度流式推理、必要时补充调用工具（最多 3 轮）、产出/修订结构化画布产物。
    3. **角色 3 · 审校与可行性官（Critic Auditor）**：
       - **确定性硬校验层**：自动复核周计划分钟守恒、GPA 数学边界、先修课冲突、AIGC/学术诚信提醒、零商业薪资/零隐私/零编造邮箱链接。
       - **轻量语义审校层（仅在涉及多方案决策、高风险学业节点或跨产物联动时触发 1 次短上下文审校调用，严格超时熔断 ≤ 8s，失败静默降级为确定性审校）**：输出 2–3 条「可行性风险提示 / 盲区补漏」，渲染为可折叠的 **「审校官复核卡片」**。
- **架构安全保证**：后端放于 `L3_LLM` (`backend/app/llm/multi_agent_orchestrator.py`)，前端静态/代理流放于 `L2_STATIC` (`frontend/src/lib/static/reactAgentLoop.ts`)，严格不引入新依赖环、兼容无后端静态部署！

#### 5.2 ChatGPT 标配对话操作细节
- **编辑并分支重发**：悬浮用户消息支持「编辑重发」（截断该轮之后历史并保留修改前会话自动备份，方便探索“如果每周 6 小时改成 12 小时”的平行分支）。
- **助手回复快捷操作栏**：一键复制纯净 Markdown、重新生成本轮回答、有用/待改进轻量反馈（本地记录 + 引导「数据纠错」）。
- **学业危机与心理安全红线（Compliance & Safety 20% 强加分）**：
  - 在 `L0_CORE` / `L1_CORE` 增加温和且高精度的危机情绪识别器（针对重度抑郁/自伤倾向或极端崩盘绝望表达）：**绝不冷冰冰拒绝，也绝不充当心理医生**，而是以共情语气第一时间提供经核实的 **苏州大学心理健康教育与咨询中心官方预约渠道、学院辅导员帮扶通道与全国统一 12356 公益心理援助热线**，同时把学业压力拆解为最小可行补救动作。

---

### 模块 6：本地断连无感降级与「数智学工」可对接设计（技术可行性 20%）
1. **7 大侧栏知识库视图零报错降级**：
   - 改造 [api.ts](file:///E:/dongwu_xuetu/frontend/src/lib/api.ts)：当非静态构建（本地开发模式）调用只读知识库接口遇到网络不可达（`TypeError` / `AbortError`）时，自动捕获并无缝回退到 `loadStaticDemo()` 本地分片，同时通过 `lib/state` 广播一个温和的顶部可关闭提示条「当前未检测到本地后端（8000 端口），已自动切换至内置校本静态知识库 · [重试连接]」。
   - 这样无论评委访问 GitHub Pages、部署在阿里云单机、还是用户在本地仅启前端 `next dev`，7 大知识库视图和 Agent 对话都 **100% 流畅可用，彻底告别截图中的断连红框**！
2. **「数智学工」标准接口预留规范（Competition Rubric 显性对齐）**：
   - 在架构文档与后端 `L4_ROUTERS` 明确定义只读脱敏集成契约（`X-Suda-Portal-Context` 匿名化院系/年级令牌接入预案 + 辅导员脱敏看板聚合导出 CSV/JSON 接口），确保零个人 PII 落盘即可平滑嵌入苏州大学数智学工/师生网上事务中心。

---

## 三、严格六层架构映射表（保证 `check_architecture.py` 0 违规）

> **绝对不可触碰的受保护基线**：
> - `backend/app/llm/provider.py`（禁止改动）
> - `frontend/public/data-chunks/bootstrap.json`（禁止改动）
> - 全部历史兼容路由（`/api/v1/advisor/agent-turn`、`/chat`、`/interview`、`/v1/agent/plan`、`/v1/agent/synthesize`）与历史 306 项单元测试必须 100% 保持通过。

### 3.1 后端（`backend/app/`）分层落点
| 层级 | 新增 / 修改文件 | 职责 |
|---|---|---|
| `L0_CORE` | `core/agent_schemas.py` | 扩展 `AgentArtifactKind` 新增 `"decision_matrix"`；扩展 `AgentStreamRequest`（`pinned_entities`, `active_skill_id`, `collaboration_mode`, `attachments_summary`）；扩展 `AgentStreamEvent`（`clarification_request`, `agent_handoff`, `critic_review`） |
| `L1_DATA` | `data_loader.py` | 兼容加载 v24 新增 4 份 `data/policies/*.json` 校本数据文件（含优雅缺省兜底） |
| `L2_ENGINES` | `engines/agent_tools/v22_tool_schemas.py` | 同步扩展至 **11 个原生工具**（新增 `request_student_clarification`, `build_decision_matrix`） |
| `L2_ENGINES` | `engines/agent_tools/artifact_tools.py`<br>`engines/agent_tools/v22_tool_dispatcher.py`<br>`engines/agent_tools/followup_builder.py`（新）<br>`engines/agent_tools/crisis_guardrail.py`（新） | 实现决策矩阵产物构造、澄清工具结构化校验、动态上下文追问生成器、心理/学业危机安全转介检测；扩展 `lookup_suda_policies` 覆盖新增 4 份校本数据集 |
| `L3_LLM` | `llm/agent_prompts_v22.py`<br>`llm/react_runtime.py`<br>`llm/multi_agent_orchestrator.py`（新） | 注入 Skill 指令与 `@` 实体上下文；支持 `极速参谋` 与 `深度协同（Scout → Strategist → Critic）` 两种流式编排；替换硬编码追问 |
| `L4_ROUTERS` | `routers/advisor.py` / `routers/policies.py` | SSE 流兼容新事件类型；向前端暴露新增政策数据字段（向后兼容） |

### 3.2 云代理（`deploy/llm-proxy/`）同步落点
- `deploy/llm-proxy/agent_proxy_core.mjs`：`CHAT_TOOLS` 同步至 **11 个工具**（与 `v22_tool_schemas.py` 严格一致），扩展 `CHAT_SYSTEM` 指导澄清工具、决策矩阵与多智能体审校。
- 运行 `node deploy/llm-proxy/build.mjs` 自动重建 `cloudflare-worker.js` 与 `.bundle/`。

### 3.3 前端（`frontend/src/`）分层落点（严禁 `L4`/`L5` 直连 `L2`）
| 层级 | 新增 / 修改文件 | 职责 |
|---|---|---|
| `L0_TYPES` | `types/agentStream.ts` | 新增 `"decision_matrix"`、澄清卡、Skill、PinnedEntity、AttachmentSummary、AgentHandoff、CriticReview 类型 |
| `L1_CORE` | `lib/core/toolSchemas.ts`<br>`lib/core/artifactStore.ts`<br>`lib/core/academicSkills.ts`（新）<br>`lib/core/localAttachmentParser.ts`（新）<br>`lib/core/artifactDiff.ts`（新）<br>`lib/core/followupBuilder.ts`（新）<br>`lib/core/crisisGuardrail.ts`（新） | 11 工具前端契约、5 类画布存储与整包报告 Markdown/打印 HTML 生成、8 大声明式技能定义、浏览器端零外泄成绩单/简历解析、版本 Diff 引擎、同构动态追问与心理安全检测 |
| `L2_STATIC` | `lib/static/staticToolExecutor.ts`<br>`lib/static/reactAgentLoop.ts`<br>`lib/staticDemo.ts` | 执行 11 工具、浏览器端同构支持 `深度协同` 三角色流式编排与新政策分片检索 |
| `L3_ADAPTER` | `lib/api.ts`<br>`lib/adapter/agentStreamClient.ts` | **实现本地 8000 断连自动降级静态分片 + 状态回调**；更新 `directPrompt` 支持 11 工具与新请求字段 |
| `L4_STATE` | `lib/state/useAgentSession.ts` | 管理澄清卡提交、技能挂载、`@` 引用胶囊、本地脱敏附件、协同模式开关、消息编辑重发与重新生成 |
| `L5_UI` | `components/agent/AgentChatWorkbench.tsx`<br>`components/agent/ArtifactCanvasPanel.tsx`<br>`components/agent/ToolStepTimeline.tsx`<br>`components/agent/ClarificationCard.tsx`（新）<br>`components/agent/ComposerMentionsPopover.tsx`（新）<br>`components/agent/DecisionMatrixPanel.tsx`（新）<br>`components/agent/ArtifactDiffView.tsx`（新）<br>`app/styles/agent-v22.css` | 交互式澄清选择卡、`@` 实体与 `/` 技能浮层、本地脱敏附件预览条、多智能体角色接力与审校官卡片、可调权重决策矩阵画布、Diff 对比视图、整包学业报告打印导出、无感降级状态条 |

---

## 四、知识库 v24.0 增量扩充计划（4 路 `Gemini Helium (High)` 实采已核验完成）

4 路 `Gemini Helium (High)` 采集子代理已全部完成公开官网检索与去重校验（全部产出均通过 JSON 语法校验、附带真实 `.suda.edu.cn` / 教育部 / 国家考试机构直链、零个人隐私、零商业薪资，原始核验报告暂存于工作区外 `scratch/kb_research/01..04_*.md`，将在 **Wave 4A** 正式结构化入库）：

| 采集模块 | 目标入库文件 | 核验规模与核心校本亮点 | 防幻觉勘误与合规价值 |
|---|---|---|---|
| **模块 1** | `data/policies/transfer_minor_honors_suda.json` | 17 条官网直链：转专业校级规则（苏大教〔2022〕65/67号）+ 8 学院门槛（计科/软院 2026 GPA≥3.50+上机+面试、法学院降级顺延、临床 5+3 不接转入等）；辅修（苏大教〔2019〕98号，5 个常态化专业，100元/学分，25学分证书，辅修学位不单发不补授）+ 4 个高考直招双学士学位项目；书院/基地 6 条；全校 **37 个微专业（20 个教育部“双千”计划，2026秋新增项目制）**与 9 个校本部代表微专业 | 纠偏两项误传：① 公开检索未见独立运行的现行本科荣誉书院“东吴学院”；② 苏大为 **3 个江苏省首批省级**拔尖 2.0 基地（化学/药学/中文），非国家级教育部基地 |
| **模块 2** | `data/policies/academic_rules_and_portals_suda.json` | **38 条**原子条目（18 教务铁律 + 14 官方平台入口 + 6 校区节点）：选课（苏大教〔2024〕30号，20–30学分建议）、4.0 抛物线绩点与五级制、2024级个人缓考≤2门按卷面90%计、**GPA/毕业记最高有效成绩但评奖/转专业/推免一律看首修成绩**、学业警示（单学期挂≥20或累计≥40）与缓退试读红线；完整核实 `xg.sams.suda.edu.cn`（智慧学工）、`aff.suda.edu.cn`（网上事务中心）、`xk/jwyy/wvpn/disk/library/labcenter/cxcy.suda.edu.cn` 官方域名及六校区节点 | 纠偏四处校内高频误称：① **敬文图书馆**（非敬贤）；② **学业警示/缓退试读**（非红黄牌）；③ **云中苏大 APP**（非智慧苏大）；④ **2014级起取消统一补考、须重修**；贴合大赛「智汇学工·创享未来」可对接要求 |
| **模块 3** | `data/policies/certs_and_academic_integrity_suda.json` | **28 条**官网直链：四六级与跨学科考证全周期矩阵（NTCE教资/法考/CPA/CCF CSP/软考/执医/护资/执业药师应届不可报/雅思托福GRE有效期）；科研论文分区与 CCF/CSSCI/北大核心、产业技术研究院专利流程、中科院国际预警期刊雷区、图书馆 **CARSI 免 VPN** 与正版数据库；**《学位法》（2025-01-01）AI 代写学术不端红线** + 苏大本科毕设查重常规 ≤25%/校优 ≤15% + 光电学院试点 AIGC ≤40% + 10 条 AI 合规使用准则 | 重大辟谣：苏大普通本科生学位授予不卡 CET-4/6，看**公共外语课平均绩点 ≥ 2.3**（严禁与成教/自考混同）；诚实标明全校统一本科 AIGC 百分比红线尚未公开统一发文，以学院当年通知为准 |
| **模块 4** | `data/policies/baoyan_rules_and_campus_support_suda.json` | **苏大教〔2025〕50号（2022级起）推免 500 分制统一框架**（首修 GPA×100 占 400 分/80% + 发展素质 100 分/20%：入伍20+志愿10+国际组织10+科研30+竞赛30，严禁单列/破格）+ **8 学院精确名额与规则差异**（计科19/软院29含CSP、纳米57、商学院 53/293≈18.09%补齐缺口、法学院40、物理28+国优10、材化76+国优10、未来2028届前瞻新规、医学院）；8 个缺失详细方案的王牌专业深度画像；**官方心理与学业危机 L1/L2/L3 三级熔断通道** | 核实苏大心理中心唯一预约入口（「苏大心理」公众号）+ 热线 `0512-65880902` + 四校区精确房间号 + 全国/苏州 7×24 公益热线 **`12356`** + 保卫处 24h `0512-65880110`；顺手纠偏 `suda_all_majors_catalog.json` 中新能源材料、放射医学、高分子材料 3 条荣誉属性 |

> **关键联动修复（`evaluate_gpa_and_eligibility` 精准对齐苏大教〔2025〕50号与重修首修规则）**：
> 根据模块 2 与模块 4 核实结果，Wave 4A/4B 将同步把 **`评奖/推免/转专业看首次修读成绩`** 以及 **`苏大教〔2025〕50号 500分制（400学业+100发展素质）`** 写入 `gpa_eligibility.py` / `gpaEligibility.ts` 诊断说明中，消除重修刷高 GPA 却误以为能冲保研的常见误区！

入库后必须同步执行：
1. 重建 RAG 混合检索索引（`rag_bm25_index.json`、`rag_meta.json`）与前端静态分片（`frontend/public/data-chunks/`，严禁触动 `bootstrap.json`）。
2. 全量门禁检验：`validate_data.py`（0 error）+ `security_scan.py`（0 leaked secrets / 0 personal phones / 0 commercial salaries）。

---

## 五、分波次实施路线（Codex 审校 → `gpt-6.3-astra (xhigh)` 分波施工）

为避免单次改动面过大引发耦合或超长上下文失真，严格按 **4 个独立可验收波次** 推进：

- **Wave 4A · 知识库扩充与混合索引重建**：合入 4 路 Helium (High) 已核实数据 → 更新 `data_loader.py` / `lookup_suda_policies` / RAG 索引 / 静态数据分片 → 门禁全绿。
- **Wave 4B · 协议契约、11 工具与三角色多智能体引擎（Backend + Proxy + Frontend L0–L3）**：
  - 11 工具三端同步（新增 `request_student_clarification`、`build_decision_matrix`）
  - 动态追问 + 心理危机红线 + 本地附件脱敏解析纯函数 + 画布 Diff 纯函数 + 8 项声明式 Skills
  - `深度协同（Scout → Strategist → Critic）` 后端与静态双引擎编排
  - **修复本地 8000 断连自动降级静态知识库分片**
  - 新增 `tests/test_v24_nextgen_agent.py` 并通过 `check_architecture.py` + `unittest` 全绿。
- **Wave 4C · 下一代交互工作台 UI（Frontend L4–L5 + 烟雨东吴 2.0 延续美学）**：
  - 流内交互式澄清卡片、`@` 实体引用与 `/` 技能面板、本地脱敏附件卡、极速/深度协同模式切换、消息编辑重发与重新生成
  - 5 类画布（新增可调权重决策矩阵）、画布版本 Diff 视图、一键导出学业规划总报告、多智能体接力与审校官卡片
  - 保持「烟雨东吴 2.0」宣纸矿石视觉克制统一，绝不堆砌廉价科技感紫蓝霓虹。
- **Wave 4D · 全量独立审查与闭环修改（Mandatory Review & Remediation Gate）**：
  - 所有波次编码完成后，**强制执行一次完整的独立审查与修改闭环**（绝不跳过）：
    1. 调度 Codex Reviewer（独立只读审查）+ Antigravity 项目总监联合审查全部改动（涵盖六层架构契约、三端 11 工具一致性、流式 SSE 竞态与中断、本地断连降级边界、浏览器端附件脱敏 0 PII 边界、红线与危机安全逻辑、UI 视觉细节与响应式）。
    2. 按 **P0（阻塞）/ P1（重要）/ P2（优化）** 输出结构化审查报告至 `docs/reviews/review_v24_full.md`。
    3. 对全部 **P0 / P1 问题及高价值 P2 问题逐项修改**，补充对应防回归单元测试，再进行复审直至 P0/P1 清零。
- **Wave 4E · 终验门禁与 1440×900 浏览器实测交付**：
  - `npm --prefix frontend run typecheck`（0 errors）+ 双模式 `build` + `check_architecture.py`（0 cycles / 0 violations）+ `validate_data.py`（0 errors）+ `security_scan.py`（0 leaks）+ 全量 `unittest` 全绿 + 1440×900 真实浏览器端到端交互与视觉验收截图确认。

---

## 六、Codex 架构审校裁决与已冻结硬契约（ADR-01 ~ ADR-08）

经 Codex（`gpt-6.3-astra --effort high`，完整报告见 [review_v24_blueprint_codex.md](file:///E:/dongwu_xuetu/docs/reviews/review_v24_blueprint_codex.md)）严格审校后，以下 **8 条架构决策（ADR）** 与 **冻结接口契约** 正式生效，作为 Wave 4A–4E 编码与 Wave 4D 审查的硬性标准：

1. **ADR-01（有界执行预算）**：全链路（Scout + Strategist + Critic）共享单一执行预算；默认单主智能体 ReAct（极速模式），不默认跑无界多智能体辩论；常规问答 0 次 Critic，工具最多 3 轮。
2. **ADR-02（条件式单次 Critic 与熔断）**：仅在用户开启「深度协同」或高风险资格/多方案结论且证据充分时执行 **最多 1 次** 轻量语义复核（硬超时 ≤ 6s、0 重试、无工具调用权、无写权限）；超时或失败静默降级为确定性校验并诚实标注「自动语义复核未完成，以下已完成确定性规则核验」，严禁把跳过 Critic 冒充为已通过。
3. **ADR-03（显式澄清中断与防死循环）**：`request_student_clarification` 触发后**立即优雅结束当前 SSE 流**（输出 `clarification_request` + `done(status="waiting_for_input")`），严禁长连接挂起等待或让模型继续瞎答；单次逻辑任务最多主动澄清 2 次，问题数 1–3 项、每题选项 ≤ 6 项、**强制附带「暂不提供 / 按常规估算」跳过项**；维护 `asked_fields / answered_fields / skipped_fields` 禁止重复追问；严格过滤澄清文案防止提示注入索要学号/姓名/密码。
4. **ADR-04（受控只读降级与快速熔断，`api.ts` 根治截图报错）**：
   - 仅显式列入**公共只读快照白名单**的接口（`getMajorPlan`, `listMajors`, `getMajorsCatalog`, `getMajorGuide`, `listLabs`, `listCompetitions`, `getWhitelist84`, `getPolicies`, `listOutlets`, `getOutletResources`, `listDirections`, `getDirectionDetail`, `listGraduatePrograms`, `listCompanies`, `getCareerPlaybooks`, `getExperiences`, `getCounselorOverview`, `getNluTaxonomy`, `health`）允许在本地网络不可达 / 连接超时 / 502–504 时自动降级到 `loadStaticDemo()`。
   - **严禁**对写操作与认证接口（`studentAuth.*`, `submitCorrection`, `evaluateAcademic` 以外的写入）伪造成功；**严禁**对 `400/401/403/404/422` 或用户主动 `Abort` 触发静默降级；**严禁**将静态结果拼接到已输出部分内容的断连 SSE 流上。
   - 引入 **快速熔断状态机**（连接失败后立即打开 20s 冷却窗，冷却期内白名单只读接口 0ms 切静态分片，避免切 7 个侧栏标签每次苦等 15s；顶部温和提示条带「重试连接」按钮支持手动半开探测恢复）。
5. **ADR-05（浏览器本地解析 + 严格白名单 DTO 投影）**：`localAttachmentParser.ts` 在浏览器端纯本地读取 `.csv/.txt/.md/.tsv`（≤ 200KB）或粘贴文本，**原件文本、文件名、姓名、学号、手机号、身份证号、邮箱、商业薪资永不离开浏览器、永不进 `localStorage` 与请求体**；必须先经用户预览确认，再以严格白名单 DTO（`LocalAttachmentSummary`：`doc_type`, `course_count`, `matched_course_ids[]`, `estimated_credits`, `estimated_gpa`, `skills[]`, `project_domains[]`, `redacted_count`, `confirmed_by_user: true`）入模；后端/代理严格校验字段白名单并拒绝未知字段。
6. **ADR-06（三端契约一致性与官方座机防误脱敏）**：
   - `backend/app/engines/agent_tools/v22_tool_schemas.py`、`deploy/llm-proxy/agent_proxy_core.mjs`、`frontend/src/lib/core/toolSchemas.ts` 保持 **11 工具 100% 同步**，并用自动化契约测试锁死。
   - 同步在 `backend/app/core/guardrail.py`、`frontend/src/lib/privacy.ts`、`deploy/llm-proxy/agent_proxy_core.mjs` 加入 **7 个经官网核实的苏州大学公开办公/急救座机白名单**（`0512-65880000`, `0512-65880110`, `0512-65880902`, `0512-67165400`, `0512-65880249`, `0512-69395877`, `0512-65886120`），避免心理危机兜底热线被学号正则误脱敏为 `[已脱敏学号]`（个人手机号与 8–12 位学号仍 100% 零放行）。
7. **ADR-07（高风险与危机兜底优先级）**：L3 心理危机（自伤/轻生表达）在任何模式下**最高优先级立即熔断**，停止一切常规学业/工具/画布输出，第一时间温和提供 `12356`（7×24 全国/苏州心理热线）、`0512-65880110`（苏大 24h 保卫处）、`120`/`110` 与「苏大心理」公众号预约通道；L2 学业预警/重度崩溃自动切换止损支持模式。
8. **ADR-08（画布草稿与写入分离 + 基线红线）**：所有 5 类画布产物（`weekly_plan`, `outreach_email`, `academic_checklist`, `gpa_diagnostic`, `decision_matrix`）保持明确草稿态，绝不代发邮件或静默篡改档案；严禁触碰受保护基线 `backend/app/llm/provider.py` 与 `frontend/public/data-chunks/bootstrap.json`。

### 冻结增量协议摘要（Wave 4B 严格按此施工）
- **`AgentStreamRequest` 增量可选字段（全向后兼容）**：
  - `pinned_entities: list[PinnedEntityRef]`（上限 5 项，白名单字段 `entity_type`, `entity_id`, `title`）
  - `active_skill_id: str | None`（8 项枚举白名单）
  - `collaboration_mode: Literal["fast", "deep_multi_agent"] = "fast"`
  - `attachment_summary: LocalAttachmentSummary | None`（严格 DTO 白名单，禁传原文）
  - `clarification_round: int = Field(default=0, ge=0, le=2)`、`resolved_clarification_fields: list[str] = []`
- **新增 SSE 事件（沿用既有 `event: <type>\ndata: <json>\n\n` 与 `AgentStreamEvent` 封装）**：
  - `clarification_request`：`{ clarification_id, round, max_rounds: 2, title, reason, questions: [{ id, question, multi_select, allow_skip: true, options }] }`
  - `agent_handoff`：`{ role: "scout" | "strategist" | "critic", label, state: "started" | "completed" | "skipped", summary }`
  - `critic_review`：`{ status: "passed" | "caution" | "revised" | "skipped", deterministic_checks: string[], notes: string[], latency_ms: number }`
  - `done` 兼容扩展：`waiting_for_input?: boolean`、`suggested_followups: string[]`（动态生成，消灭硬编码）
