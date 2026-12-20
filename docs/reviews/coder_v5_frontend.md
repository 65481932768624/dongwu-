已完成东吴学途参谋 v5.0 前端升级，改动限于 `frontend/`。九入口工作台现已支持六步诊断访谈、143 专业交互式学分表、跨学院课题组匹配、双层政策阅读、岗位与方向 PK 对比，以及成长工具箱。收藏清单支持跨页跳转、Markdown 下载和浏览器打印存为 PDF。

**文件**

- 更新工作台、访谈、培养方案、政策、课题组、岗位、方向和竞赛组件，以及 `globals.css`、`tailwind.config.ts`。
- 更新 `api.ts`、`types/api.ts`、`privacy.ts`、`workspace.ts`、`staticDemo.ts` 和 `staticAdvisor.ts`。
- 新增 `GrowthToolboxView.tsx`、`CompareTray.tsx`、`StudyPlanList.tsx`、`LabMatchInsight.tsx`、`academicCredits.ts`、`matching.ts` 和 `staticIntent.ts`。

**验证**

- `npm run typecheck` 和 `npm run build` 均通过。
- 静态演示构建通过，产物位于 [frontend/out](E:/dongwu_xuetu/frontend/out)。
- 完整测试 **46/46 通过**，包含 v4 Node 静态回归。
- 额外对照确认，静态端的 **143 个专业学分结果**和**三种课题组查询模式**与后端逐项一致。六步访谈、模糊问答和官方奖助金额放行也通过了专项检查。

成长雷达按课程、技能、成果和收藏估算进度。奖助与推免自测采用页面标注的参考线，实际资格以当年正式通知为准。