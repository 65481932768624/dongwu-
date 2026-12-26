# 东吴学途参谋 v16.0 — AI 引导访谈参谋极致升级规范

> **状态**：正式执行规范（项目总监审核签发）
> **目标模块**：AI 引导访谈参谋（6 步引导式访谈 + 全景定制诊断书 + 自由多轮对话 + 侧边参谋抽屉）
> **核心铁律**：
> 1. 100% 彻底解决「6 步引导式访谈下方的自由补充不生效」问题，让用户在第 1–6 步任何一步输入的自由补充都**实时提取、可见回显、动态影响下一问、并实质重构最终诊断报告与推荐排序**；
> 2. **Python 后端（`backend/app/engines/advisor.py` / `intent_nlu.py` / `schemas.py`）与 TypeScript 静态引擎（`frontend/src/lib/staticAdvisor.ts` / `staticIntent.ts` / `staticDemo.ts`）保持 100% 行为与结构对齐**；
> 3. **严守零虚构、零薪资红线、隐私脱敏与向后兼容**（`CHUNK_VERSION = "11.0"` 不变，`protocol_version: 4` 兼容，既有全部 v1–v9 测试 100% 通过）。

---

## 一、已完成的知识底座（`data/nlu/intent_taxonomy.json` v6.0）

由 `Gemini Helium (High)` 扩充并校验通过（55/55 JSON 校验 0 错误，security_scan PASS）：
- `major_aliases`：143 / 143 苏大本科专业，506 个零冲突简称别名（如 `计科` / `软工` / `电信` / `临医` / `新传` / `视传` / `纺工` / `应心`）。
- `colloquial_synonyms`：392 → **510 条**（新增 118 条高频自由倾诉表达：挂科重修、低 GPA 翻盘、考研 408、苏州园区/上海/杭州/南京实习、AI 冲击担忧、冷门专业破局、OPC 一人公司、当兵入伍、贫困助学、典型两难纠结等）。
- `work_style_preferences[].trigger_phrases` 与顶层 `work_style_triggers`（7 类 × 12 触发词）。
- `pace_hour_triggers`：`academic_pace`（3 档）、`weekly_hours`（4 档）、`special_concerns`（7 项）口语映射。
- `goal_trigger_phrases`：10 个 `INTERVIEW_GOALS` 共 151 个口语触发词。
- `supplement_situation_playbooks`：**14 个** 苏大真实场景精准回应模板（含 `playbook_id`, `topic`, `trigger_phrases`, `diagnosis_angle`, `concrete_advice`, `immediate_step`, `recommended_module`）。

---

## 二、后端与前端静态引擎同步升级设计（双端 Parity）

### 2.1 数据模型扩展（全部向后兼容、带安全默认值）

在 `backend/app/schemas.py` 与 `frontend/src/types/api.ts` 中新增以下可选字段：

1. **`AdvisorIntake`**：
   - `step_notes: dict[str, str] = {}`（键为 `"1"`..`"6"`，单独保存每一步的自由补充原文！避免「上一步」丢失草稿，也避免反复修改某一步时在 `extra_notes` 里重复拼接。）
   - `extra_notes` 仍自动由 `step_notes`（按步骤顺序拼接，兼容旧调用方直接传 `extra_notes`）同步维护，确保所有旧测试和调用方 100% 兼容。

2. **结构化回应与行动路线类型**：
   - `SupplementResponseItem`: `{ playbook_id: str, topic: str, user_cue: str, diagnosis_angle: str, concrete_advice: str, immediate_step: str, recommended_module: str }`
   - `ActionRoadmapItem`: `{ horizon: str, time_budget: str, title: str, detail: str }`（4 阶段：`本周起步` / `本月交付` / `本学期主攻` / `关键红线盯防`）

