# 17. 东吴学途参谋（v18.0）依赖梳理与分层解耦架构说明

本文档记录 v18.0 对全项目（后端 Python FastAPI + 前端 Next.js TypeScript + 静态分片引擎 + 样式层）执行的系统性依赖梳理、环路消除与严格单向分层解耦。

> 自动化守护脚本：[scripts/check_architecture.py](../scripts/check_architecture.py) 与单元测试 [tests/test_architecture_boundaries.py](../tests/test_architecture_boundaries.py)，每次回归测试自动校验 **0 循环依赖、0 跨层违规**。

---

## 一、重构前后核心指标对比

| 维度 | 重构前（v17.0） | 重构后（v18.0） |
| --- | --- | --- |
| 后端循环依赖 | 0 | **0** |
| 后端跨层违规 | 3 处（`data_loader → engines.academic_graph`；`catalog_privacy / data_loader / advisor → llm.guardrail`） | **0** |
| 前端循环依赖 | **8 条环路**（含 `academicCredits → workspace → api → staticDemo → academicCredits`、`matching ↔ staticAdvisor ↔ staticIntent/staticReport`、`AdvisorInsights ↔ ConversationalHubView ↔ PersonaQuiz`） | **0** |
| 前端 UI 绕过适配器直连静态层 | 1 处（`WorkspaceShell → staticDemo`）+ 14 处组件互引 `ConversationalHubView` | **0** |
| 最大单文件拆分 | `advisor.py`（1,641 行）→ 4 模块；`staticDemo.ts`（1,276 行）→ 3 模块；`staticAdvisor.ts`（1,127 行）→ 4 模块；`globals.css`（2,117 行）→ 5 样式表；`MascotRigCanvas.tsx`（908 行）→ 3 模块；`HopeCornerModal.tsx`（1,482 行）→ 4 模块；`routers/api.py`（429 行）→ 7 子路由 | 职责清晰、外部导入 100% 向后兼容 |

---

## 二、后端六层单向依赖架构（Backend `backend/app/`）

依赖约束：**高层只能依赖低层或同层无环模块，严禁反向依赖与循环依赖**。

```mermaid
flowchart TD
    L5["L5 Composition Root<br/>main.py"]
    L4["L4 HTTP Delivery · routers/<br/>api.py · deps.py · auth.py · academic.py<br/>catalog.py · advisor.py · planner.py · feedback.py"]
    L3["L3 LLM Orchestration · llm/<br/>provider.py · guardrail.py (facade)"]
    L2["L2 Domain Engines · engines/<br/>text_matching.py · catalog_query.py · recommender.py (facade)<br/>academic_graph.py · intent_nlu.py · advisor_report.py · planner.py<br/>advisor/ (policy_index · interview_options · chat_engine · interview_engine)"]
    L1["L1 Infrastructure Data · data/<br/>provenance.py · parsers.py · repository.py<br/>data_loader.py (facade) · student_auth.py"]
    L0["L0 Pure Core · core/<br/>core/guardrail.py · core/credits.py<br/>config.py · schemas.py · career_sources.py<br/>experience_validation.py · catalog_privacy.py"]

    L5 --> L4
    L5 --> L3
    L5 --> L1
    L5 --> L0
    L4 --> L3
    L4 --> L2
    L4 --> L1
    L4 --> L0
    L3 --> L2
    L3 --> L1
    L3 --> L0
    L2 --> L1
    L2 --> L0
    L1 --> L0
```

### 关键解耦要点（Backend）
1. **消除 `data_loader → engines.academic_graph` 反向依赖**：将纯学分汇总函数 `module_credit_totals` / `completion_pct` 下沉至 `app/core/credits.py`（L0）。
2. **消除 `data / engines / privacy → llm.guardrail` 跨层污染**：将零薪资/隐私合规引擎迁移至 `app/core/guardrail.py`（L0），保留 `app/llm/guardrail.py` 作为向后兼容门面。
3. **拆分 3 个超大单体文件 + 1 个聚合路由**：
   - `data_loader.py`（721 行）→ `data/provenance.py`、`data/parsers.py`、`data/repository.py` + 门面 `data_loader.py`。
   - `engines/recommender.py`（756 行）→ `engines/text_matching.py`（纯词元/专业匹配）+ `engines/catalog_query.py`（目录查询与排序）+ 门面 `engines/recommender.py`。
   - `engines/advisor.py`（1,641 行）→ 包化为 `engines/advisor/`（`policy_index.py` → `interview_options.py` → `chat_engine.py` → `interview_engine.py`），内部严格单向 DAG。
   - `routers/api.py`（429 行）→ 按业务域拆分为 `deps.py`、`auth.py`、`academic.py`、`catalog.py`、`advisor.py`、`planner.py`、`feedback.py`，由 `api.py` 统一挂载。

