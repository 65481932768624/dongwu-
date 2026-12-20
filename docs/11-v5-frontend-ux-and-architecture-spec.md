# 东吴学途参谋（SooPath Advisor）v5.0 前端视觉交互与后端架构技术规范

> 主设计师与项目总监：Antigravity · 美学体系：「东吴钟楼 · 姑苏清砚」建筑学术工作室（Architectural Academic Studio）
> 配套执行：Codex 编码代理（`gpt-6.2-sol`, `xhigh`）& Codex 全量审查代理（`gpt-6.2-sol`, `high`）

---

## 一、后端架构升级规范（Backend & Static Parity）

### 1.1 数据加载与热更新（`backend/app/data_loader.py` + `schemas.py`）
1. **新增数据文件加载**：
   - `data/policies/financial_aid_suda.json` → `PoliciesBundle.financial_aid` + `metadata["financial_aid"]`
   - `data/policies/campus_calendar_suda.json` → `PoliciesBundle.campus_calendar` + `metadata["campus_calendar"]`
   - `data/nlu/intent_taxonomy.json` → `DataSnapshot.intent_taxonomy`
   - 新增两个岗位分片：`data/pathways/outlets_edu_lang_social_arts.json`、`data/pathways/outlets_eng_med_specialized.json`（与已有 `outlets_stem_med.json`、`outlets_biz_law_arts.json` 合并加载，保留 `outlet_id` 去重保护与最小条目告警保护）。
2. **全校 143 专业培养方案与学分计分表**：
   - `CatalogMajorItem` 新增：`semester_course_plan: list[dict]`, `major_core_skills: list[str]`, `curriculum_highlights: list[str]`。
   - `catalog_plan()`：当 `semester_course_plan` 存在时，直接构造完整 `CourseItem` 列表（含真实 `credits`、`recommended_semester`、`module`、`is_core`、`skills_gained`、`course_type`），保留 `has_detailed_dag=False` 区分精确先修 DAG 与目录学分方案，同时使 `evaluate_academic()` 能为**全部 143 个专业**精确计算已修学分、6 大模块缺口、完成率与已获技能！
   - `MajorPlan` 新增 `major_core_skills: list[str]`、`curriculum_highlights: list[str]`。
   - 同步加载全部 28 个详细先修 DAG 文件（`data/majors/*_2025.json`）。
3. **课题组 5 维完整能力矩阵**：
   - `LabSkills` 扩充：`core_tech: list[str]`, `programming_and_tools: list[str]`, `math_and_theory: list[str]`, `research_and_soft_skills: list[str]`, `nice_to_have: list[str]`, `freshman_prep_advice: str`。
   - `LabItem` 扩充：`department: str = ""`, `open_to_cross_majors: bool = True`。
   - `load_lab()` 完整保留上述全部 5 维技能，绝不丢弃！
4. **隐私与零薪资护栏（`backend/app/llm/guardrail.py` + `frontend/src/lib/privacy.ts`）**：
   - 保持对一切商业招聘薪资（`月薪/年薪/起薪/薪资/总包/年包/工资/k/月/w/年`）和个人隐私（手机号、学号、学生姓名、个人邮箱）的 100% 强拦截。
   - 明确放行官方资助与评奖政策字段（`financial_aid`, `scholarships`, `amount_reference`, `amount_or_standard`）及自然语句中的官方奖助标准（含 `奖学金|助学金|助学贷款|困难补助|学费减免|学费补偿|资助标准` 且不含商业薪资词）。