3. **`AdvisorChatResponse`（及继承它的 `AdvisorInterviewResponse`）**：
   - `extracted_updates: list[str] = []`（访谈每一步提交后，明确向学生汇报「本次从你的自由补充中新提取到的内容」，如 `["识别专业：计算机科学与技术", "新增主线：直接找工作", "识别避坑偏好：不想高强度写代码"]`）
   - `supplement_responses: list[SupplementResponseItem] = []`（针对用户在自由补充/自由倾诉/多轮提问中写下的痛点与具体诉求，逐条给出苏大专属精准回应；若用户自由补充了自定义具体诉求但未命中 14 个模板，也必须生成 1 条 `playbook_id: "custom_note_synthesis"` 的定向回应，引用其核心诉求并衔接推荐资源，绝不吞掉用户输入！）
   - `action_roadmap: list[ActionRoadmapItem] = []`（结合年级 + `weekly_hours` + `academic_pace` + `skill_level` + 首选方向/岗位/竞赛/政策生成的 4 阶段时间预算行动路线图）
   - `matched_companies: list[YrdCompanyItem] = []`（按专业 + 自由补充中提到的城市如苏州/上海/杭州/南京匹配的 0–4 家江浙沪实习企业）
   - `matched_graduate_programs: list[GraduateProgramItem] = []`（当用户目标/自由补充涉及考研、保研、读研、408、跨考时，从 227 研招全库匹配 0–3 个苏大相关硕士方向）
   - `matched_playbook: CareerPlaybookItem | None = None`（匹配该专业所属的分学科求职攻略）
   - `reasoning_trace: list[str] = []`（简洁透明的 AI 推理与知识检索轨迹，如 `["画像解析：大二 · 软件工程 · 每周 7–12 小时", "自由补充识别：命中 2 条场景策略 + 1 项规避偏好", "检索范围：60方向 / 306岗位 / 210课题组 / 175竞赛 / 235企业 / 227研招"]`）

> **关键兼容注意**：
> - `openingInterview()`（无输入、第 1 步）必须与 `interviewFromSnapshot()` 返回完全相同的字段默认值，保证 `test_v4_full_platform.py::test_static_opening_and_independent_chunks` 的 `assert.deepEqual` 与 `requests === []` 100% 通过！
> - `test_v7_platform.py::test_p1_8` 校验 `intake={"step":6,"grade":2,"major_id":"cs_2025"}` + `user_input="推荐T0芯片与网络安全竞赛"` 时 `len(cited_sources) == 4`：因此 `cited_sources` **仅在明确触发对应专题时** 追加企业/研招/攻略来源，纯竞赛查询仍保持精确的 4 条竞赛来源！

---

### 2.2 全 6 步「自由补充」深度解析引擎（彻底修复不生效！）

无论是哪一步（Step 1–6），只要用户在 `user_input`（自由补充）输入了文字，引擎必须执行**全维度智能解析**（并把每项新提取结果记入 `extracted_updates`）：

1. **Step 1（学籍起点）**：
   - 年级解析：支持 `大一/大二/大三/大四/大五/1-5年级/研前/新生/刚入学（大一）/毕业班（大四）`。
   - 专业解析：按精确名 → `major_id` → **`intent_taxonomy.major_aliases`（143 专业 506 简称，优先最长匹配）** → 唯一前缀匹配（如 `"新闻"` 唯一匹配 `"新闻学"` 仅在无歧义时）解析！彻底解决写 `"大二计科"` / `"大一软工"` / `"大三临医"` 无法识别的 Bug！
   - 主动超前提取：如果学生在 Step 1 顺便写了主线/技能/兴趣/避坑/关切（如 `"大二计科，想保研或者进组，会 Python，不想卷纯硬件"`），立刻同步提取进 `primary_goals` / `known_skills` / `interest_areas` / `excluded_preferences` / `special_concerns`，在进入 Step 2 时直接带着已识别标签并回显！
   - **修复 `staticDemo.ts` 路由**：当 Step 1 有 `user_input` 时必走完整 `interviewFromSnapshot()`（绝不被 `openingInterview()` 截断）。

2. **Step 2（毕业主线与排除偏好）**：
   - 使用 `INTERVIEW_GOALS` + **`intent_taxonomy.goal_trigger_phrases`** 全面识别 10 大主线目标；
   - 智能兜底推断：若用户在 Step 2 自由补充没有直接写“找工作”二字，但明确提到了具体求职岗位/方向（如 `"我想做算法工程师/前端开发/产品经理/游戏策划"`）或公司/城市（如 `"想去苏州工业园区/上海实习"`），自动推断 `direct_employment` 并记录 `extracted_updates`；若提到具体竞赛/发论文/实验室则自动补入 `research_lab`；若表达纠结/还没想好则识别 `undecided`——彻底解决「在 Step 2 写了自由补充却被拦住报“请选一个主线”」的卡死 Bug！
   - 同步解析 `negative_constraints` 到 `excluded_preferences`（如 `"不想写代码"`、`"家里预算有限"`、`"怕做湿实验"`）。

