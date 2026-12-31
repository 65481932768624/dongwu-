# v22.0 Wave 2 实施完成

**全部指定验收命令通过，静态导出首页 First Load JS 为 163 kB，低于 230 kB 目标。**

主入口已切换至全新的 `AgentWorkspaceShell`，受保护基线和历史兼容组件均保持不变。

## 一、核心交付

| 模块 | 实施结果 |
|---|---|
| 流式 Agent 内核 | 支持后端托管 SSE、云代理、Direct API、本地兼容模型与离线检索 |
| 有界 ReAct | 最多 3 轮工具调用，支持零工具直接回答、长历史及中途停止 |
| 精准红线 | 局部处理隐私、商业薪资、未核实邮箱、外部链接和无效引用，保留正常学习建议数字 |
| 任务画布 | 周行动计划、导师套磁信、学分核对单，支持多轮修订、历史版本和本地保存 |
| 周计划 | 整数分钟守恒、任务勾选、Markdown 复制与导出、ICS 日历导出 |
| 套磁信 | 目录邮箱核验、正文编辑、准备清单、对话润色，禁止自动发送 |
| 学分核对 | 真实学分计算、模块缺口、先修锁死链、转专业差额、课程勾选重算 |
| 极简工作台 | 双栏布局、折叠工具时间线、安全 Markdown、4 个起手卡片、移动端画布抽屉 |

### 主导航已收敛为 2 组 5 个入口

- **智能体工作台**
  - 东吴学途 Agent
- **校内可信资料库**
  - 培养方案与学分树
  - 29 学院课题组
  - 学科竞赛白名单
  - 升学与校内政策

顶栏保留苏小吴桌宠、全站秒搜、学生端与辅导员脱敏看板切换。旧趣味功能和首次遮罩引导已移出新工作台。

## 二、改动文件清单

共 **20 个文件，新增 16 个，修改 4 个**。

以下前端路径均相对于 `frontend/src/`。

| 层级 | 新增文件 |
|---|---|
| L0 | `types/agentStream.ts` |
| L1 | `lib/core/toolSchemas.ts` |
| L1 | `lib/core/redlineGuardrail.ts` |
| L1 | `lib/core/artifactStore.ts` |
| L2 | `lib/static/staticToolExecutor.ts` |
| L2 | `lib/static/reactAgentLoop.ts` |
| L3 | `lib/adapter/agentStreamClient.ts` |
| L3 | `lib/adapter/apiBase.ts` |
| L4 | `lib/state/useAgentSession.ts` |
| L5 | `components/agent/AgentMarkdown.tsx` |
| L5 | `components/agent/ToolStepTimeline.tsx` |
| L5 | `components/agent/ArtifactCanvasPanel.tsx` |
| L5 | `components/agent/AgentChatWorkbench.tsx` |
| L5 | `components/agent/AgentWorkspaceShell.tsx` |
| L5 | `app/styles/agent-v22.css` |
| 测试 | `tests/test_v22_frontend_agent.py`（仓库根目录） |

修改的 4 个文件如下。

| 文件 | 改动 |
|---|---|
| `lib/api.ts` | 接入 `api.agentStream`，复用独立的 API 地址解析模块 |
| `app/page.tsx` | 切换至新工作台 |
| `app/globals.css` | 导入 v22 样式 |
| `components/CommandSearchModal.tsx` | 增加可选精简模式，保持历史默认行为 |

## 三、构建体积实测

| 构建形态 | 首页页面 JS | First Load JS | 结果 |
|---|---:|---:|---|
| 常规生产构建 | 76.1 kB | **164 kB** | ✅ |
| 静态导出构建 | 74.6 kB | **163 kB** | ✅ |

静态导出距离 230 kB 上限尚有 **67 kB** 余量。

## 四、验收命令结果

| 验收命令 | 实测结果 |
|---|---|
| `npm --prefix frontend run typecheck` | ✅ 0 错误 |
| `npm --prefix frontend run build` | ✅ 构建成功 |
| `STATIC_EXPORT=1` + `NEXT_PUBLIC_STATIC_DEMO=1` 构建 | ✅ 静态导出成功 |
| `scripts/check_architecture.py` | ✅ 0 循环依赖、0 越层违规 |
| 指定的三个 unittest 测试模块 | ✅ **31/31** |
| `scripts/validate_data.py` | ✅ 57 个 JSON，0 错误 |
| `scripts/security_scan.py` | ✅ 0 密钥泄露、0 数据个人手机号 |
| 受保护文件 `git diff --stat` | ✅ 空输出 |

额外执行了全量回归测试，**300/300 通过**，耗时 749.485 秒。全量运行启动后补充的 2 项测试也已单独通过，最终前端专项测试共 **11/11 通过**。

### 六层架构门禁

```text
Backend : 69 modules, 217 internal edges, 0 cycles
Frontend: 135 modules, 550 internal edges, 0 cycles
[PASS] 0 circular dependencies, 0 layer boundary violations.
```

## 五、契约联调与兼容性

已使用真实静态知识库和 Wave 1 云代理 `handleRequest`，配合模拟上游模型完成端到端联调，验证了以下流程。

- 24 条长历史传输及代理容量限制。
- 课题组查证 → 周计划生成 → 流式引用回复。
- 每周 6 小时精确校准为 360 分钟。
- 周计划、套磁信、学分核对单连续修订至 v2。
- 上游故障降级及中途断流内容保留。
- 前后端 8 个工具 JSON Schema 深度一致性。

**受保护文件 SHA-256 与施工前完全一致。**

`WorkspaceShell.tsx`、`ConversationalHubView.tsx`、`InteractivePlayHubView.tsx`、`PersonaQuiz.tsx` 均未修改。

## 六、交付说明

- 日历默认安排在下周，每日从北京时间 19:00 开始，同日任务顺排。
- 会话保留最近 24 条历史消息。云代理受 Wave 1 整批消息数量及 128 KiB 请求限制，发送时按需移除最早历史。
- 已完成 React 渲染、交互测试和静态资源检查。由于浏览器访问主机不可用且 Edge 窗口访问未获授权，**尚未完成真实浏览器视觉走查**。真实付费 DeepSeek 上游也未调用。
- 所有改动保留在当前工作区，未执行 `git commit` 或 `git push`。

**Wave 2 的代码、自动化测试、双形态构建及架构门禁均已通过验收。**