### 1.2 智能意图识别与混合语义检索（NEW: `backend/app/engines/intent_nlu.py`）
1. 基于 `data/nlu/intent_taxonomy.json` 构建多信号 NLU 分析器 `understand_query(message, profile, snapshot)`：
   - **口语/缩写/模糊表述归一化**：映射 300+ 口语词（如 `贫补/家里条件一般` → `financial_aid`，`码蹄/百度之星/天梯/刷题` → 编程算法竞赛与对应方向，`选修课学分/美育` → `curriculum_credit_rules`，`不想写代码` → 负向约束排除纯编程类）。
   - **负向排除解析（Negative Constraints）**：提取 `excluded_tags`（例如学生说“不想写代码/数学不好/不考虑出国”），在推荐岗位、方向、课题组时自动对命中排除项降权并在回复中显式尊重！
   - **多意图并行 + 模糊得分召回**：利用规范化分词 + 二元组（bigram）+ 别名加权对 143 专业 / 240+ 岗位 / 60 方向 / 205+ 课题组 / 115+ 竞赛 / 8 大政策库做全库打分，即便用户表达极模糊，也能稳定识别最相关内容并输出 `understood_signals`（前端展示为「AI 参谋这样理解你的意思」芯片条）。
   - **低置信度智能追问**：当用户表述过于笼统时，除了给出初步跨领域推荐外，主动生成 2–3 条有针对性的澄清追问按钮。

### 1.3 升级 6 步自适应诊断访谈（`backend/app/engines/advisor.py` + `frontend/src/lib/staticAdvisor.ts`）
`AdvisorIntake` 扩充（向后兼容旧字段，全部新增字段给默认值！）：
- `step: int`（1–6）
- `known_skills: list[str] = []`（**第 3 步核心：用户已经会了什么**）
- `prior_achievements: list[str] = []`（**第 3 步：已有作品/竞赛/大创/实习/四六级/学生工作**）
- `work_styles: list[str] = []`（**第 4 步：喜欢的工作方式与偏好**）
- `excluded_preferences: list[str] = []`（**第 2/4 步：明确不想做的事**）
- `academic_pace: str = ""`（**第 5 步：当前学业状态与节奏**）
- `weekly_hours: str = ""`（**第 5 步：每周可投入课外时间**）
- `special_concerns: list[str] = []`（**第 5 步：资助/奖学金/入党/转专业/学分核对等关切**）

6 步动态提问逻辑：
1. **Step 1（学籍起点）**：年级（大一～大五按学制动态裁切）+ 全校 143 专业检索。
2. **Step 2（毕业主线与排除项）**：主线意向多选（含迷茫）+ 可选排除项（如“暂不考虑纯写代码 / 暂不考虑出国”）。
3. **Step 3（你已经会了什么 ✨）**：根据 Step 1 所选专业的学科门类，从 `intent_taxonomy.json` 动态返回 12–16 个贴合该专业的「已掌握技能」速选按钮 + 「已有成果/证书」速选按钮 + 自由输入框！
4. **Step 4（兴趣方向与做事风格）**：工作方式偏好（7 选多）+ 结合本专业智能排序的细分方向速选标签 + 自由补充。
5. **Step 5（学业节奏与特别关切）**：当前学业状态 + 每周课外投入时间 + 特别关切（含「贫困助学金与勤工助学」「冲刺奖学金」「入团入党」「转专业」「大创与竞赛」「通识与美育学分」）。
6. **Step 6（自由倾诉与生成诊断）**：开放倾诉 + 场景化快捷提示芯片 → 生成全景深度诊断报告（含 `understood_signals`、`skill_gap_summary`、带技能匹配度与绿/琥珀对比标签的岗位/课题组/方向/竞赛/政策推荐）。
- 支持第 2 步后随时点击 `generate_now=true` 直接生成报告，并向后兼容旧版 4 步客户端调用。

### 1.4 双模课题组匹配引擎（`backend/app/engines/recommender.py` + `routers/api.py`）
新增参数/接口支持：`GET /api/v1/labs` 支持 `mode=all | skill_match | undecided_major_infer`、`major_id`、`known_skills`（逗号分隔）、`interests`、`college`、`q`。
- **模式 A（`skill_match`：按用户回答与已会技能匹配）**：将用户 `known_skills` + 已修课程 `skills_gained` + `interests` 与课题组 5 维完整技能集合比对，输出 `match_score (0–100)`、`matched_skills`（已具备，绿标）、`missing_skills`（进组前建议补齐，琥珀标）、`match_reason`。
- **模式 B（`undecided_major_infer`：迷茫学生 · 按本专业会学的能力反向推荐全校课题组）**：自动读取该专业 `major_core_skills` + 培养方案所有课程 `skills_gained`，与全校 29 学院 205+ 课题组的 5 维技能求交集，跨学院发掘最契合的课题组，并生成可读理由：*“你的【XX专业】培养方案将系统教授【A、B、C】，天然契合该课题组的核心要求……”*！

