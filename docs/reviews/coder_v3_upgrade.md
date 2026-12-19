东吴学途参谋 v3.0 已完成后端、前端和静态演示升级。首页支持多轮追问、学习路线推荐和 30 方向选择盘，并可从对话直接打开对应的课题组、竞赛和政策专题。`data/` 下 17 个原始 JSON 的 SHA-256 与升级前逐一一致。

**改动文件**

- 后端 `schemas.py`、`data_loader.py`、`routers/api.py`、`engines/advisor.py`、`engines/recommender.py`、`llm/provider.py`、`main.py`
- 前端 `ConversationalHubView.tsx`、`DirectionsCatalogView.tsx`、`WorkspaceShell.tsx`、`ResearchLabsView.tsx`、`CompetitionsView.tsx`、`PoliciesHubView.tsx`，以及样式、API 类型和脱敏模块
- 静态演示 `sync_static_data.py`、`staticDemo.ts`、`staticAdvisor.ts`、`demo-snapshot.json`。新增回归测试 `test_v3_conversational.py`

| 验收命令 | 结果 |
|---|---|
| `python -m unittest discover -s tests -p "test_*.py" -v` | 23 项全部通过，含旧规划接口回归 |
| `python scripts/validate_data.py` | 17 个 JSON 全部通过 |
| `python scripts/security_scan.py` | 通过，未发现密钥泄漏或个人手机号 |
| `python scripts/sync_static_data.py` | 通过，已生成全量快照 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| `STATIC_EXPORT=1 NEXT_PUBLIC_STATIC_DEMO=1 npm run build` | 通过，静态导出零错误 |

另核对了 **47 个结构化对话样例和全部 30 个方向详情**，静态版与 FastAPI 的响应逐字段一致。静态首页、快照和脚本均返回 HTTP 200。浏览器访问服务不可用，Edge 界面访问未获批准，因此可视化点击验收未完成。