3. **Step 3（已会技能、已有成果与基础）**：
   - 保留 `test_v5_platform.py` 精确断言兼容性（`"平面排版、Python爬虫、已过英语四级"` → `known_skills: ["平面排版", "Python爬虫"]`, `prior_achievements: ["已过英语四级"]`）；
   - **关键修复**：采用分句级语义区分——包含 `想学 / 打算学 / 准备学 / 想做 / 感兴趣 / 希望往...发展` 的子句，其后的方向/技术路由至 **`interest_areas`**，**绝不再错误塞进 `known_skills`**！
   - 支持 `和 / 与 / 以及 / 还有 / +` 分隔多技能，清理口语前缀（`我会一点` / `懂点` / `接触过` / `用过` / `稍微会`）；
   - 识别证书与成果（四六级、雅思、托福、教资、计算机二级、普通话、国奖/省奖/校奖、大创、实习、论文、软著、专利、班委/队长等）归入 `prior_achievements`；
   - 同步识别 `skill_level`（任何步骤都支持，不再局限于 Step 3！）。

4. **Step 4（兴趣方向与做事方式）**：
   - **彻底修复 `legacy` 门控 Bug**：在 `protocol_version: 5` 下，Step 4（以及任意步骤中表达兴趣的自由补充）**正式解析 `user_input`**！
   - 匹配 60 个方向（名称 + `direction_aliases` + `colloquial_synonyms` 的 `direction_ids`）填入 `interest_areas`；若用户在 Step 4 自由补充写了具体兴趣词但不在 60 个标准名内（例如 `"想做独立游戏剧情策划"`），提取核心兴趣短语记入 `interest_areas`（过滤掉否定词与纯程度词），并更新 `extracted_updates`！
   - 使用 `work_style_triggers` 解析 `work_styles`（例如写 `"喜欢动手焊板子调电路"` → `build_hardware_lab`；`"喜欢做数据分析看财报"` → `analyze_data_biz`；`"喜欢拍剪视频做视觉排版"` → `create_content_visual`）。
   - 同时支持解析 `skill_level`、`excluded_preferences` 和 `special_concerns`。

5. **Step 5（学业节奏、每周时长与重点关切）**：
   - 使用 `pace_hour_triggers.academic_pace` 解析 `academic_pace`；
   - 使用 `pace_hour_triggers.weekly_hours` + **智能数字解析器** 解析 `weekly_hours`：
     - 识别 `"每天 X 小时"`（×7 折算周时长）、`"每周 X 小时"` / `"一周 X h"` / `"X–Y 小时"` / `"周末抽一天"` 等，精准映射到 `"3 小时以内"` / `"3–6 小时"` / `"7–12 小时"` / `"12 小时以上"`！
   - 使用 `pace_hour_triggers.special_concerns` + `POLICY_PATTERNS` 解析 `special_concerns`（贫困助学金、奖学金、入团入党、转专业、大创、通识与美育学分、当兵入伍）。

6. **Step 6（自由倾诉）与动态下一问**：
   - 在 Step 1→5 进入下一问时，动态在下一问开头自然回显本步识别到的核心信息（例如 Step 4 识别到 `"AI大模型与Agent开发"` 后，Step 5 提问自动变成 `"已记下你对「AI大模型与Agent开发」的兴趣与补充。你目前的学业节奏如何，每周可投入多久？有哪些政策或校园事项想优先了解？"`），让用户清晰感受到 AI 真的在“听懂并接话”！
   - Step 6 提交或点击「直接生成我的专属推荐」时：
     - 合并所有步骤的 `step_notes` + `extra_notes` + `interests` + `special_concerns` + `known_skills` + `primary_goals` 形成完整语义上下文；
     - 匹配 `supplement_situation_playbooks`（最多 3 条最贴合的苏大场景回应）；如果用户写了自由补充但未命中预设场景，自动生成 1 条 `custom_note_synthesis` 精准回应，把用户原话关键点与本专业推荐资源逐一对应；
     - 生成按 `weekly_hours` + `academic_pace` + `grade` 校准的 4 阶段 `action_roadmap`；
     - 精准联动：`matched_playbook`（该专业分学科求职攻略）、`matched_companies`（按专业 + 自由补充提及城市筛选的 3–4 家江浙沪实习企业）、`matched_graduate_programs`（当涉及考研/保研/读研/408 时匹配 3 个苏大研招方向）、`module_links`（直达全站对应模块，含城市/408/AI风险/人生辩论台等深度链接）！
     - 丰富 `diagnosis_summary` / `reply`：保留原有核心结构与官方政策金额行（确保 v4/v6/v7 断言全过），并在其中自然融入对用户 `自由补充`、`每周时间预算`、`城市/升学关切` 的针对性诊断段落，绝不再是千篇一律的 3 句话模板！

