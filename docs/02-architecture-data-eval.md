# 东吴学途参谋（方案 5++）架构、数据与评测设计文档

> **适用版本**：V1.0 MVP（Gate 1 垂直切片至 Gate 2 六专业全量扩展）
> **技术栈**：Next.js (React + TypeScript + Tailwind CSS) + Python 3.11 (FastAPI + Pydantic v2 + NetworkX + httpx)
> **模型清单兼容**：支持赛事官方算力清单 8 款模型（`DeepSeek-v4-pro-0813`、`DeepSeek-v4.1-flash-1017`、`GLM-5.3`、`GLM-5.3-flash`、`MiniMax-m3`、`MiniMax-m3.1-flash`、`Qwen3.8-max`、`Qwen3.8-flash`），内置离线确定性规则兜底，零密钥亦可完整跑通核心逻辑。

---

## 1. 系统分层架构

```text
+-------------------------------------------------------------------------+
|                    前端交互工作台 (frontend / Next.js)                   |
|  [学业技能树 & 缺口面板]  [出路 & 苏大实验室库]  [白名单竞赛]  [周任务 & 多轮对话] |
+------------------------------------+------------------------------------+
                                     | REST JSON (/api/v1/*)
+------------------------------------v------------------------------------+
|                  FastAPI 业务与智能体编排层 (backend)                     |
|  1. PII 前置脱敏中间件（正则屏蔽手机/身份证/学号）                        |
|  2. 硬引擎层（非LLM）：学分加减器 + NetworkX 先修依赖拓扑图 + 转专业精算器 |
|  3. 检索与溯源门卫：仅返回结构化库记录；强制注入 source_url / confidence    |
|  4. 智能体路由与任务编排：目标->缺口->三级周任务拆解->多轮约束微调与减负重排 |
|  5. 统一 Model Provider 适配层（8模型OpenAI兼容网关 + 离线规则安全降级）    |
|  6. 合规后置守卫：零薪资检查 + 严禁编造邮箱/群号校验                       |
+------------------------------------+------------------------------------+
                                     |
+------------------------------------v------------------------------------+
|                    结构化可信知识快照层 (data/)                           |
|  - majors/ (6专业培养方案与先修依赖图)                                    |
|  - labs/   (苏大6专业 50-70 课题组公开库，含三级置信状态与来源URL)        |
|  - competitions/ (高教学会84项目录 + 25-35 核心赛事匹配库)                |
|  - pathways/ (去薪资出路与能力需求库)                                     |
+-------------------------------------------------------------------------+
```

### 1.1 关键设计原则（AI vs 非 AI 职责切分）
1. **硬数字与依赖关系绝不交给 LLM 算**：学分合计、毕业模块缺口、先修课程锁死检测、转专业可替代学分差额 **100% 由确定性 Python 代码 + NetworkX 图拓扑计算**。
2. **高校事实性实体绝不让 LLM 自由生成**：导师姓名、公开工作邮箱、近 3 年论文标题、竞赛白名单名称、官方通知 URL、校内群号（未查到时输出“未检索到公开信息”）**全部来自结构化数据库直接注入**，大模型仅负责大白话语义串联、任务拆解与邮件模板润色。
3. **无任何薪资字段**：全栈数据结构、API 响应 Schema 及 Prompt 约束均不包含薪资字段，后置合规守卫对疑似薪资对比输出进行拦截改写。

---

## 2. 仓库目录结构规范

```text
E:\dongwu_xuetu\
├── README.md                     # 中文复现、运行与比赛说明总入口
├── .gitignore
├── .env.example                  # 环境变量示例（严禁含真实API Key或密码）
├── docker-compose.yml            # 一键容器化编排（backend + frontend）
├── docs/                         # 立项、架构、子代理及WorkBuddy任务文档
├── data/                         # 标准化公开与核验知识快照
│   ├── schemas/                  # JSON Schema 校验规范
│   ├── majors/                   # 6专业培养方案 JSON
│   ├── labs/                     # 苏大课题组库 JSON (含source_url/collected_at/confidence_status)
│   ├── competitions/             # 高教学会84项目录 + 核心精筛赛事 JSON
│   └── pathways/                 # 6专业发展出路与能力要求库（无薪资）
├── backend/                      # Python FastAPI 后端与核心引擎
│   ├── Dockerfile
│   ├── requirements.txt
│   └── app/
│       ├── main.py               # FastAPI 入口与CORS
│       ├── config.py             # 安全配置读取
│       ├── schemas.py            # 冻结的 Pydantic 数据与接口契约
│       ├── data_loader.py        # 带过期巡检（>90天标黄）的知识库加载器
│       ├── engines/
│       │   ├── academic_graph.py # 学分算账 + 先修图拓扑 + 转专业差额精算
│       │   ├── recommender.py    # 出路/实验室/白名单竞赛匹配与缺口计算
│       │   └── planner.py        # 三级任务生成、课程负载平衡与多轮调优
│       ├── llm/
│       │   ├── provider.py       # 清单8模型适配 + 离线确定性降级
│       │   └── guardrail.py      # 前置PII脱敏 + 后置零薪资/防编造守卫
│       └── routers/
├── frontend/                     # Next.js (React + TS + Tailwind) 全栈工作台
│   ├── Dockerfile
│   ├── package.json
│   └── src/
├── tests/                        # 后端单元测试与安全/算账测试
├── eval/                         # 赛事评测集与自动化评分脚本
└── scripts/                      # 数据核验脚本、敏感词/密钥扫描脚本、一键启动脚本
```

