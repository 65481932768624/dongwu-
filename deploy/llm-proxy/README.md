# 东吴学途参谋 · Phase 4 代理部署与核验

校园网优先实测腾讯云上海函数 URL 或阿里云上海 FC 3.0，Workers 可作备用。先在目标校园网核验 HTTPS、预检和两次真实模型调用，再把通过核验的**代理根地址**交给 Pages。仓库不含凭据。运行代理只需要 Node.js 18/20+ 内置 API 或 Workers 模块运行时，无需安装 npm 包。

## 1. 从仓库根目录验证

无需云账号的端到端回归使用已有的项目 Python 环境和前端 TypeScript 测试环境，全程走 `127.0.0.1`。

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_v20_phase4_proxy -v
```

对接真实模型时，在独立 PowerShell 窗口设置环境变量。以下为百炼示例。先检查目标账号和地域是否提供该模型，开启免费额度保护。生产密钥由 Secret 管理服务或部署流水线注入，避免把值写入命令历史、文件、前端或部署日志。

```powershell
$env:LLM_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
$env:DEFAULT_MODEL = 'qwen-turbo'
$env:LOCK_MODEL = '1'
$env:LLM_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '模型密钥' -AsSecureString)).Password
node deploy/llm-proxy/local-server.mjs --port 8787
```

本地仅绑定回环地址。端口优先级为 `--port`、`PORT`、8787。另开一个窗口执行下列命令。验收线上环境时，替换为云函数 HTTPS 根地址。

```powershell
.\.venv\Scripts\python.exe deploy/llm-proxy/verify_proxy.py --url http://127.0.0.1:8787
```

- 默认核验健康响应、非法来源 403、合法预检 204、规划与脱敏、证据综合，共 5 项。指定其他允许来源可加 `--origin https://your-site.example`。出现失败时退出码非零。
- 常规核验会发起两次模型请求，可选向量另计。脚本检查合成探针在转发前生成的 `X-SooPath-Redacted` 标记和回包。黑盒探针不能直接观察供应商收到的数据。专项测试会截取两个本地模拟上游实际收到的 JSON，检查手机号、学号、邮箱、薪资和客户端系统指令。
- 在**隔离测试实例**启动前设置 `$env:DAILY_MAX_REQUESTS = '2'`，使用空的当日计数，然后执行下列命令。两次正常调用后应看到 `429 budget_exhausted` 和 `6/6`。换成 `RATE_LIMIT_PER_MIN=2` 并恢复日上限后重启，可测 `429 rate_limited`。不要在生产实例触发熔断测试，脚本至多额外提交 3 次有效请求，也会用无效请求填充限流窗口。

```powershell
.\.venv\Scripts\python.exe deploy/llm-proxy/verify_proxy.py --url http://127.0.0.1:8787 --test-budget-breaker
```

## 2. 配置与预算

