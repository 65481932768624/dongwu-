已实现「东吴学途参谋」模块 2。工作台包含六个学生视图、四套预设画像与自定义画像、AI 多轮对话抽屉、辅导员脱敏演示看板，以及全局数据纠错入口。

**验收结果**

- `npm run typecheck` 通过，0 个 TypeScript 错误。
- `npm run build` 通过，0 个生产构建错误。
- 真实 API 联调通过，覆盖课程解锁与学分置换、邮件草稿、计划生成与两轮调整、多轮问答、纠错提交和脱敏统计。已核对 57 个课题组、33 个就业方向和 84 项白名单。
- 本机浏览器访问未获授权，点击与视觉验收仍未完成。计划的离线确定性模式需要后端处于离线模式。

**创建的文件**

- 页面与外壳：[page.tsx](/E:/dongwu_xuetu/frontend/src/app/page.tsx)、[WorkspaceShell.tsx](/E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx)、[WorkspaceUI.tsx](/E:/dongwu_xuetu/frontend/src/components/WorkspaceUI.tsx)、[workspace.ts](/E:/dongwu_xuetu/frontend/src/lib/workspace.ts)
- 六个学生视图：[CourseDagView.tsx](/E:/dongwu_xuetu/frontend/src/components/CourseDagView.tsx)、[ResearchLabsView.tsx](/E:/dongwu_xuetu/frontend/src/components/ResearchLabsView.tsx)、[CareerRoadmapsView.tsx](/E:/dongwu_xuetu/frontend/src/components/CareerRoadmapsView.tsx)、[CompetitionsView.tsx](/E:/dongwu_xuetu/frontend/src/components/CompetitionsView.tsx)、[PoliciesHubView.tsx](/E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx)、[PlannerView.tsx](/E:/dongwu_xuetu/frontend/src/components/PlannerView.tsx)
- 抽屉与看板：[AdvisorChatDrawer.tsx](/E:/dongwu_xuetu/frontend/src/components/AdvisorChatDrawer.tsx)、[CounselorDashboardView.tsx](/E:/dongwu_xuetu/frontend/src/components/CounselorDashboardView.tsx)

**修改的文件**

- [globals.css](/E:/dongwu_xuetu/frontend/src/app/globals.css)、[ProvenanceBadge.tsx](/E:/dongwu_xuetu/frontend/src/components/ProvenanceBadge.tsx)、[lib/api.ts](/E:/dongwu_xuetu/frontend/src/lib/api.ts)、[types/api.ts](/E:/dongwu_xuetu/frontend/src/types/api.ts)

源码改动均位于 `frontend/src/`。验收命令自动生成的 `.next/`、`next-env.d.ts` 和 `tsconfig.tsbuildinfo` 仍在 `frontend/`，清理命令因审批请求失败未能执行。