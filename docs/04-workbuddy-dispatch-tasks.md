# WorkBuddy 外派任务清单（CodeBuddy Code 批量协同包）

> **致 Trae 总监与 WorkBuddy**：本清单拆出适合批量、规则明确、可独立采编与清洗的重复工作，由总监转交 **WorkBuddy** 与 Antigravity 主代理开发并行推进。
> **核心铁律**：① **严禁任何薪资内容**；② **严禁编造导师邮箱、论文、群号、报名费与日期**；③ 实验室联系仅采集学院官网**公开工作邮箱**，严禁收集个人手机；④ 查不到的字段一律填写 **`"未检索到公开信息"`** 并把 `confidence_status` 设为 `"待核实"` 或 `"未检索到"`。

---

## 任务 WB-1：苏州大学 6 专业公开培养方案结构化整理

* **优先级**：高（支撑全 6 专业学业底座与转专业算账）
* **截止时间**：**2026-12-23 前**（赶在 12-25 Gate 1 结束前完成首批入库核验）
* **输入来源**：
  * 苏州大学教务处官网（`https://jwc.suda.edu.cn/`）及以下 6 学院官网公开发布的本科人才培养方案（2024/2025级最新公开版本优先，若个别学院未公开最新级则标明实际公开年级）：
    1. `cs_2025`：计算机科学与技术（`https://scst.suda.edu.cn`）
    2. `ai_2025`：人工智能（未来科学与工程学院官网公开专业培养信息）
    3. `finance_2025`：金融学（`https://sxy.suda.edu.cn`）
    4. `math_2025`：数学与应用数学（`https://math.suda.edu.cn`）
    5. `chinese_2025`：汉语言文学（`https://wxy.suda.edu.cn`）
    6. `law_2025`：法学（`https://law.suda.edu.cn`）
* **输出目录与格式**：`E:\dongwu_xuetu\data\majors\<major_id>.json`（每专业 1 个 JSON 文件，共 6 个）
* **必须遵循的 JSON 字段模板**：
```json
{
  "major_id": "ai_2025",
  "major_name": "人工智能",
  "college_name": "未来科学与工程学院",
  "college_url": "https://...",
  "plan_year": "2025级（或实际查到的公开年份）",
  "total_credits_required": 160,
  "source_url": "https://...",
  "collected_at": "2026-12-XX",
  "confidence_status": "已核实",
  "disclaimer": "仅供参考，最终学分与毕业审核以苏州大学教务处及学院最新培养方案为准",
  "module_requirements": [
    { "module_id": "public_req", "module_name": "公共基础必修", "min_credits": 32, "note": "含思政、大学英语等" }
  ],
  "courses": [
    {
      "course_id": "AI101",
      "course_name": "高等数学A(1)",
      "credits": 5.0,
      "semester_suggested": 1,
      "module_id": "math_science",
      "difficulty_load": 4,
      "prerequisites": [],
      "skills_covered": ["微积分基础", "数学基础"],
      "is_core": true
    }
  ],
  "transfer_equivalences": [
    { "source_course_keyword": "高等数学", "target_course_id": "AI101", "equivalent": true, "reason": "同级别理工高数学分互认" }
  ]
}
```
* **验收标准**：
  1. 每个专业至少包含完整核心必修课与模块要求，学分合计逻辑自洽；
  2. 每文件必须含可访问核查的 `source_url` 与 `collected_at`；
  3. 仅对某学院官网未公开发布完整课程表时，标注 `confidence_status: "待核实"` 并附上所参考的公开教学计划页链接。

---

## 任务 WB-2：苏大 6 专业 50–70 个科研实验室/课题组公开库批量采编

* **优先级**：最高（支撑系统核心差异化亮点）
* **截止时间**：**2026-12-24 前完成首批 30 组（含 AI/计算机完整）；2027-01-05 前补齐 50–70 组**
* **采集范围**：上述 6 专业对应学院各采编 **8–12 个**公开科研课题组/研究团队，共计 **50–70 个**。
* **输入来源**：6 学院官网“师资队伍 / 科学研究 / 科研团队 / 重点实验室”公开页 + 公开学术检索库（CNKI / IEEE / arXiv / Google Scholar / DBLP 公开页面，**注明库名和检索日**）。
* **输出目录与格式**：`E:\dongwu_xuetu\data\labs\labs_batch_wb.json`（或分学院 `labs_<major>.json`，结构一致）
* **必须遵循的 JSON 字段模板**：
```json
{
  "lab_id": "lab_ai_01",
  "lab_name": "课题组或研究团队全称（官网公开名称）",
  "college_name": "未来科学与工程学院",
  "majors": ["ai_2025", "cs_2025"],
  "research_summary_plain": "用1-2句大白话说明老师团队实际在研究什么、做什么应用",
  "keywords": ["计算机视觉", "具身智能"],
  "advisor_name": "导师姓名",
  "advisor_title": "教授/副教授/讲师",
  "public_work_email": "官网公开工作邮箱（严禁填个人手机；查不到填 未检索到公开信息）",
  "recent_papers": [
    {
      "title": "近3年代表作或成果标题（仅填实际检索到的）",
      "venue_or_source": "期刊/会议/官网成果报道",
      "year": 2025,
      "db_source": "IEEE Xplore / CNKI / 学院官网新闻",
      "retrieved_at": "2026-12-XX"
    }
  ],
  "required_skills": ["Python编程", "深度学习基础", "科研英语"],
  "recruitment_info": "官网明示的招募方式，无明文写明时填 未检索到公开招募细则，建议通过公开工作邮箱礼貌咨询",
  "suitable_grades": "大二及以上本科生（或 未检索到明确年级限制，建议咨询导师）",
  "cross_major_friendly": true,
  "source_url": "https://...（必须为具体师资/实验室页面链接）",
  "collected_at": "2026-12-XX",
  "confidence_status": "已核实",
  "verified_by": "WorkBuddy采集-待人工抽检",
  "disclaimer": "以上信息均整理自公开网页，以苏州大学及各学院官网最新公布信息为准"
}
```
* **验收标准**：
  1. 6 专业每专业不少于 8 个课题组，总数落于 **50–70 个**区间；
  2. 正则扫描验证 **0 个手机号、0 个微信个人号**；工作邮箱只允许 `@suda.edu.cn` 等官方公开工作域或 `"未检索到公开信息"`；
  3. 每条近 3 年论文必须附带 `db_source` 与 `retrieved_at`，严禁杜撰不存在的论文；
  4. 无死链检查：所有 `source_url` 合法可解析。