---

## 三、前端六层单向依赖架构（Frontend `frontend/src/`）

依赖约束：**严格遵循 `L5 UI → L4 State / L3 Adapter → L2 Static → L1 Core → L0 Types`，严禁任何环路，严禁 L4/L5 绕过 `lib/api.ts` 直接导入 L2 静态引擎**。

```mermaid
flowchart TD
    F5["L5 Presentation UI · components/ & app/<br/>WorkspaceShell · ConversationalHubView · shared/NavigationUI<br/>hope/ (hopeData · hopeAudio · EmberCanvas)<br/>mascot/ (rigData · rigKinematics · petConfig)<br/>app/styles/ (jiangnan · mascot · hope-corner · advisor)"]
    F4["L4 React State & Hooks · lib/state/<br/>errors.ts · storage.ts · useRemote.ts · hooks.ts<br/>workspace.ts (facade)"]
    F3["L3 Transport & AI Adapter<br/>lib/api.ts · lib/llmClient.ts"]
    F2["L2 Offline Static Engine · lib/static/<br/>chunks.ts · catalogApi.ts · academicAndPlannerApi.ts<br/>advisorPolicy.ts · advisorDirections.ts · advisorChat.ts · advisorInterview.ts<br/>staticDemo.ts (facade) · staticAdvisor.ts (facade) · staticAuth.ts"]
    F1["L1 Pure Domain Core · lib/core/ & lib/<br/>core/profileConstants.ts · privacy.ts · matching.ts<br/>academicCredits.ts · advisorPresentation.ts · staticIntent.ts · staticReport.ts<br/>experienceValidation.ts · lifeSimulator.ts · customDebate.ts · policyNavigation.ts"]
    F0["L0 Pure Type Contracts · types/<br/>api.ts · advisorCatalog.ts · navigation.ts"]

    F5 --> F4
    F5 --> F3
    F5 --> F1
    F5 --> F0
    F4 --> F3
    F4 --> F1
    F4 --> F0
    F3 --> F2
    F3 --> F1
    F3 --> F0
    F2 --> F1
    F2 --> F0
    F1 --> F0
```

### 关键解耦要点（Frontend）
1. **一次性根除全部 8 条循环依赖**：
   - 提取 `types/advisorCatalog.ts`（`AdvisorCatalog`, `AdvisorIndex`, `SupplementRules`），彻底切断 `matching` / `staticIntent` / `staticReport` 与 `staticAdvisor` 的 5 条循环边。
   - 提取 `lib/core/profileConstants.ts`（`Profile`, `ManualCredits`, `goalLabels`, `grades`, `officialModels` 等纯常量与类型），彻底切断 `academicCredits → workspace → api → staticDemo → academicCredits` 的 4 节点跨层大环，同时解除 `advisorPresentation` 与 `llmClient` 对 React 状态层的依赖。
   - 提取 `types/navigation.ts`（`ResourceTarget`, `ChatPrompt`, `directionQuestion`）与 `components/shared/NavigationUI.tsx`（`Tier`, `ResourceButton`），消除 14 个组件对 `ConversationalHubView.tsx` 的耦合及两条组件互引环。
2. **消除 UI 直连静态层违规**：在 `lib/api.ts` 暴露 `api.prefetchIdle(majorId)`，使 `WorkspaceShell.tsx` 仅通过统一传输适配器工作。
3. **超大模块与样式表精细拆分**：
   - `lib/staticAdvisor.ts`（1,127 行）→ `lib/static/advisor{Policy,Directions,Chat,Interview}.ts` + 5 行门面。
   - `lib/staticDemo.ts`（1,276 行）→ `lib/static/{chunks,catalogApi,academicAndPlannerApi}.ts` + 11 行门面。
   - `lib/workspace.ts`（450 行）→ `lib/core/profileConstants.ts` + `lib/state/{errors,storage,useRemote,hooks}.ts` + 门面。
   - `HopeCornerModal.tsx` / `MascotRigCanvas.tsx` / `DongwuMascotPet.tsx` 的数据、音频与运动学内核拆分至 `components/hope/` 与 `components/mascot/`。
   - `app/globals.css`（2,117 行）按主题域拆分为 `globals.css` + `app/styles/{jiangnan,mascot,hope-corner,advisor}.css`，在 `app/layout.tsx` 按严格级联顺序引入。

---

## 四、自动化架构守护门禁

运行以下命令可随时检查全仓依赖健康度：

```bash
python scripts/check_architecture.py
python -m unittest tests/test_architecture_boundaries.py -v
```
