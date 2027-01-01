# 东吴学途参谋 · 阿里云 ECS（2核2G Ubuntu）一键生产部署与校方交接指南

本目录提供面向 **2核2G Ubuntu 22.04/24.04** 的低内存生产部署方案（常态总内存仅约 **220–300 MB**），同样可直接作为未来向苏州大学信息化中心 / 数智学工平台移交的标准容器交付包。

## 架构说明
- `web`（`caddy:2-alpine`）：托管静态导出的前端页面（零 Node.js 运行时内存占用），将 `/api/*` 反向代理至 `backend:8000` 并开启 `flush_interval -1`（保证 DeepSeek SSE 打字机真流式输出），绑定域名后自动签发并续期免费 Let's Encrypt HTTPS 证书。
- `backend`（`python:3.11-slim`）：仅安装 8 个核心纯 Python 生产依赖（无重型 ML 权重占用），8000 端口仅在 Docker 内网暴露，外网无法直连。

---

## 一、阿里云控制台前置操作（首次购买必做）

1. **放行安全组端口**：ECS 控制台 → 实例 → 安全组 → 管理规则 → 入方向添加放行 **`80`（HTTP）** 与 **`443`（HTTPS）**（`22` 默认已开）。
2. **域名实名认证**：阿里云域名控制台 → 完成新购域名的个人实名认证（通常几小时内通过）。
3. **提交免费 ICP 备案（大陆节点必做）**：实名通过 1–2 天后，在阿里云备案控制台使用本台 ECS 自带的免费备案服务码提交 ICP 备案（约 7–15 个工作日）。
   - **备案等待期间不需要干等**：你可以先按下面步骤用 **公网 IP（`http://你的公网IP`）** 立刻上线使用全部功能！

---

## 二、服务器一键部署（在阿里云网页端 Workbench 终端执行）

### 1. 拉取仓库并初始化环境（自动开 2G Swap + 装 Docker）
```bash
git clone https://github.com/65481932768624/dongwu-.git /opt/dongwu_xuetu
cd /opt/dongwu_xuetu
sudo bash deploy/aliyun-ecs/setup_ubuntu.sh
```
> 若拉取 Docker 镜像慢，可在阿里云容器镜像服务（ACR）控制台复制你的专属加速地址，然后执行：
> `sudo DOCKER_MIRROR="https://你的ID.mirror.aliyuncs.com" bash deploy/aliyun-ecs/setup_ubuntu.sh`

### 2. 填入你的 DeepSeek API Key
```bash
sudo nano /opt/dongwu_xuetu/deploy/aliyun-ecs/.env.prod
```
把 `AGENT_API_KEY` 和 `LLM_API_KEY` 两处 `REPLACE_WITH_YOUR_DEEPSEEK_KEY` 替换成你自己的 DeepSeek Key（`CORS_ORIGINS` 可先填 `http://你的服务器公网IP`），按 `Ctrl+O` 回车保存，`Ctrl+X` 退出。

### 3. 启动并验收
```bash
cd /opt/dongwu_xuetu/deploy/aliyun-ecs
sudo docker compose -f docker-compose.prod.yml up -d --build
sudo docker compose -f docker-compose.prod.yml ps
```
看到 `soopath-backend (healthy)` 和 `soopath-web (Up)` 后，在浏览器打开 `http://你的服务器公网IP` 即可体验完整版（真流式 DeepSeek + 全部 11 工具 + 61 份校内知识库）。

---

## 三、备案通过后 1 分钟切域名 + 自动 HTTPS

1. 在阿里云域名控制台 → 解析 → 添加一条 **A 记录**：主机记录 `@`（可选再加一条 `www`），记录值填你的服务器公网 IP。
2. 编辑 `.env.prod`：
   ```env
   SITE_ADDRESS=你的域名.cn
   CORS_ORIGINS=https://你的域名.cn
   ```
3. 重启服务：
   ```bash
   cd /opt/dongwu_xuetu/deploy/aliyun-ecs
   sudo docker compose -f docker-compose.prod.yml up -d
   ```
   等待 10–30 秒，直接访问 `https://你的域名.cn` 即可看到浏览器小绿锁。

---

## 四、日常更新与校方交接命令
- **拉取新代码并热更新**：
  ```bash
  cd /opt/dongwu_xuetu && git pull origin main
  cd /opt/dongwu_xuetu/deploy/aliyun-ecs
  sudo docker compose -f docker-compose.prod.yml up -d --build
  ```
- **查看实时日志**：
  ```bash
  sudo docker compose -f /opt/dongwu_xuetu/deploy/aliyun-ecs/docker-compose.prod.yml logs -f --tail=100
  ```
- **向学校交接**：校内机房拉取本仓库后，只需将 `.env.prod` 中的 `AGENT_BASE_URL`、`AGENT_API_KEY`、`AGENT_MODEL` 与 `SITE_ADDRESS` 替换为校内私有化大模型网关与 `*.suda.edu.cn` 域名，执行同一条 `docker compose` 命令即可 10 分钟复现，无需依赖学生个人服务器。