| 变量 | 值与用途 |
| --- | --- |
| `LLM_BASE_URL`、`LLM_API_KEY` | 必填。OpenAI 兼容根地址及 Secret。代理追加 `/chat/completions`。远程只接受 HTTPS，拒绝 URL 内凭据、查询参数、重定向。 |
| `DEFAULT_MODEL` | 核心默认 `DeepSeek-v4.1-flash-1017`。云模板需显式提供上游实际支持的白名单模型。 |
| `LOCK_MODEL`、`EXTRA_ALLOWED_MODELS` | 云模板用 `1` 固定默认模型，避免用户切到高价模型。其他值允许选白名单模型，额外模型 ID 用逗号分隔。白名单外的请求回退到默认模型。 |
| `ALLOWED_ORIGIN` | 逗号分隔，配置后替换默认列表。仅填协议、主机及非默认端口，不带路径或末尾斜线。默认 `https://65481932768624.github.io,http://localhost:3000,http://127.0.0.1:3000`，两份云模板只开放 Pages 来源。 |
| `PROXY_SHARED_SECRET` | 仅注入代理服务端和 FastAPI（对应 `AGENT_API_KEY`）。通过密钥管理服务独立生成，使用 Bearer 或 X-Soopath-Proxy-Key 验证无 Origin 请求。上游模型凭据单独保存在代理的 `LLM_API_KEY` 中。两者均须避开前端变量、构建产物和日志。 |
| `ALLOW_ORIGINLESS_REQUESTS` | 默认关闭。无 Origin 且未通过共享密钥验证的 POST 请求返回 403。仅在有独立鉴权的服务端入口设为 `1`。显式非白名单 Origin 始终拒绝。GET /health 可不传 Origin。 |
| `ENABLE_LEGACY_CHAT` | 默认关闭，旧 `POST /` 返回 403。设为 `1` 时仅接受 user 和 assistant 消息，丢弃客户端 system 消息。 |
| `RATE_LIMIT_PER_MIN` | 三个 POST 路由共用每 IP 滑动 60 秒窗口，默认 24 次，最高 1024。实例内最多 4096 个活跃桶，满时拒绝新增。预检和非法来源不扣限额。 |
| `HEALTH_RATE_LIMIT_PER_MIN` | 健康检查有单独的每 IP 窗口，默认沿用聊天阈值，云模板为 6。先检查本地窗口，再检查共享窗口，最后才查询日预算。 |
| `IP_HASH_SECRET` | 可选，所有实例使用相同 Secret 计算限流键。省略时使用共享主库令牌，若各入口令牌不同须显式配置相同 Secret。 |
| `DAILY_MAX_REQUESTS`、`DAILY_MAX_EST_TOKENS` | 默认 600 次和 600000 预估 Token，北京时间零点重置。设置为 0 可停止转发。 |
| `BUDGET_DB_URL`、`BUDGET_DB_TOKEN` | 云模板使用共享 libSQL 主库 HTTPS 根地址和专用写入 Secret。Worker 也应配置相同的两项。 |
| `EMBED_BASE_URL`、`EMBED_MODEL`、`EMBED_API_KEY` | 可选。根地址、向量模型 ID、独立 Secret。云模板中需启用对应注释行。 |

**控制 20 元支出。** 每次合法转发会预扣一次请求和一次保守估算，包含脱敏消息 JSON 的 UTF-8 字节数、最大输出 Token 和可选向量输入字节数。一次完整 Agent 回合通常消耗两次请求。失败和超时也不退回额度。日上限控制代理用量，无法直接保证人民币总账单上限。模型单价、向量、函数、数据库和流量可能各自收费。建议使用专用低额度账号、锁定模型、关闭自动充值，启用供应商停用开关并设置账单告警。

**平台防刷。** Origin 可由非浏览器调用者自行填写。云模板的匿名触发器只供联调。生产部署建议在平台入口按真实来源 IP 和账号限频，给 `/health` 单独配额，限制请求体为 128 KiB，设置全局并发上限和 WAF 规则。网关验证短期授权后才转发，限制函数源站仅允许网关访问。静态网页不能保管固定密钥。服务端 AgentRuntime 默认不发送 Origin，可让受信网关在鉴权后添加白名单 Origin，或只对独立受保护入口启用无 Origin 调用。

