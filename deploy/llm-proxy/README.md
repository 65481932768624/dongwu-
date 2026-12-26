# 东吴学途参谋 · 无服务器云端大模型代理部署指南

本方案解决「纯静态网站（GitHub Pages）无法本地部署开源模型，且前端不能暴露 API Key」的校园大赛核心痛点：
- **零服务器费用**：Cloudflare Workers 免费版每天提供 **100,000 次**请求额度。
- **任意电脑打开网址即用**：评委打开 `https://65481932768624.github.io/dongwu-/` 即可直接体验「混合检索零幻觉底座 + 赛事官方大模型深度推演」。
- **100% 安全合规**：API Key 加密存放在 Cloudflare Secret 中，前端代码与 GitHub 仓库完全不含任何密钥；网关强制校验来源域名、IP 限流、个人隐私与商业薪资脱敏。
- **自动降级兜底**：即使代理未配置、额度用尽或校园网波动，前端也会在毫秒级无感切回本地高精度混合检索引擎，答辩永不宕机。

## 3 分钟部署步骤

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create Worker**，命名为 `soopath-llm-proxy`。
2. 将同目录下的 [cloudflare-worker.js](./cloudflare-worker.js) 全部内容粘贴进去并点击 **Deploy**。
3. 在 Worker 的 **Settings → Variables and Secrets** 中添加：
   - `LLM_BASE_URL`（普通变量）：填入大赛官方算力接口地址（或兼容 OpenAI 格式的接口，如 `https://api.deepseek.com/v1`、`https://dashscope.aliyuncs.com/compatible-mode/v1`、`https://open.bigmodel.cn/api/paas/v4`）。
   - `LLM_API_KEY`（**Secret 加密**）：填入大赛训练营发放的算力 Key 或个人免费测试 Key。
   - `DEFAULT_MODEL`（可选）：如 `DeepSeek-v4.1-flash-1017` 或 `Qwen3.8-flash`。
   - `ALLOWED_ORIGIN`（可选）：`https://65481932768624.github.io`
4. 复制 Worker 的 HTTPS 域名（如 `https://soopath-llm-proxy.<your-subdomain>.workers.dev`），在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 中新增：
   - Name: `NEXT_PUBLIC_LLM_PROXY_URL`
   - Value: 你的 Worker HTTPS 地址
5. 重新触发一次 GitHub Pages 部署即可全网生效。

## 评委现场免部署临时试用

在网页内「AI 引导访谈参谋」顶部的 **「模型引擎」** 折叠条中，也可以直接填写任意 OpenAI 兼容接口地址与临时 Key（仅保存于浏览器 `sessionStorage`，关闭标签页自动销毁，绝不写入服务器或仓库），即时切换体验 8 款苏州大学大赛官方支持模型。
