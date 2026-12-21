# 东吴学途参谋（SooPath Advisor）v7.0 项目总监全景升级方案与设计规范

> **版本**：v7.0（硬核竞赛提档 × 沉浸交互沙盘 × 深度求职赋能 × 全站生态联动）  
> **设计负责人**：项目总监 / 前端主设计师  
> **日期**：2026-12-21  
> **前置基线**：v6.0（HEAD `ca706e0`，51 份合规数据，68 项单元测试通过，0 商业薪资、0 隐私泄露）

---

## 一、v7.0 核心升级目标（直击用户三大指令）

1. **强硬技术赛事全面提档至 T0（顶尖硬核）**：将西门子杯、电赛（奇/偶双年）、智能车（含室外专项）、中国机器人大赛（CRC）、码蹄杯、百度之星以及同档硬核工科/算法/芯片/网安国赛（RoboCon、嵌入式芯片赛、集创赛、全国信息安全赛 CISCN、工训赛、CCF CSP、中国软件杯）统一纳入 **T0 顶尖硬核**，并新增「硬核赛道标签 + 定级依据 + 竞赛进阶阶梯」。
2. **彻底重构三大互动体验（告别单调）**：
   - **东吴四年人生模拟器 v7.0**：从“8 步纯文字问答”升级为“**出身选择 + 天赋抽卡（4选2）+ 40张主线/条件链式/学科专属事件 + 能力检定风险博弈 + 学期自由行动槽 + 履历背包 + 8学期成长曲线 + 16种稀有度结局收集图鉴**”。
   - **30 秒破冰实验室 v7.0**：从“8 题裸奔数字”升级为“**双模式（8题极速 / 12题深度）情景盲盒 + 答题即时洞察气泡 + Recharts 6 维罗盘雷达图 + 16 个东吴专属原型护照（地标/超能力/盲区/最佳拍档/一周微行动/对口岗位）+ 原型图鉴墙**”。
   - **人生十字路口 AI 辩论台 v7.0**：从“静态正反两框”升级为“**14 场苏大高频两难 + 3 回合沉浸式攻防剧场（立论→质询→终极拷问）+ 论点戳中投票 + 5 维交互式权重滑块动态天平裁判 + 过来人双视角复盘 + 可勾选 14 天低成本试错任务卡 + 12 主题智能自定义辩题生成器**”。
3. **全模块深度优化——重中之重：工作与工作岗位（Career & Jobs Hub v7.0）**：
   - 为全库 **260 个零薪资岗位**全面注入 **12 项实战求职情报**（学历门槛与本硕差异、跨专业转入难度与桥梁、苏州工业园区/长三角生态适配、真实工作一天、3–4 轮校招笔面试真题与答题思路、2 条 STAR 简历示范、3–5 年晋升与横向转岗通道、真实劝退与避坑点、3 项作品集验收清单）。
   - 前端升级为「**智能技能匹配排序 + 5 视角快筛 + 5 标签页求职备战舱 + 面试真题展开自测 + 竞赛/课题组/方向四库联动**」。
   - 同步升级培养方案（课程→对口岗位联动）、课题组（岗位反查课题组 + 4 校区快捷统计）、竞赛（T0 硬核子赛道 + 年级打怪路线）、成长驾驶舱（全景进度汇总 + 12 枚勋章）、AI 参谋（v7.0 新意图识别与岗位直达）与 `Ctrl+K` 全站秒搜。

---

## 二、红线与兼容性铁律（全员必须遵守）