---

### 2.3 「自由多轮对话」极致升级（双端 Parity）

1. **修复 `catalog_reply` 短路截断问题**：
   - 当用户提出复合问题（如 `"我是大二计科，想看苏大考408的研究生专业目录，顺便推荐苏州工业园区实习公司和T0硬核竞赛"`）时，不再直接早退丢弃竞赛/课题组/方向/`top_three_actions`/`follow_up_questions`！
   - 保留单模块查询的精准回答与 `module_links`（确保 `test_v9_platform.py` 与 `test_v7_platform.py` 全部断言通过），同时在复合问题中把 `catalog_reply` 的结果（`matched_companies`、`matched_graduate_programs`、`matched_playbook`、`module_links`、OPC 政策卡）与主引擎的 `directions / outlets / labs / competitions / top_three_actions / follow_up_questions / supplement_responses` 深度融合！
2. **多轮指代消解与上下文记忆**：
   - 识别用户追问中的回指表达：
     - `"第一个/第二个/上面那个方向/岗位/课题组/比赛"` → 从最近一轮 `assistant` 回复中解析对应 `「名称」`，直接锚定该条目展开深度拆解！
     - `"换成不写代码的 / 避开硬件 / 不考虑高冲击岗位"` → 继承上一轮主题，叠加新负向偏好重新过滤！
     - `"每周只有 5 小时怎么排 / 给我排个本周计划"` → 基于当前上下文与小时预算动态生成 `action_roadmap`！
     - `"上海 / 杭州 / 南京 / 苏州有哪些实习公司"` → 结合专业即时筛选 `matched_companies` 并输出官方招聘入口！
3. **同样支持 `supplement_situation_playbooks` + `reasoning_trace`**：
   - 自由多轮对话命中挂科/经济困难/纠结/AI冲击/冷门专业等场景时，同步输出 `supplement_responses` 与 `reasoning_trace`，并附精准追问建议！

---

## 三、前端「江南书院参谋馆」极致交互与美学设计

遵循 `frontend-design` 规范与项目既有「烟雨东吴」视觉系统（`--jn-canvas: #F4F1E8`、`--jn-silk: #FFFEFA`、`--jn-crimson: #8E1F32`、`--jn-celadon: #1E6358`、`--jn-indigo: #23527C`、`--jn-gilt: #A67626`、衬线标题 `--jn-serif`）：

### 3.1 6 步引导式访谈 UX 全面升级（`ConversationalHubView.tsx`）
1. **严格 Hook 约束**：`ConversationalHubView` 顶层仅使用 `useState` / `useRef` / `useEffect` / `useLayoutEffect`（兼容 `test_v5_platform.py` 的轻量 React Hook Mock 测试），第一步渲染的第一个 `<textarea>` 和 `<form>` 仍为访谈自由补充输入框与表单！
2. **可点击回跳的 6 步进度轨**：已完成步骤支持直接点击跳转回去微调；切换步骤时从 `intake.step_notes[String(step)]` 自动恢复该步写过的自由补充，再也不丢字！
3. **全景实时「已收集到的学途画像」可编辑胶囊区**：
   - 分色展示所有已收集维度：学籍（太湖蓝）、毕业主线（东吴红）、规避偏好（银杏琥珀）、已会技能（松青）、已有成果（银杏金）、兴趣方向与做事方式（太湖蓝）、学业节奏与每周时间（中性宣纸）、重点政策关切（东吴红）、**以及已采纳的自由补充摘要**！
   - 每个可选标签支持点击 `×` 即时移除修正。
4. **「自由补充」即时生效反馈闭环**：
   - 每步「自由补充」下方给出按当前步骤定制的**可一键填入示例胶囊**（点一下即可体验自由补充的强大解析力）；
   - 输入文字时实时显示温和提示（如 `已输入 28 字 · 提交后 AI 将自动解析其中的目标/技能/偏好/痛点并写入画像`）；
   - 提交进入下一步后，顶部出现雅致的 **松青宣纸回显条「✨ 已从你的自由补充中提取」**，列出本步所有 `extracted_updates` 胶囊，让用户一眼确认「我刚写的每句话都真正生效了」！
