**东吴学途参谋 v4.0 已完成升级，全部指定验收命令通过。** `data/` 下 31 份原始 JSON 的 SHA-256 与升级前逐一一致。

全校 143 个专业均可查看和评估。16 个专业保留精确学期 DAG，127 个目录专业展示参考学分、按学年组织的核心课和转专业指引。新版首页支持四步访谈、提前生成诊断和自由追问，报告可直达岗位、方向、课题组、竞赛和政策页签。

### 新增与修改文件

- **后端** `schemas.py`、`data_loader.py`、`main.py`、`routers/api.py`、`engines/academic_graph.py`、`engines/advisor.py`、`engines/recommender.py`
- **前端** 新增 `CareerAndSkillsHubView.tsx`，更新 `WorkspaceShell.tsx`、`WorkspaceUI.tsx`、`ConversationalHubView.tsx`、`CourseDagView.tsx`、`CareerRoadmapsView.tsx`、`ResearchLabsView.tsx`、`PoliciesHubView.tsx`、`globals.css`、`types/api.ts` 和 `lib/api.ts`
- **静态演示** 更新 `staticDemo.ts`、`staticAdvisor.ts`、`scripts/sync_static_data.py`，重新生成 [demo-snapshot.json](E:/dongwu_xuetu/frontend/public/demo-snapshot.json)
- **回归测试** 新增 [test_v4_full_platform.py](E:/dongwu_xuetu/tests/test_v4_full_platform.py)，更新 `test_v3_conversational.py` 的数据规模断言

### 验收结果

| 命令 | 结果 |
|---|---|
| `python -m unittest discover -s tests -p "test_*.py" -v` | 30 项通过 |
| `python scripts/validate_data.py` | 31 份 JSON 全部通过 |
| `python scripts/security_scan.py` | 0 密钥泄露、0 个人手机号 |
| `python scripts/sync_static_data.py` | 快照包含 143 专业、16 详细 DAG、120 岗位、30 方向、156 课题组、65 竞赛、84 项白名单及 7 份政策。7 项奖学金金额与原始数据一致 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| `STATIC_EXPORT=1 NEXT_PUBLIC_STATIC_DEMO=1 npm run build` | 通过 |

静态引擎的四步访谈、专业评估、岗位筛选和自由对话均已实测，导出的首页与快照均返回 HTTP 200。浏览器连接不可用，且 Edge 窗口控制未获授权，因此未完成浏览器内点击验收。