- **零商业薪资铁律（绝对红线）**：`data/pathways/outlets*.json`、`data/interactive/v6_experiences.json`、`data/competitions/core_competitions.json` 及所有前端提示文案中，**严禁**出现任何商业岗位月薪/年薪/起薪/薪资/薪酬/年包/底薪/工资/收入/k/w/元/月等字样或数字。岗位价值通过「技术壁垒、产业生态、成长天花板、核心竞争力、职业双通道」表达！
- **零隐私泄露铁律**：严禁手机号、真实学生姓名/学号、非 `@suda.edu.cn` 私人邮箱。
- **零编造与可溯源铁律**：保留每条记录的 `source_url`（合法 `https://`）、`collected_at`（`2026-12-21`）、`confidence_status`（`已核实` / `待核实` / `未检索到`）。
- **向后兼容铁律**：v6.0 既有的全部 68 项单元测试与 API 字段必须 100% 兼容，所有 v7.0 新增字段均为 additive（新增字段带安全默认值），旧客户端/旧测试用例不会崩溃。

---

## 三、数据契约规范（v7.0 Schema 增量）

### 3.1 `data/competitions/core_competitions.json`（175 项竞赛，T0 扩充至 26 项）

- **必须为 T0 的 26 项顶尖硬核赛事清单**：
  - 既有保持 T0（13 项）：`comp_cisc`, `comp_tzb_xue`, `comp_icpc`, `comp_cumcm`, `comp_nuedc`, `comp_nuedc_even_ti`, `comp_robomaster`, `comp_ccpc`, `comp_ccf_ccsp`, `comp_med_skills`, `comp_art_showcase`, `comp_yau_math`, `comp_qiangwang`
  - 本次由 T1 提档至 T0（13 项强硬技术王牌）：
    1. `comp_siemens`（“西门子杯”中国智能制造挑战赛 CIMC）
    2. `comp_smartcar`（全国大学生智能汽车竞赛—原飞思卡尔/恩智浦杯）
    3. `comp_smartcar_outdoor`（全国大学生智能汽车竞赛—室外专项赛）
    4. `comp_robocup`（中国机器人大赛暨 RoboCup 机器人世界杯中国赛 CRC）
    5. `comp_robocon`（全国大学生机器人大赛—RoboCon）
    6. `comp_matibei`（“码蹄杯”全国大学生程序设计大赛—本科院校赛道）
    7. `comp_baidu_star`（“百度之星”程序设计大赛 Astar）
    8. `comp_embedded`（全国大学生嵌入式芯片与系统设计竞赛）
    9. `comp_cic`（全国大学生集成电路创新创业大赛—集创赛）
    10. `comp_ciscn`（全国大学生信息安全竞赛）
    11. `comp_gcxl`（中国大学生工程实践与创新能力大赛—原工训赛）
    12. `comp_ccf_csp`（CCF CSP 计算机软件能力认证）
    13. `comp_sw_cup`（“中国软件杯”大学生软件设计大赛）
- 每条竞赛新增 2 个字段（全部 175 条全覆盖）：
  - `hard_tech_track`: 取值限定为以下 6 类之一：
    - `"算法与程序设计"`
    - `"硬件电路与智能车"`
    - `"机器人与智能制造"`
    - `"芯片与网络安全"`
    - `"科研双创与数理建模"`
    - `"医学人文艺体与专业技能"`
  - `tier_reason`: 1 句精准说明为什么定级为 T0/T1/T2/T3（对 T0 重点阐明其硬核工程/算法/芯片壁垒、头部科技企业简历直通价值与苏大保研综测分量）。
- 提档至 T0 的赛事同步将 `tier` 改为 `"T0"`、`tier_label` 改为 `"顶尖硬核（企业与保研王牌）"`、`enterprise_recognition` 统一核校为 `"极高"`。

### 3.2 `data/interactive/v6_experiences.json`（保持文件名与顶级 6 键兼容，版本升至 `7.0`）