5. **全景定制诊断书（Completed Report）升级**：
   - **顶部诊断书印章横幅**：包含「一键复制 Markdown 诊断书」「导出 .md 文件」「打印 / 另存 PDF」与「带着这份画像继续多轮追问」按钮；
   - **首屏置顶「针对你的自由补充 · 逐条回应」专题卡片**（当存在 `supplement_responses` 时展示：痛点诊断 + 落地策略 + 本周 1 小时第一步 + 直达对应模块按钮）；
   - **「分阶段时间预算行动路线图」**（4 栏江南宣纸进度卡：本周起步 / 本月交付 / 本学期主攻 / 关键红线盯防，清晰标注每周耗时预算）；
   - **折叠式「AI 参谋推理与检索依据」**（`reasoning_trace`）；
   - **全库深度推荐卡片区**：三行核心行动、能力差距雷达、本专业分学科求职攻略摘要卡、推荐细分岗位（带 AI 冲击预警色标 `高冲击预警/中度重构/低冲击高壁垒`）、江浙沪匹配实习企业卡（带官方招聘入口直链）、苏大研招方向速览卡（含是否考 408 / 数学要求）、学习方向 / 跨学院课题组 / 分档竞赛 / 政策直达！

### 3.2 「自由多轮对话」与「侧边参谋抽屉」升级
- 对话顶部新增可折叠 **「当前对话记忆画像」条**：清晰展示 AI 记住了你的年级、专业、主线、已会技能和访谈补充（支持一键回访谈更新或清空对话）；
- 输入框上方新增 **情境快捷提问胶囊**（根据当前画像动态变化，如 `按我的已会技能配课题组`、`查本专业江浙沪实习与 AI 冲击`、`帮我按每周时间排本学期行动`、`考研 408 与苏大研招怎么选`）；
- 每条 AI 回复支持 **「复制回复」**、**「展开推理轨迹」**，并完整渲染 `supplement_responses`、`action_roadmap`、`matched_companies`、`matched_graduate_programs`、`matched_playbook` 及全部已有卡片；
- `AdvisorChatDrawer.tsx` 同步渲染 `top_three_actions` 与 `supplement_responses` 精简摘要，让侧边抽屉同样聪明好用。

---

## 四、验收与测试清单

1. 更新 `tests/test_v5_platform.py:53` 的 `colloquial_synonyms` 数量断言以匹配扩充后的 510 条（`>= 392` 且验证 `>= 500`）。
2. 新增 `tests/test_v16_advisor_upgrade.py`，全面覆盖并验证 **Python 后端 ↔ TypeScript `staticAdvisor.ts` 100% 一致性**：
   - Step 1 简称专业识别（`"大二计科，想保研，会 Python，不想卷硬件"`）+ 超前多维提取；
   - Step 2 自由补充岗位词自动推断主线（不再被卡死）+ 避坑偏好提取；
   - Step 3 区分已会技能 vs `"想学大模型"`（路由到 `interest_areas`，绝不误标为已会技能）；
   - Step 4 在 `protocol_version=5` 下自由补充正确提取 `interest_areas`、`work_styles`、`skill_level`；
   - Step 5 自由补充解析 `"每天1小时"` → `"7–12 小时"`、学业节奏、重点关切（贫困助学/当兵/入党）；
   - Step 6 自由倾诉（挂科 + 预算有限 + 苏州实习 + 纠结考研就业）触发 `supplement_responses`、`action_roadmap`、`matched_companies`、`matched_playbook`、`module_links`、`reasoning_trace` 且零薪资/零 PII 泄漏；
   - `step_notes` 回退修改不丢失、不重复拼接；
   - 自由多轮对话复合问题（研招 408 + 苏州实习 + T0 竞赛）不再短路丢失竞赛推荐；多轮指代追问（`"第一个方向怎么零基础起步"`）准确锚定；
   - 隐私与薪资护栏对 `step_notes`、`extracted_updates`、`supplement_responses`、`action_roadmap`、`reasoning_trace` 全链路生效！
3. 重新执行 `python scripts/sync_static_data.py`（自动同步 `demo-snapshot.json` 与 `data-chunks/`）。
4. 全量运行 `pytest tests/`、`python scripts/validate_data.py`、`python scripts/security_scan.py`、`npm run typecheck`、`STATIC_EXPORT=1 NEXT_PUBLIC_STATIC_DEMO=1 npm run build`，全部 0 错误通过！
