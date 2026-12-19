# 四代理协同工作流与 CLI 调度规范（Workflow v2.0）

> **制定者**：Antigravity 主代理（项目总监 & 前端设计师）  
> **生效日期**：2026-12-19  
> **工作根目录**：`E:\dongwu_xuetu`  

---

## 一、角色分工与模型配置矩阵

| 角色 | 运行载体 | 指定模型与推理档位 | 核心职责 | 写入权限边界 |
|---|---|---|---|---|
| **项目总监 / 主代理 / 前端设计师** | Antigravity 主会话 | 当前主模型 | 制定总方案与架构、前端视觉与交互设计、冻结 API/数据契约、编排调度所有子代理、审查裁决、最终验收、GitHub 推送与上线部署 | 全局统筹（重点掌控 `docs/`、设计系统、最终集成） |
| **资料收集与重复整理子代理** | Antigravity Subagent | `Gemini Helium (High)` | 全量检索苏州大学官方公开资料（培养方案、课题组与导师成就/技能/办公邮箱、竞赛分档、就业路线、保研/考研/考公/奖学金/双创政策），结构化入库并做去重清洗 | 仅写 `E:\dongwu_xuetu\data\` |
| **项目编码子代理（Coder）** | OpenAI Codex CLI (`codex.exe`) | `gpt-6.2-sol` · `model_reasoning_effort="xhigh"`（极高） | 严格依据总监冻结的数据契约与前端设计规范，编写后端引擎/路由、前端页面/组件与单元测试代码 | `backend/`、`frontend/`、`tests/`、`eval/` |
| **代码审查子代理（Reviewer）** | OpenAI Codex CLI (`codex.exe`) | `gpt-6.2-sol` · `model_reasoning_effort="high"`（高） | 对 Coder 产出的全部未提交改动执行独立、严格的代码审查（逻辑 Bug、类型安全、契约一致性、UI 还原度、合规与安全红线），输出结构化问题报告交回总监 | **只读审查**（仅输出审查报告至 `docs/reviews/`） |

---

## 二、已验证的本地 Codex CLI 调度命令模板

本地已验证 Codex CLI 可执行文件路径：
```powershell
$CODEX_EXE = 'C:\Program Files\WindowsApps\OpenAI.Codex_26.1215.4371.0_x64__2p2nqsd0c76g0\app\resources\codex.exe'
```

### 1. 调度编码子代理（`gpt-6.2-sol` 极高推理）
```powershell
& $CODEX_EXE exec `
  -C "E:\dongwu_xuetu" `
  -m "gpt-6.2-sol" `
  -c 'model_reasoning_effort="xhigh"' `
  -s "workspace-write" `
  -o "E:\dongwu_xuetu\docs\reviews\coder_last_run.md" `
  "<精确任务指令，引用冻结契约与设计规范>"
```

### 2. 调度代码审查子代理（`gpt-6.2-sol` 高推理）
```powershell
Set-Location "E:\dongwu_xuetu"
& $CODEX_EXE exec review `
  --uncommitted `
  -m "gpt-6.2-sol" `
  -c 'model_reasoning_effort="high"' `
  -o "E:\dongwu_xuetu\docs\reviews\review_round_N.md" `
  "请作为严格的高级架构师审查本次未提交代码：重点检查 1) 是否偏离 backend/app/schemas.py 契约；2) 潜在运行时异常与边界条件；3) 安全合规红线（零薪资、零手机号、零密钥泄露、XSS/注入风险）；4) 前后端联调隐患。按 P0(阻塞)/P1(重要)/P2(建议) 分级列出文件、行号与修复方案。"
```

---

## 三、端到端六阶段流水线（Pipeline）

```mermaid
flowchart TD
    S0["阶段 0：总监定方案 + GitHub 调研 + 工作流立项"] --> S1["阶段 1：Helium 子代理全量采集苏大资料 -> data/"]
    S0 --> S2["阶段 2：总监冻结 v2.0 schemas.py + 前端美学设计规范"]
    S1 --> G1{"门禁 1：validate_data.py + security_scan.py 通过"}
    S2 --> G1
    G1 --> S3["阶段 3：Codex 6.2-sol (xhigh) 实现后端引擎与路由（模块 1）"]
    S3 --> S4["阶段 4：Codex 6.2-sol (xhigh) 实现前端核心视图与交互（模块 2）"]
    S4 --> R1["合并审查（每 2 个模块一次）：Codex 6.2-sol (high) 联合审查 -> 报告交总监"]
    R1 -->|发现 P0/P1| S4
    R1 -->|通过| S5["阶段 5：总监视觉验收 + 端到端联调 + 全套测试与安全扫描"]
    S5 --> S6["阶段 6：Git 整理提交 -> 推送用户 GitHub 仓库 -> 部署线上演示链接"]
```

---

## 四、审查与质量门禁规则

1. **资料门禁（Helium 产出验收）**：
   - 每条记录必须包含 `source_url`、`collected_at`、`confidence_status`（`已核实`/`待核实`/`未检索到`）；
   - 严禁出现 11 位手机号、严禁出现薪资数字/薪资关键词、严禁编造导师邮箱或虚假论文；
   - 必须通过 `python scripts/validate_data.py` 与 `python scripts/security_scan.py`。
2. **代码门禁（Codex Coder → Reviewer → Director 闭环）**：
   - Coder 每次推进 1 个明确模块，**每完成 2 个模块合并触发一次 Codex 6.2-sol (`high`) 联合审查**（兼顾质量与研发效率）；
   - Reviewer 输出的所有 `P0` 与 `P1` 问题必须由总监确认后发回 Coder 修复，复审清零后方可 `git commit`；
   - 后端必须通过 `python -m unittest` 及真实 HTTP 联调测试；前端必须通过 `npm run typecheck`、`npm run build` 及总监的页面审美与交互检查。
3. **GitHub 与部署交付**：
   - 推送前再次运行 `scripts/security_scan.py` 确保零 `.env` / 密钥泄露；
   - 推送至用户提供的 GitHub 仓库；
   - 部署上线（优先支持 Vercel 托管前端 + 云端/内置演示 API 模式，确保评委点开链接即可零门槛体验完整交互），并将 GitHub 仓库地址与在线网站链接交付用户。
