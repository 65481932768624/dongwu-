# 东吴学途参谋 SooPath Advisor v21.0（云端强脑主力 + 多跳学术检索 + 动作插件闭环 + 本地 3B 离线兜底）

[苏州大学学生校园人工智能应用大赛（学字﹝2026﹞88号）](https://xsc.suda.edu.cn/1e/c6/c5665a728774/page.htm) · 赛道一「智能体创新应用」· 选题二「学业发展支持」

东吴学途参谋面向苏大本科生提供「1 秒学籍定位 + AI 动态专业引导 + 多跳证据检索 + 可执行动作产物交付」的一体化学业参谋体验：可从任意专业起手问题直接提问（如「我是大一计科的，我想学 3DGS 该进哪一个课题组，只看未来校区，每周 6 小时」），系统区分 **直接命中（`exact`）** 与 **邻近方向（`adjacent`）** 并附 `[E1]` 溯源，支持多轮纠错（如「不是 3DGS，是 NeRF」），并当场交付整数分钟守恒周计划、导师套磁信草稿、培养方案学分与先修缺口核对表、竞赛 `.ics` 日历导出与幂等 PK 对比托盘。

## 使用场景与数据范围

- **动态专业引导与多轮交互**：顶部 1 秒选定年级与专业（覆盖 143 专业 × 全年级），由本地受控候选池与 `GET /api/v1/advisor/major-guide` 提供本专业起手芯片与最多 2 轮可跳过动态追问（ID-Only 本地回填防编造）；保留「6 步诊断访谈（兼容版）」与 Markdown/打印导出。
- **多跳取证、动作插件与事实分级审查**：支持 8 项目录查证工具 + 6 类版本化动作提议（`weekly_plan` / `outreach_email` / `credit_checklist` / `competition_ics` / `compare_add` / `tool_shortcut`，全部经预览与用户确认）；确定性二跳补搜零额外 LLM 往返，事实分级 Critic 核验导师职称、实体归属、制度数字与隐私脱敏。
- **分层解耦架构与辅导员治理看板**：全栈严守 6 层单向 DAG（后端 62 模块、前端 117 模块，0 环 0 越层，见[分层架构与依赖地图](docs/17-layered-architecture-and-dependency-map.md)）；辅导员看板提供脱敏模拟聚合分布、先修课卡点与校区前沿科研证据缺口洞察及数智学工权限治理规范。

| 本地资料快照 | 数量 |
| --- | ---: |
| 学院及学部 | 29 |
| 本科专业 | 143 |
| 课题组 | 1,105 |
| 分档竞赛 | 175 |
| 长三角实习企业 | 235 |
| 研招目录条目 | 227 |

[数据目录](data/)保留来源、采集时间和核验状态等信息。企业条目用于了解岗位与招聘入口，当前空缺、招生条件和政策以主管单位最新公告为准。结构校验覆盖 **57 份 JSON，0 个错误**。项目包含 **257 项单元与集成测试**，验收命令见下文。

## 云边双轨架构与数智学工平台对接方案

前端通过 FastAPI REST API 交换 JSON。`POST /api/v1/advisor/interview` 处理访谈，`POST /api/v1/advisor/agent-turn` 处理多轮请求，`GET /api/v1/advisor/agent-status` 返回实际引擎、模型与 SplitLoRA 状态。模型侧采用标准 OpenAI 兼容接口。启动后可在 [OpenAPI 交互文档](http://127.0.0.1:8000/docs)查看请求和返回结构。

### 校内私有部署

将前端、FastAPI、目录索引和 llama.cpp 部署在校内。`local_gguf` 限定模型端点为环回地址。SplitLoRA 在规划时启用自训适配器，在回答综合与访谈诊断时关闭适配器。Q4_K_M 底模约 **1.80 GiB**（[报告](docs/AGENT_BENCHMARK_REPORT.md)标为 1,840.51 MB），本机规划适配器另占 **57.13 MiB**，两份文件合计约 **1.85 GiB**。这是磁盘大小，运行还需要上下文缓存等内存。

需要让学生个人信息（PII）严格留在校内时，部署方应禁用外部模型、浏览器自定义接口和外部向量服务，通过校内网关与网络出口策略限制外发，并在校内管理日志和访问权限。离线检索可独立运行。涉及真实学生数据的接入需先获得授权并脱敏。

### 云端模型与 Serverless 代理

- **服务端直连**使用 `AGENT_BACKEND=cloud_api`，在 FastAPI 环境配置 `AGENT_BASE_URL`、`AGENT_MODEL`，通过密钥管理服务注入 `AGENT_API_KEY`。可按赛事支持清单和实际账号选择兼容模型。未手动覆盖配置时，标签页显示「云端大模型（服务托管）」，无需填写密钥。
- **公共演示**可使用阿里云 FC、腾讯云 SCF 或 Cloudflare Workers。FastAPI 设为 `cloud_proxy` 时，`AGENT_BASE_URL` 指向受保护的代理根地址。静态站可在构建时配置 `NEXT_PUBLIC_AGENT_PROXY_URL`。代理提供 `/v1/agent/plan` 和 `/v1/agent/synthesize`，上游密钥仅由服务端持有。
- **三阶段 PII 脱敏**覆盖客户端出站清洗、代理转发前逐字段过滤、模型回包清洗与展示前证据审查。脱敏规则可能漏识别，公共演示只用公开资料和脱敏模拟输入。公共云代理的每日预算熔断默认按北京时间统计 600 次请求和 600,000 个预估 Token，超限返回 429。跨实例需配置共享预算库，金额上限另由供应商侧控制。直连模式不经过此代理。详见[代理部署、来源校验与熔断测试](deploy/llm-proxy/README.md)。

### 校方接入点

建议在校内网关验证 CAS/SSO 身份，在 [FastAPI 路由依赖层](backend/app/routers/deps.py)映射身份与院系范围，执行 RBAC 权限校验。学生仅访问本人画像，辅导员按授权范围查看脱敏汇总，管理操作留审计记录。此处为对接方案，校方单点登录和生产权限联调尚未完成。

## 本地启动

以下命令从仓库根目录执行，使用 Windows PowerShell、Python 3.11 和 Node.js 20 或 22。首次在项目 Python 环境中安装应用与测试依赖。

```powershell
python -m pip install -r backend/requirements.txt PyYAML
npm --prefix frontend ci
```

**窗口一，启动本地模型（可选）。** 需要独立准备 llama.cpp 和获授权的模型文件。默认程序目录为 `E:\llama.cpp\build\bin\Vulkan` 或 `Release`，模型目录为 `E:\soopath_models`。仓库不含权重。训练与导出说明见 [train/README.md](train/README.md)。

```powershell
.\train\start_local_gguf.ps1 -Warmup
```

[启动脚本](train/start_local_gguf.ps1)在 `base-q4_k_m.gguf` 与 `soopath-planner-lora-f16.gguf` 同时存在时选择 SplitLoRA，否则尝试合并版 `soopath-q4_k_m.gguf`。默认优先 Vulkan，启动失败时可回退 CPU。预热只生成最多 4 个 Token，首次启用适配器仍可能触发规划超时。脚本会打印后端设置，需在窗口二单独设置。

**窗口二，启动 FastAPI。** 以下示例对应 SplitLoRA。合并版将 `AGENT_PLANNER_LORA_ID` 设为 `-1`，CPU 模式按脚本提示设置 `$env:AGENT_TIMEOUT_PROFILE = "cpu"`。无模型时只需将 `AGENT_BACKEND` 设为 `offline_hybrid` 并运行最后一行。

```powershell
$env:AGENT_BACKEND = "local_gguf"
$env:AGENT_BASE_URL = "http://127.0.0.1:11434/v1"
$env:AGENT_MODEL = "soopath-3b"
$env:AGENT_PLANNER_LORA_ID = "0"
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

**窗口三，核对服务并启动前端。** 打开 [本地页面](http://127.0.0.1:3000)。使用 SplitLoRA 时请确认状态中 `lora_split_enabled` 为 `true`。

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/advisor/agent-status
Set-Location frontend
npm run dev
```

## 评测结果与验收

下表摘自 [Phase 3 离线评测报告（300 题）](docs/AGENT_BENCHMARK_REPORT.md)。各项按报告的适用样本统计。这批数据来自当时的本地权重评测，尚无本次 SplitLoRA 组合或云端服务的同口径全量结果。

| 模型 | 原始工具 JSON 合法率 | 期望工具命中率 | Hit@5 | 完整回退率 | 护栏通过率 | 端到端中位耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 原生 Qwen2.5-3B | 48.11% | 66.92% | 40.50% | 79.04% | 60.00% | 689.985 ms |
| 东吴 3B SFT | 97.25% | 88.46% | 62.00% | 34.36% | 80.00% | 3808.924 ms |
| 东吴 3B Critic-SimPO | 97.94% | 86.92% | 64.00% | 34.71% | 80.00% | 3780.545 ms |

报告记录的 SFT 版在本机 Vulkan GPU 上达到 125–129 tok/s。SFT 在薪资拦截题中通过 10/10，在拒绝编造题中通过 6/10。该次评测中按 Critic 复审口径统计的无依据内容命中率为 0.00%，无法据此推断任意问题都能正确回答。

在独立终端中从根目录运行完整验收。先停止前端开发服务，以免同时写入 `.next`。

```powershell
python -m unittest discover -s tests -p "test_*.py" -v
python scripts/check_architecture.py
python scripts/validate_data.py
python scripts/security_scan.py
Push-Location frontend
npm run typecheck
npm run build
Pop-Location
git diff --stat -- backend/app/llm/provider.py frontend/public/data-chunks/bootstrap.json
```

## AI 工具使用与团队原创贡献说明

团队围绕苏大本科生的选课、进组、升学和实习需求，设计了六步访谈、跨目录检索与引用规则、每周任务预算和评测场景，制定资料核验与拒答标准，组织本地微调、方案对比和交互验收。

开发中使用 AI 工具辅助整理公开资料、编写与审查代码。本轮使用 OpenAI Codex 排查故障、实现修复、补充回归测试和整理文档。团队设计「苏小吴」的角色设定与提示词，并使用 Nano Banana / Gemini 生成插画。江南风 SVG 图形在仓库内绘制。模型底座、训练框架、素材来源及授权边界见[第三方声明](THIRD_PARTY_NOTICES.md)。

参赛演示与提交使用公开或经授权脱敏的数据，排除账号、密钥、真实学生记录和未授权材料。正式接入校内系统或扩大模型使用范围前，需另行确认数据权限、模型许可和运维责任。