---

## 任务 WB-3：高教学会 84 项白名单目录录入 + 25–35 核心赛事校本化核验

* **优先级**：高
* **截止时间**：**2026-12-24 前完成 84 项全表；2027-01-03 前完成 25–35 核心赛事细则核验**
* **输入来源**：
  * 中国高等教育学会最新公开的《全国普通高校大学生竞赛分析报告》竞赛目录（84 项目录完整版）；
  * 各竞赛全国官网 + 苏州大学创新创业学院 (`https://cxcy.suda.edu.cn/`) + 教务处 (`https://jwc.suda.edu.cn/`) 公开通知页。
* **输出目录与格式**：
  1. `E:\dongwu_xuetu\data\competitions\whitelist_catalog_84.json`（完整 84 项索引表，含 `whitelist_version_year`、`snapshot_date`）
  2. `E:\dongwu_xuetu\data\competitions\core_competitions.json`（适配 6 专业的 **25–35 项核心赛事**详情）
* **核心赛事 JSON 字段模板**：
```json
{
  "comp_id": "comp_mcm_01",
  "whitelist_rank_index": 5,
  "name": "全国大学生数学建模竞赛",
  "organizer": "中国工业与应用数学学会",
  "category": "数理建模与交叉应用",
  "registration_window": "往届参考：每年6-9月（以2026/2027届官网及校内通知为准）",
  "competition_window": "往届参考：每年9月（以当届官网通知为准）",
  "recognition_level": "中国高等教育学会84项白名单竞赛目录内赛事（校内分级未检索到公开最新文件，以教务处目录为准）",
  "registration_fee": "未检索到统一固定标准，以当届官网及校内通知为准（可能变动）",
  "recommended_majors": ["math_2025", "cs_2025", "ai_2025", "finance_2025"],
  "cross_major_team_roles": [
    { "major_id": "math_2025", "role_suggestion": "数学建模与公式推导" },
    { "major_id": "cs_2025", "role_suggestion": "算法编程求解与可视化" },
    { "major_id": "chinese_2025", "role_suggestion": "竞赛论文规范写作与排版" }
  ],
  "suda_notice_channel": "苏州大学创新创业学院 / 教务处 / 数学科学学院官网通知",
  "suda_notice_url": "https://cxcy.suda.edu.cn/",
  "suda_qq_group": "未检索到公开信息，请以校内教务处/创新创业学院/承办学院官方通知为准",
  "skills_boosted": ["数学建模", "Python/MATLAB编程", "学术论文写作"],
  "prep_weeks_recommended": 8,
  "source_url": "https://...",
  "collected_at": "2026-12-XX",
  "confidence_status": "已核实",
  "disclaimer": "比赛时间、费用及校内群号可能随届次变动，以官方最新通知为准"
}
```
* **验收标准**：
  1. `whitelist_catalog_84.json` 必须明确标注 `whitelist_version_year`（如“2023/2024版现行84项目录”）与 `snapshot_date`；
  2. 核心库包含 **25–35 项**赛事，覆盖文科（汉语言文学、法学）、经管（金融学）、理工（数学、计算机、人工智能）；
  3. 严禁出现杜撰的 QQ 群号或杜撰报名费；无公开信息处必须统一为 `"未检索到公开信息..."`。

---

## 任务 WB-4：批量校验、格式清洗与文档排版检查

* **优先级**：中（贯穿 Gate 1–Gate 4）
* **截止时间**：每次数据入库后 24 小时内跑批回报
* **执行动作**：
  1. 运行 `python scripts/validate_data.py` 批量检验 `data/` 下全部 JSON 文件的字段完整性、置信状态枚举合法性、手机号/薪资敏感词零命中；
  2. 产出汇总校验报告 `E:\dongwu_xuetu\docs\data_validation_report.md`（列出各专业已核实条数、待核实条数、未检索到字段占比及死链检查结果）；
  3. Gate 4 前协助核对《作品信息表》《部署与复现说明》《AI 工具使用与团队贡献说明》排版格式。
