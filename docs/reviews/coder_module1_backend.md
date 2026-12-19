已按冻结的 Pydantic 契约实现模块 1。**全部 16 个 `/api/v1` 端点已接通，10 项验收测试全部通过。**

本次新增 14 个文件

- `backend/app/`：`__init__.py`、`config.py`、`data_loader.py`、`main.py`
- `backend/app/engines/`：`__init__.py`、`academic_graph.py`、`recommender.py`、`planner.py`
- `backend/app/llm/`：`__init__.py`、`guardrail.py`、`provider.py`
- `backend/app/routers/`：`__init__.py`、`api.py`
- `tests/`：[test_backend_api.py](E:/dongwu_xuetu/tests/test_backend_api.py)

已运行 `python -m unittest discover -s tests -p "test_*.py" -v`。当前资料联调确认可加载 6 个专业、57 个课题组、36 项分档竞赛、84 项白名单赛事和 33 个就业方向。

在线模型从本地有来源的候选内容中选取和排序。模型路由、敏感内容拦截及故障降级均通过模拟 HTTP 验证。辅导员看板的学业与负荷统计使用模拟场景，数据新鲜度和护栏计数来自当前服务。