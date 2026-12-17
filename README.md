# 东吴学途参谋（SooPath Advisor · 方案 5++）

> 苏州大学学生校园人工智能应用大赛（学字﹝2026﹞88号）参赛项目
> **申报赛道**：智能体创新应用赛道 ｜ **选题方向**：2. 学业发展支持

## 项目简介

**东吴学途参谋**面向苏州大学学生，打通**“培养方案学分技能树 → 科研实验室/白名单竞赛/发展出路探查 → 学期/月/周任务动态规划”**全流程，严格遵循以下原则：
1. **彻底移除薪资内容**：不做薪酬区间或待遇对比，专注专业能力、培养方案、科研实践与竞赛成长；
2. **硬逻辑算账 + AI 语义协同**：学分加减、先修课锁死图、转专业差额 **100% 由确定性 Python 与 NetworkX 图算法计算**，大模型仅负责大白话解说、论文阅读引导、礼貌邮件模板与多轮任务调优；
3. **事实零编造红线**：所有实验室课题组与全国白名单竞赛记录均强制带 `source_url`、`collected_at`、`confidence_status`（`已核实` / `待核实` / `未检索到`），只采集公开工作邮箱（严禁个人手机），查不到的信息统一标为`未检索到公开信息`。

## MVP 覆盖 6 专业
- 计算机科学与技术（计算机科学与技术学院）
- 人工智能（未来科学与工程学院）
- 金融学（商学院）
- 数学（数学科学学院）
- 汉语言文学（文学院）
- 法学（王健法学院）

## 快速启动与复现

### 方式一：本地开发直接运行（推荐）
1. 复制 `.env.example` 为 `.env`（默认 `APP_LLM_MODE=offline`，无需 API Key 即可跑通完整功能；填入赛事算力凭证切换为 `live` 即激活清单模型）。
2. 启动后端（FastAPI，Python 3.11+）：
   ```powershell
   cd backend
   pip install -r requirements.txt
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```
3. 启动前端（Next.js，Node 20+）：
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
4. 浏览器访问 `http://localhost:3000`。

### 方式二：Docker Compose 一键启动
```bash
cp .env.example .env
docker compose up --build
```

### 校验与评测命令
```powershell
python scripts/validate_data.py
python scripts/security_scan.py
python -m pytest tests/ eval/ -v
```

## 文档导航
- [正式立项设计文档](docs/01-project-charter-and-spec.md)
- [架构、数据与评测设计](docs/02-architecture-data-eval.md)
- [子代理编排与验收门禁手册](docs/03-subagent-orchestration.md)
- [WorkBuddy 外派任务清单](docs/04-workbuddy-dispatch-tasks.md)