---

## 二、前端视觉与交互设计规范（「东吴钟楼 · 姑苏清砚」v5.0）

### 2.1 全局导航与工作台信息架构（`WorkspaceShell.tsx`）
左侧导航栏保持清晰分组、单行不折行（宽 `236px`），升级为 **4 大分组、9 个一级入口**：
1. **智能引导**
   - `AI 引导访谈参谋`（默认首页：6 步诊断访谈 + 自由多轮对话）
   - `成长工具箱与沙盘`（✨ NEW：五维能力雷达 + GPA/保研/奖助自测器 + 12个月校园日历 + 我的收藏夹与规划书导出）
2. **学业与能力探索**
   - `全专业培养方案与计分表`（143 专业交互式学分统计计分表 + 分学期勾修 + 28 专业先修 DAG）
   - `全专业岗位与自学能力库`（240+ 岗位 + 60 课外自学方向 + 按专业一键筛选 + 双轨横向 PK 对比台）
   - `全校 29 学院课题组`（205+ 团队 5 维能力清单 + 已会技能匹配 & 迷茫专业反推双模式 + 礼貌自荐信生成）
   - `全学科竞赛分档库`（115+ T0–T3 竞赛含码蹄杯/百度之星 + 84 项白名单）
3. **升学 · 体制 · 奖助政策**
   - `考研 · 保研 · 海外留学`
   - `考公 · 选调 · 入团入党`
   - `奖助学金 · 双创 · 书院`（内置「贫困助学金与资助体系」「奖学金」「大创双创」「书院与转专业」四大 Tab，全部采用「重点前置 + 详尽拆解」双层阅读架构！）

顶部工具栏新增：**「我的学途清单 (N)」徽章按钮**（随时呼出收藏抽屉，支持一键导出 Markdown / 打印 PDF 个人规划书）。

### 2.2 核心页面升级亮点设计
1. **`ConversationalHubView.tsx`**：
   - 顶部紧凑 **Studio 指标概览条**（143 专业 · 240+ 岗位 · 60 课外方向 · 205+ 课题组 · 115+ 竞赛 · 8 大政策库）。
   - 6 步进度条（带已完成松绿勾标 + 当前东吴红指示条），第 3 步按专业动态渲染「我已掌握的技能」+「已有成果」多选矩阵。
   - AI 回复顶部新增 **「AI 参谋这样理解你的意思」** 语义识别标签条（如：识别专业、识别意向、排除偏好、识别话题），以及推荐卡片上的 **技能匹配徽章（已具备 / 待补齐）** 与 **☆ 收藏按钮**。
2. **`CourseDagView.tsx`（143 专业全覆盖交互式学分统计计分表）**：
   - 顶部三联视图切换 Tabs：**「学分统计计分表（默认推荐）」 | 「分学期课程勾修表」 | 「先修依赖图谱」**。
   - **学分统计计分表**：
     - 完整表格呈现 6 大培养模块：`模块名称 | 毕业要求 | 已修学分 | 剩余缺口 | 进度条 | 状态`。
     - **苏大硬性毕业指标核验面板**：实时核验 ①总学分、②通识选修 ≥10 学分（其中**文化与艺术 / 美育类 ≥2 学分**）、③新生研讨课、④劳动教育 1 学分、⑤创新创业学分折抵（0–10学分）；提供「手动补录通选 / 美育 / 双创已修学分」数字输入槽（持久保存到 `localStorage`），总计分表实时重算！
     - **分学期课程勾修表**：支持全部 143 个专业按学期/模块筛选，一键勾选「前 N 学期必修课」，逐门打勾即时联动计分表与已获技能！