**跨实例限流与日预算。** 为三个入口创建一个独立的 [libSQL HTTP v2](https://github.com/tursodatabase/libsql/blob/main/docs/HTTP_V2_SPEC.md) 数据库。部署或升级前在主库执行一次 [budget.sql](budget.sql)，已有日预算表会保留。所有实例使用相同的日限额、分钟限额和限流 Secret。主库需支持 JSON 函数、UPSERT、RETURNING 和触发器。无需安装数据库客户端依赖。

```powershell
$env:BUDGET_DB_URL = Read-Host '预算主库 HTTPS 根地址（不含 /v2/pipeline）'
$env:BUDGET_DB_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host '预算主库令牌' -AsSecureString)).Password
```

共享库分别通过条件写入原子更新 IP 窗口和预扣日预算。限流表仅保存 HMAC 摘要和放行时间戳，新增桶时清理过期桶。数据库不会收到原始 IP 或问题。仅配置其中一项、缺表、主库不可用或计数异常时返回 503，停止调用模型。两项均省略时限流和预算仅在当前进程或 Worker 隔离实例计数，冷启动会重置，扩容会分散额度。单实例本地演示可省略这两项。

## 3. 选择部署平台

培养方案课程 ID 变更后，在仓库根目录运行 `node scripts/build_course_index.mjs`，从静态培养方案分片同步浏览器课程索引和代理中的专业课程白名单。然后运行 `node deploy/llm-proxy/build.mjs` 更新三个部署目标。

部署 CLI 仅在运维机使用。以下命令均从仓库根目录开始，使用前面配置的部署环境变量。`build.mjs` 只将入口、共享模块、Node 适配器和 CommonJS 启动文件及其模块声明放进各自的 `.bundle`。从仓库根目录执行 `node deploy/llm-proxy/build.mjs` 一次重建两套函数包及 Worker，执行 `python -m unittest tests.test_v21_p0_core` 校验包入口和字节一致性。每次更改代码后重新打包，不要上传整个仓库或带有凭据的文件。不要在代理前叠加通配符 CORS，确保 OPTIONS 能到达函数。

### 阿里云 FC 3.0

1. 登录函数计算控制台，开通上海地域服务。安装 Serverless Devs v3，用 `s config add` 配置有函数部署权限的 `default` 凭据别名。检查 [s.yaml](aliyun-fc/s.yaml) 中的模型、来源、预算和可选向量配置。
2. 执行以下命令。模板使用 `fc3`、`cn-shanghai`、`nodejs20`、`index.handler`，函数超时 15 秒。入口兼容 [FC 3.0 HTTP 触发事件](https://help.aliyun.com/zh/functioncompute/http-trigger-invoking-function-1) 和 Node HTTP 请求。

```powershell
Push-Location deploy/llm-proxy/aliyun-fc
try {
  node ../build.mjs aliyun-fc
  if ($LASTEXITCODE -eq 0) { s deploy }
} finally { Pop-Location }
```

3. 在函数的触发器页检查匿名 HTTP 触发器已开放 GET、POST、OPTIONS，复制公网 **HTTPS** 地址。按[预检说明](https://help.aliyun.com/zh/functioncompute/http-triggers-overview)关闭网关代答，核验 204。阿里云[限制默认公网域名用于生产](https://help.aliyun.com/zh/functioncompute/the-default-public-network-domain-name-of-function-compute-is-not-allowed-in-the-production-environment)，`fcapp.run` 用于联调。生产请绑定符合要求的自定义域名与 TLS 证书，或接入受支持的网关，再核验最终地址。

### 腾讯云 SCF

1. 开通上海地域 SCF，准备 [Serverless Cloud Framework 的 SCF 组件](https://cloud.tencent.com/document/product/1154/39271)，通过 CLI 提示授权。检查 [serverless.yml](tencent-scf/serverless.yml) 中的环境变量。腾讯云[旧 API 网关触发器已下线](https://cloud.tencent.com/document/product/583/107631)，模板采用公网函数 URL 的 `http` 触发器，入口兼容 APIGW 响应集成。
2. 在具备所需变量的终端部署。事件函数使用 `ap-shanghai`、`Nodejs20.19`、`index.main_handler`，无需 Web 函数启动脚本。

```powershell
Push-Location deploy/llm-proxy/tencent-scf
try {
  node ../build.mjs tencent-scf
  if ($LASTEXITCODE -eq 0) { scf deploy }
} finally { Pop-Location }
```

3. 在 SCF 控制台找到函数 URL，确认公网开启、认证类型 NONE、请求路径原样传递。复制 HTTPS 根地址，可先使用平台分配的地址联调。若旧 CLI 不识别 Node.js 20.19，可在控制台选择[受支持的运行环境](https://cloud.tencent.com/document/product/583/11060)，将 `.bundle` **内部文件**压成 ZIP 上传，设置同名入口、15 秒超时、环境变量与[函数 URL](https://cloud.tencent.com/document/product/583/96099)，然后核验。

### Cloudflare Workers

1. 执行 `node deploy/llm-proxy/build.mjs worker`，从核心同步 [cloudflare-worker.js](cloudflare-worker.js)。该文件可完整粘贴到 Workers 模块编辑器。不要单独修改副本。
2. 在 Workers & Pages 创建 Worker，粘贴代码，按上表设置 Variables and Secrets。密钥和令牌用 Secret。公开部署建议设置 `LOCK_MODEL=1` 和共享预算。
3. 发布后核验 Worker HTTPS 地址。在目标网络不可达时，改用已验证的国内入口，重新构建 Pages。

## 4. 模型选择与费用保护

- **百炼**。进入相应地域和业务空间的[免费额度或模型用量](https://help.aliyun.com/zh/model-studio/model-usage-statistics)，查找实际模型，核对余量与有效期，在操作列打开**免费额度用完即停**并确认。逐个核对状态，未提供免费额度的模型无法开启。耗尽后供应商可能返回 `AllocationQuota.FreeTierOnly`，代理映射为 502，客户端降级。参见[开关规则](https://help.aliyun.com/zh/model-studio/new-free-quota/)。
- **硅基流动向量**。在模型列表核实账号可用的具体模型。若支持 [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5)，配置 `EMBED_BASE_URL=https://api.siliconflow.cn/v1`、`EMBED_MODEL=BAAI/bge-small-zh-v1.5`，另注入 `EMBED_API_KEY`。代理自动追加 [`/embeddings`](https://docs.siliconflow.cn/docs/usercases/use-siliconcloud-in-DB-GPT)，与规划并发。只有同源时才可复用聊天密钥。请确认索引与查询模型匹配，核验输出应显示 512 维向量。模型缺失、维数不符、非有限值或 1.5 秒超时均省略向量，可关闭该功能。输入长度与向量维数是两个不同指标。
- **智谱免费 Flash**。可试 `https://open.bigmodel.cn/api/paas/v4` 配合 `glm-4.7-flash`。按**单并发**安排免费账号联调，留意控制台实际限额。IP 限频无法保证账号并发为 1，多个客户端共用时可在平台侧限制并发。参考[免费版发布信息](https://docs.bigmodel.cn/cn/update/new-releases)。
- **DeepSeek**。根地址 `https://api.deepseek.com/v1`，按账号支持情况选 `deepseek-flash` 等模型。批量评测优先安排在北京时间工作日夜间或周末，避开工作日 09:00–12:00、14:00–18:00。执行前复核[官方峰谷价格和模型名](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。

白名单 Pages 来源可匿名调用演示入口。生产服务端入口应在网关核验调用身份，单独设置预算并限制源站直连。

## 5. 让 GitHub Pages 使用代理

1. 仓库 Settings → Pages → Build and deployment 选择 GitHub Actions。确认云函数的 `ALLOWED_ORIGIN` 含实际页面来源，例如 `https://65481932768624.github.io`，不附加项目路径。
2. 在 Settings → Secrets and variables → Actions → Variables 新建[仓库变量](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables) `NEXT_PUBLIC_AGENT_PROXY_URL`，填通过核验的 HTTPS 代理根地址，不加 `/v1/agent/plan`。`NEXT_PUBLIC_*` 会进入浏览器包，严禁放密钥。
3. [deploy-pages.yml](../../.github/workflows/deploy-pages.yml) 已将仓库变量传给构建步骤。待该工作流在目标分支生效后，进入 Actions → Deploy SooPath Advisor to GitHub Pages → Run workflow，选择目标分支并运行。每次更换或清空地址都需重新构建。
4. 部署成功后打开 Pages，清除旧会话的手动模型配置，询问具体课题组问题。在浏览器 Network 查看 `/v1/agent/plan` 和有证据时的 `/v1/agent/synthesize`。确认 200 和 `cloud_proxy`，发生 429 时应自动走 `offline_hybrid`。后端联调可配置 `AGENT_BACKEND=cloud_proxy`、`AGENT_BASE_URL` 为同一根地址，客户端无需上游密钥。

## 6. 故障定位

| 现象 | 检查项 |
| --- | --- |
| `GET /health` 成功但调用失败 | 健康检查只查代理、限流和预算。核对模型 ID、Secret 和 JSON 模式支持情况。旧聊天接口默认关闭。 |
| 403 或预检失败 | 精确核对 Origin，确认网关透传 OPTIONS，响应包含允许来源和 Content-Type。 |
| 400 / 413 | 消息非空且至多 1200 字，综合请求需要非空证据对象数组。请求体上限 128 KiB。 |
| 429 | `rate_limited` 等待滑动窗口释放，`budget_exhausted` 检查两项日计数及下一次预扣成本。 |
| 502 / 503 / 504 | 分别检查上游状态及 JSON、模型或预算服务配置、8 秒上游超时。前后端现有等待时间更短，可能先行降级。不要打印原始请求、密钥或供应商报错正文。 |
