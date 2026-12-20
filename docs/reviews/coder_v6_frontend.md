已完成东吴学途参谋 v6.0 前端升级。工作台新增 Ctrl+K / ⌘K 全站搜索、13 个政策专题的五层图解、征兵入伍与退役优待，以及人生模拟器、人格盲盒和辩论台。各模块已接入新版筛选、行动建议、成就勋章和四组独立对比。

自定义辩论在浏览器内根据年级、专业和输入生成，静态版也可使用。A4 作战计划每类列出前三项收藏，Markdown 导出包含完整清单。

### 验证

| 检查 | 结果 |
|---|---|
| `npm run typecheck` | 通过，0 错误 |
| `npm run build` | 通过 |
| `STATIC_EXPORT=1 NEXT_PUBLIC_STATIC_DEMO=1 npm run build` | 通过，产物位于 `frontend/out/` |
| Python 完整回归 | **63/63 通过**，含政策深链与祖先折叠展开测试 |

额外的程序化检查覆盖了搜索精确跳转、征兵金额保留与隐私脱敏、校园筛选、模拟器两种模式通关、盲盒同步和对比池隔离。

### 文件变更

以下路径均相对于 `frontend/src/`。

- **新增 6 个**  
  `components/CommandSearchModal.tsx`、`InteractivePlayHubView.tsx`、`PersonaQuiz.tsx`、`PolicyDecoder.tsx`、`ScenarioFilters.tsx`，以及 `lib/policyNavigation.ts`。
- **修改 23 个**  
  `app/globals.css`、`types/api.ts`。  
  `lib/` 下的 `api.ts`、`matching.ts`、`privacy.ts`、`staticAdvisor.ts`、`staticDemo.ts`、`staticIntent.ts`、`workspace.ts`。  
  `components/` 下的 `CareerAndSkillsHubView.tsx`、`CareerRoadmapsView.tsx`、`CompareTray.tsx`、`CompetitionsView.tsx`、`ConversationalHubView.tsx`、`CounselorDashboardView.tsx`、`CourseDagView.tsx`、`DirectionsCatalogView.tsx`、`GrowthToolboxView.tsx`、`PoliciesHubView.tsx`、`ResearchLabsView.tsx`、`StudyPlanList.tsx`、`WorkspaceShell.tsx`、`WorkspaceUI.tsx`。