1. **`life_simulator`**（保留 `title`, `subtitle`, `recommended_cards_per_semester`, `play_mode_note`, `initial_stats`, `stat_meta`, `energy_penalty_rule`, `semester_decks`, `endings`，并深度扩充）：
   - 新增 `origins`（6 个苏大专属出身，每项含 `origin_id`, `name`, `campus`, `badge`, `description`, `stat_bonus` [5维增量], `starting_item` [初始履历道具], `passive_note`）
   - 新增 `talents`（12 个苏大特色天赋词条，每项含 `talent_id`, `name`, `rarity` [`SSR`|`SR`|`R`], `description`, `effect_type` [`semester_energy`|`stat_multiplier`|`check_bonus`|`burnout_shield`|`flat_bonus`], `effect_payload`）
   - 新增 `semester_actions`（4 个每学期可选校园微行动：`action_id`, `title`, `location`, `description`, `deltas`）
   - 扩充 `semester_decks` 至 **40 张事件卡**（保留原 24 张 ID `s1_e1`..`s8_e3` 兼容，新增 16 张高质量事件卡）：
     - 每张卡新增 `campus_scene`（苏大具体地标场景，如「天赐庄红楼银杏大道」「独墅湖炳麟图书馆 4F」「阳澄湖智能车联合实验室」）、`discipline_group`（`"all"` | `"stem_hard"` | `"med_bio"` | `"biz_law"` | `"humanities_art"`）、可选 `require_flag` / `forbid_flag`（实现真正跨学期链式剧情！如 `lab_joined`, `did_military`, `national_award`, `cadre_role`, `global_exchange`, `art_credit_done`）。
     - 部分高回报选项新增 `skill_check`：`{ stat: LifeStat, threshold: number, success_text: string, success_deltas: LifeStats, fail_text: string, fail_deltas: LifeStats }` 与 `grants_item?: string`（点亮履历背包徽章，如「实验室门禁卡」「T0 国赛奖杯」「美育 2 学分绿灯」「入党积极分子证」「园区大厂实习 Offer」）。
   - 扩充 `endings` 至 **16 种毕业结局**（保留原 12 种并新增 4 种稀有/彩蛋结局，如「T0 硬核极客双收王」「携笔从戎荣耀复学星」「跨专业破壁独角兽」「延毕预警惊险上岸党」），每项新增 `rarity` (`"SSR"` | `"SR"` | `"R"`) 与 `unlock_hint`（未解锁时在图鉴墙显示的神秘线索！）。

2. **`persona_quiz`**（保留 `title`, `subtitle`, `dimensions`, `questions`, `archetypes`，深度升级）：
   - 扩充 `questions` 至 **12 题**（前 8 题标记 `mode: "quick"` 用于 30 秒极速版，全部 12 题用于深度版），每题新增 `scene_tag`（苏大校园微场景）与每选项新增 `micro_reaction`（选后即时弹出的 1 句东吴学长犀利共鸣/洞察）。
   - 扩充 `archetypes` 至 **16 个东吴专属原型**，每个原型新增：
     - `campus_landmark`（苏大专属坐标）
     - `rarity_tag`（性格类型标签）
     - `superpowers`（3 条核心优势）
     - `blind_spots`（2 条大一容易踩的坑）
     - `best_partner_ids`（2 个最佳搭档 `archetype_id`）+ `partner_synergy_note`（互补组队理由）
     - `first_week_micro_actions`（3 条本周零门槛破冰小任务）
     - `career_fit_summary`（1 句适配职业集群总结）

3. **`crossroads_debates`**（扩充至 **14 场经典苏大两难**）：
   - 保留原有全部字段（`debate_id`, `title`, `option_a`, `option_b`, `pro_a`, `cost_a_and_pro_b`, `decision_matrix`, `two_week_experiment`, `related_policy_tabs`）。
   - 每场新增：
     - `category`（5 类之一：`"升学博弈"` | `"竞赛与科研"` | `"求职与地域"` | `"转专业与体制"` | `"军旅与留学"`）
     - `hook_question`（一句话直击痛点的开场引入）
     - `debater_a` / `debater_b`（拟人化正反辩手称号，如 `{ name: "东吴钟楼战略派", stance: "..." }`）
     - `rounds`（**3 回合交锋数组**：`[{ round_no: 1|2|3, round_title: "开篇立论"|"尖锐质询与拆台"|"终极底线拷问", point_a: { id, claim, evidence }, point_b: { id, claim, evidence } }]`）
     - `weight_axes`（**4 个交互式天平滑块维度**：`[{ axis_id, label, low_label, high_label, favors_when_high: "a"|"b" }]`）
     - `senior_stories`（`{ chose_a: { persona, story, takeaway }, chose_b: { persona, story, takeaway }, pitfall_warning: string }`）
     - `experiment_checklist`（**3 阶段可勾选 14 天实验卡**：`[{ phase: "Day 1-3"|"Day 4-7"|"Day 8-14", task: string, criterion: string }]`）