3. **`PoliciesHubView.tsx`（前面政策重点 + 后面政策详细总结）**：
   - 每个政策板块顶部渲染醒目的 **「政策重点速览（Policy Highlights）」**：东吴红/湖蓝左强调边框卡片网格，3–6 条核心结论 + 时间窗口/标准徽章，30 秒读完重点！
   - 下方渲染结构化的 **「政策详细总结（Detailed Policy Breakdown）」**：支持「全部展开 / 折叠」按钮，分块清晰呈现适用资格、完整办理流程时间轴、材料清单（Checklist 样式）、金额/加分对照表、常见避坑提示（银杏琥珀提醒条）与官方溯源链接。
   - 「贫困助学金与资助体系」Tab 清晰展示苏大 8 合 1 资助全貌（困难认定→国家助学金→国家励志→助学贷款→绿色通道→勤工助学→临时/暖心补助→兵役/基层补偿），并附「正式申请请前往苏大智慧资助系统」边界提示。
4. **`ResearchLabsView.tsx`**：
   - 顶部增加三态推荐模式切换器：**「全部 29 学院浏览」 | 「按我已会技能精准匹配」 | 「我比较迷茫 · 按本专业将学能力推荐」**。
   - 详情区以清晰 5 维卡片列出课题组全部能力要求：`核心专业技术`、`编程语言与软件/仪器工具`、`数理与理论先修`、`科研规范与软实力`、`进阶加分项` + `大一至大三进组路径`，并对命中用户已有技能或本专业将学能力的标签高亮松绿底色！
5. **`CareerAndSkillsHubView.tsx` + 双轨横向 PK 对比台**：
   - 支持「一键筛选本专业对口岗位 / 本专业适配课外方向」。
   - 每张岗位/方向卡新增 **「加入对比」** 按钮（最多选 2 项），底部浮现干净的对比栏，点开弹窗即可并排 PK：核心要求、重合技能（松绿）、各自独有技能（湖蓝 vs 东吴红）、推荐作品与匹配竞赛！
6. **`GrowthToolboxView.tsx`（全新互动工具箱）**：
   - **面板 A · 五维能力雷达图（Recharts `RadarChart`）**：对比「我当前能力（基于已勾修课程+访谈已会技能）」与「我的目标路线基准」，下方给出一键跳转补短板链接。
   - **面板 B · 苏大 4.0 GPA 试算 & 保研/奖助资格自测器**：输入单科或直接导入本专业课程估算 GPA；调节排名百分比、志愿时长（对比 36h 校奖红线）、四六级、挂科情况、困难认定档次，实时反馈各奖学金/助学金/推免通道达标情况与差距提示。
   - **面板 C · 苏大全学年 12 个月关键节点日历**：按月份与目标类别筛选，高亮当前月份（12月）与近期重点事项（期末/四六级/国考省考/码蹄杯·蓝桥杯报名/大创准备等）。
   - **面板 D · 我的学途清单与规划书导出**：集中管理全站收藏的岗位/方向/课题组/竞赛/政策，一键下载 `.md` 规划书或调用浏览器打印输出 PDF。

### 2.3 静态演示端 100% 同步（Static Demo Parity）
- `scripts/sync_static_data.py` 打包所有新增数据（28 详细 DAG + 143 目录含分学期课程 + 240+ 岗位 + 60 方向 + 205+ 课题组 + 115+ 竞赛 + 8 政策含贫困助学金与校园日历 + NLU 意图词典）至 `frontend/public/demo-snapshot.json`。
- `frontend/src/lib/staticAdvisor.ts` 与 `frontend/src/lib/staticDemo.ts` 完整对齐 6 步访谈、模糊意图识别、双模课题组推荐、143 专业学分计分计算与全部新接口。