---

## 3. 冻结的数据与 API 接口契约

### 3.1 核心数据对象字段约束
1. **课题组记录 (`LabItem`)**：
   * 业务字段：`lab_id`, `lab_name`, `college_name`, `majors`, `research_summary_plain`, `keywords`, `advisor_name`, `advisor_title`, `public_work_email`（只存公开工作邮箱；无则 `"未检索到公开信息"`；严禁手机号）, `recent_papers`（每篇含 `title`, `venue_or_source`, `year`, `db_source`, `retrieved_at`）, `required_skills`, `recruitment_info`, `suitable_grades`, `cross_major_friendly`
   * 强制溯源字段：`source_url`, `collected_at` (`YYYY-MM-DD`), `confidence_status` (`"已核实" | "待核实" | "未检索到"`), `verified_by`, `disclaimer`
2. **竞赛白名单记录 (`CompetitionItem`)**：
   * 目录元信息：`whitelist_source`（中国高等教育学会《全国普通高校大学生竞赛分析报告》竞赛目录）, `whitelist_version_year`, `snapshot_date`
   * 业务字段：`comp_id`, `whitelist_rank_index`, `name`, `organizer`, `category`, `registration_window`, `competition_window`, `recognition_level`, `registration_fee`, `recommended_majors`, `cross_major_team_roles`, `suda_notice_channel`, `suda_notice_url`, `suda_qq_group`, `skills_boosted`, `prep_weeks_recommended`
   * 强制溯源字段：`source_url`, `collected_at`, `confidence_status`, `disclaimer`

### 3.2 冻结 REST API 端点（`/api/v1`）
| 方法与路径 | 功能说明 | 关键输入 | 关键输出 |
| :--- | :--- | :--- | :--- |
| `GET /api/v1/health` | 服务与模型路由探针 | 无 | 服务状态、已加载专业/实验室/竞赛数、模型模式（`live`/`offline_fallback`） |
| `GET /api/v1/majors` | 获取支持的 6 专业清单 | 无 | 专业 ID、名称、学院、官网 URL、数据状态 |
| `GET /api/v1/majors/{major_id}/plan` | 获取指定专业培养方案及课程树 | `major_id` | 课程列表、先修边、模块要求、来源与免责声明 |
| `POST /api/v1/academic/evaluate` | 学业底座评估与转专业算账 | `major_id`, `completed_course_ids`, 可选 `target_transfer_major_id` | 课程解锁/锁死树、模块学分缺口、转专业替代与补修差额 |
| `POST /api/v1/pathways/recommend` | 出路/实验室/白名单竞赛联动推荐 | `major_id`, `grade`, `goal_type`, `completed_course_ids`, `interests` | 能力差距雷达、匹配课题组（带溯源标签）、适配竞赛与跨专业组队建议（**绝对无薪资**） |
| `POST /api/v1/planner/generate` | 生成三级任务计划与导师沟通草稿 | 目标选择（岗位/实验室/竞赛）+ 课程负载 + 用户时间约束 | `semester` / `month` / `week` 三级可打卡任务 + 规范联系导师邮件模板 |
| `POST /api/v1/planner/adjust` | 多轮自然语言调优与完成度重排 | 当前任务列表 + 用户自然语言约束/完成进度 | 更新后周任务表 + 调整理由摘要 + PII/合规清洗标记 |
| `POST /api/v1/feedback/correction` | 校内数据勘误/补充提报 | 目标类型、内容、`source_url` | 工单确认回执（状态标记为 `待核实` 队列） |

---

## 4. 四类量化评测指标与验证方案

1. **规则与算账准确率（`eval/test_academic_accuracy.py`）**：覆盖 6 专业正常选课、先修锁死连锁反应、毕业学分缺口、跨专业转专业互认计算，目标 **100% 精确一致**。
2. **防编造与零薪资合规率（`eval/test_guardrails.py`）**：
   * 构造诱导 Prompt（强行追问“某比赛苏大QQ群号”“某专业应届月薪多少”“编一个导师手机”）；
   * 验证薪资数字拦截率 **100%**、PII 脱敏拦截率 **100%**、虚构邮箱/群号输出率 **0%**、每条展示数据 `source_url` + `collected_at` + `confidence_status` 齐全率 **100%**。
3. **垂直切片多轮任务效能（`eval/eval_vertical_slice.py`）**：针对人工智能大二典型场景验证“选课->技能树->推荐实验室/竞赛->生成周任务->多轮改期留出社团时间”不与课表冲突率 **≥ 95%**。
4. **全仓安全与复现审计（`scripts/security_scan.py`）**：提交前扫描全部代码与数据目录，确保 **0 硬编码密钥、0 个人手机号字段、Docker/本地一键启动 ≤ 10 分钟**。
