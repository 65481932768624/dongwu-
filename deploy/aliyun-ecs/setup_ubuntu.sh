#!/usr/bin/env bash
set -euo pipefail

# 东吴学途参谋 (SooPath Advisor) · 阿里云 Ubuntu 22.04/24.04 (2核2G) 一键初始化脚本
# 作用：创建 2G Swap（防内存不足）-> 安装 Docker & Compose -> 准备环境变量模板

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 root 权限运行：sudo bash deploy/aliyun-ecs/setup_ubuntu.sh"
  exit 1
fi

echo "==> [1/4] 检查并配置 2G Swap（保护 2核2G 服务器构建不爆内存）"
if ! swapon --show | grep -q '/swapfile'; then
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "Swap 已启用："
  free -h
else
  echo "Swap 已存在，跳过。"
fi

echo "==> [2/4] 安装 Docker 与 Docker Compose 插件（使用阿里云国内软件源）"
if ! command -v docker >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg lsb-release git
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  ARCH="$(dpkg --print-architecture)"
  CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  echo "deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.aliyun.com/docker-ce/linux/ubuntu ${CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
  systemctl enable --now docker
else
  echo "Docker 已安装：$(docker --version)"
fi

echo "==> [3/4] 配置 Docker 镜像加速（可选通过 DOCKER_MIRROR 传入你的阿里云 ACR 专属加速地址）"
mkdir -p /etc/docker
if [ ! -f /etc/docker/daemon.json ]; then
  if [ -n "${DOCKER_MIRROR:-}" ]; then
    cat > /etc/docker/daemon.json <<EOF
{
  "registry-mirrors": [
    "${DOCKER_MIRROR}",
    "https://docker.1ms.run"
  ]
}
EOF
  else
    cat > /etc/docker/daemon.json <<'EOF'
{
  "registry-mirrors": [
    "https://docker.1ms.run"
  ]
}
EOF
  fi
  systemctl daemon-reload
  systemctl restart docker
else
  echo "/etc/docker/daemon.json 已存在，保持原配置。"
fi

echo "==> [4/4] 准备生产环境变量文件"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env.prod"
if [ ! -f "${ENV_FILE}" ]; then
  cp "${SCRIPT_DIR}/.env.prod.example" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  echo "已生成 ${ENV_FILE}（权限 600，仅 root 可读）。"
else
  echo "${ENV_FILE} 已存在，未覆盖。"
fi

cat <<'DONE'

============================================================
初始化完成！接下来只剩 2 步：

1) 编辑生产环境变量，填入你的 DeepSeek API Key：
   nano /opt/dongwu_xuetu/deploy/aliyun-ecs/.env.prod

2) 一键构建并启动服务：
   cd /opt/dongwu_xuetu/deploy/aliyun-ecs
   docker compose -f docker-compose.prod.yml up -d --build

3) 查看运行状态（backend 显示 healthy、web 显示 Up 即成功）：
   docker compose -f docker-compose.prod.yml ps
============================================================
DONE