4. **`achievement_badges`**（扩充至 **12 枚勋章**，保留原有 8 枚 ID 不变，新增 4 枚：`t0_hunter`, `career_ready`, `ending_collector`, `debate_master`）。

### 3.3 `data/pathways/outlets_*.json`（260 个岗位全量深度升级，100% 零薪资）

每条岗位记录保留原有全部 18 个字段，并新增以下 **12 个实战求职情报字段**：
- `degree_preference`: `"本科直通"` | `"本硕兼收（本科可冲）"` | `"建议读研深造"`
- `degree_note`: string（40–90 字，写清本科生与硕士生在岗位的具体入场策略与差异，绝不含薪资）
- `cross_major_difficulty`: `"跨专业友好"` | `"需补核心基础"` | `"强专业壁垒"`
- `cross_major_bridge`: string（非本专业同学如何补课/做项目转入此岗）
- `suzhou_ecosystem_fit`: `"苏州优势集群"` | `"长三角高需求"` | `"全国通用岗"`
- `suzhou_cluster_note`: string（结合苏州工业园区/高新区/长三角重点产业或公共系统的校招生态特点）
- `daily_workflow`: list[str]（3–4 条真实工作日常，打破信息差）
- `interview_rounds`: list[`{ round: string, focus: string, sample_questions: list[{ q: string, tip: string }] }`]（3 轮：如笔试/专业测评、技术/业务一面、项目/综合终面，每轮 2 道高频真题及高分思路，严禁谈薪！）
- `resume_star_examples`: list[str]（2 条示范性 STAR 简历写法，可直接改写进大三/大四简历）
- `career_ladder`: list[str]（3 阶段发展与横向拓展路线，如 `["应届入门：...", "3年进阶：...", "5年+专家/管理/转岗：..."]`）
- `reality_check_pitfalls`: list[str]（2–3 条入行真实门槛、辛苦点或误区避坑）
- `portfolio_checklist`: list[str]（3 条简历投递前必须达标的硬核作品/证明验收标准）

---

## 四、前端视觉与交互设计规范（「东吴钟楼 · 姑苏清砚」高质感升级）

- **色彩与克制美学**：维持宣纸底 `#F7F6F2`、白纸面板 `#FFFFFF`、石青 `#255C99`、东吴红 `#9B1B30`、松墨绿 `#1E6B52`、银杏琥珀 `#B47B1E`，新增柔和层次的卡片微边、状态渐进条与数据可视化图表（Recharts RadarChart + LineChart），绝不出现廉价霓虹渐变或浮夸游戏特效。
- **信息架构减负**：
  - 岗位详情页用「4 个清爽子标签页」组织海量干货（岗位全景与差距 / 四年路线与作品集 / 校招笔面试模拟 / 晋升与苏大资源联动），首屏信息密度精准、阅读不累。
  - 人生模拟器采用「左/上进度与履历 HUD + 中央叙事与检定卡片 + 底部政策复盘」布局，每一步交互反馈清晰爽利。
  - 辩论台采用「议题快选 + 3 回合气泡剧场 + 互动天平滑块裁决舱 + 过来人双视角 + 14 天可勾选实验卡」结构，真正让人玩得停不下来且能帮学生做出现实决定。
- **双端一致（Live FastAPI + Static Demo Snapshot）**：`sync_static_data.py` 与 `frontend/src/lib/staticDemo.ts` / `staticAdvisor.ts` 100% 同步新字段、新筛选参数（`degree_preference`, `cross_major_difficulty`, `suzhou_ecosystem_fit`, `hard_tech_track`）与新版本校验。
