# SooPath Advisor v24.0 下一代学业智能体架构优化报告

**审查立场：首席架构师 / 工程可行性审查官**  
**审查方式：只读，未修改任何代码或文档。**  
**审查结论：建议有条件推进，先冻结运行时协议与隐私边界，再扩展智能体能力。**

> **审查范围说明**
>
> 本次工作区的命令执行组件缺少 `codex-code-mode-host.exe`，备用编辑器和浏览器访问也未获授权，因此未能实际读取蓝图及指定的 8 个源码文件。
>
> 以下报告依据你明确提供的六个架构议题、技术栈、文件职责和升级目标进行设计审查。所有预算、字段、事件和代码分层均为**建议冻结的候选契约**，不是已核实的现有实现。第二个新增工具的名称、蓝图原有 Wave 划分、六层依赖矩阵以及大赛官方五维名称仍需原文核对。为避免误导，本报告不虚构源码行号、现有测试结果或官方评分。

---

# 一、执行摘要

## 1.1 核心判断

v24.0 最值得投入的升级，是让学业智能体具备以下四项可验证能力。

1. **知道什么时候信息不足，能够主动追问。**
2. **知道什么时候结论具有风险，能够主动核验。**
3. **能够把复杂的学生材料转换成用户可确认的结构化信息。**
4. **在网络、模型、后端出现故障时，仍然保持可信、可解释的行为。**

从第一性原理推导，SooPath Advisor 的核心价值可以表达为：

\[
产品价值 =
学业决策质量
\times 证据可信度
\times 行动可执行性
\times 服务可用性
\]

其中任何一项接近零，增加智能体数量、工具数量或动画复杂度都很难挽救整体体验。

因此，建议将 v24.0 的核心目标定义为：

> 在有限的模型调用、延迟和隐私预算内，完成一次可追问、可核验、可解释、可继续执行的学业决策闭环。

---

## 1.2 建议优先级

| 优先级 | 架构决策 | 审查意见 |
|---|---|---|
| P0 | ReAct 全局执行预算 | 必须先于多智能体扩展 |
| P0 | Clarification 中断与续跑协议 | 必须冻结状态机、幂等和过期语义 |
| P0 | 浏览器解析隐私边界 | 必须实行字段白名单投影 |
| P0 | 静态降级读写隔离 | 禁止静默伪造写入成功 |
| P0 | Python / Worker 契约一致性 | 必须建立共享测试向量 |
| P0 | SSE 终态唯一性 | 必须覆盖异常、取消和中断 |
| P1 | 条件式 Critic | 推荐，受统一预算约束 |
| P1 | 工具动态选择 | 推荐，减少输入 Token |
| P1 | 可交互 Artifact | 推荐，突出学业规划价值 |
| P2 | 多智能体独立人格与长对话 | 建议延期 |
| P2 | 完整离线智能体或本地数据库同步 | 建议延期 |
| P2 | 通用文档理解与复杂 OCR | 建议延期 |

---

# 二、第一性原理审查

## 2.1 学业智能体最重要的三个约束

### 约束一：事实与建议必须分离

学业系统中的信息至少存在三种不同性质。

| 信息类型 | 示例 | 推荐权威来源 |
|---|---|---|
| 确定性事实 | 学分、课程先修关系、绩点计算结果 | 确定性引擎 |
| 制度性事实 | 推免政策、毕业要求、培养方案 | 带适用范围和版本的证据 |
| 推断性建议 | 未来发展路径、备考安排、选课偏好 | LLM 与可解释规则 |

建议 v24.0 直接冻结以下原则。

- LLM 不独立计算最终绩点。
- LLM 不创造培养方案中的课程要求。
- LLM 不凭语义相似度断言学生满足毕业或推免资格。
- 缺少适用年级、专业、政策版本时，输出条件性结论。
- 模型建议与正式制度结论在前端具有不同的视觉标识。

如果某项结论无法被证据或确定性计算支持，就必须进入补充信息、降低置信程度或明确无法判断的路径。

### 约束二：学生数据最小化

用户上传材料，并不意味着授权系统将材料的全部内容交给模型。

成绩单中真正需要的可能只有：

- 课程类别；
- 成绩区间；
- 学分；
- 修读状态；
- 学期；
- 经确认的绩点及其计算口径。

简历中真正需要的可能只有：

- 技能标签；
- 经历类型；
- 经历时长区间；
- 项目方向；
- 用户主动确认的发展偏好。

姓名、学号、手机号、具体住址、精确日期等信息通常不能改善核心学业建议，却会显著增加隐私风险。

### 约束三：智能体执行必须有界

无论未来接入多少个工具、多少种模型或多少个内部角色，一次用户任务都必须存在明确的上限。

建议所有执行路径共同遵守五项约束：

```text
全局时间预算
全局模型调用预算
全局工具调用预算
全局 Token 预算
全局交互中断预算
```

任何内部智能体不得重新申请一套独立且完整的预算。

---

# 三、蓝图第六节六个架构议题逐条裁决

# 议题一：11 工具、多智能体延迟预算与 Critic 策略

## 3.1 裁决

**保留 11 工具注册能力，取消默认全量注入、默认多智能体串行协作、默认 Critic 二次审查。**

推荐采用：

```text
用户请求
   │
   ▼
确定性预处理与风险识别
   │
   ▼
按任务选择工具子集
   │
   ▼
单一主智能体 ReAct
   │
   ├── 信息缺失 ──→ Clarification
   │
   ├── 规则校验 ──→ 确定性引擎
   │
   └── 高风险且有预算 ──→ Critic
                              │
                              ▼
                       受控输出与 Artifact
```

建议将 Planner、Reviewer、Critic 理解为可以按需启用的执行阶段。第一版没有必要为每个角色建立独立会话、记忆系统、工具注册表和完整 ReAct 循环。

---

## 3.2 延迟预算

以下是建议验收目标，需使用实际模型、网络和部署环境进行压测校准。

| 指标 | 普通问答 | 复杂规划 | 高风险审查 |
|---|---:|---:|---:|
| 首个有效进度事件 P95 | ≤500ms | ≤500ms | ≤500ms |
| 首个有意义内容 P95 | ≤3s | ≤5s | ≤7s |
| 完整响应 P95 | ≤8s | ≤15s | ≤20s |
| 服务端硬截止 | 12s | 22s | 25s |
| 模型调用硬上限 | 2 | 3 | 4 |
| 工具实际执行上限 | 3 | 5 | 6 |
| 同批工具并发上限 | 2 | 3 | 3 |
| Critic 调用 | 0 | 0～1 | 0～1 |
| 澄清中断上限 | 1 | 2 | 2 |

需要严格区分以下指标：

- **首个进度事件**可以表示系统已收到请求。
- **首个有效内容**必须包含用户可以理解的有效信息。
- **完整响应**至少包含最终结论或明确的受控降级结果。

不能通过持续输出“正在思考”“正在深度分析”等固定文本制造低延迟指标。

### 推荐复杂规划预算拆分

| 阶段 | 建议预算 |
|---|---:|
| 请求校验、路由、上下文准备 | 0.3s |
| 首次 LLM 决策 | 3.5s |
| 工具执行 | 2.0s |
| 结果整合与回答 | 5.0s |
| 可选 Critic | 3.0s |
| 网络与尾部缓冲 | 1.2s |
| 合计 | 15.0s |

这里的部分阶段可以重叠执行。不得将各阶段超时串联后再额外添加无限重试。

---

## 3.3 Token 与成本预算

建议以一次逻辑任务为计费和预算单位。

| 任务类型 | 累计输入 Token | 累计输出 Token |
|---|---:|---:|
| 普通问答 | 8,000 | 1,500 |
| 复杂规划 | 18,000 | 3,000 |
| 高风险审查 | 24,000 | 4,000 |

以上为候选上限，包括工具 Schema、历史消息、工具结果、Critic 输入输出与重试消耗。

成本公式：

\[
C=\sum_{i=1}^{n}
\left(
\frac{I_iP_{in,i}}{10^6}
+
\frac{O_iP_{out,i}}{10^6}
\right)
\]

其中 \(I_i\) 和 \(O_i\) 分别为第 \(i\) 次模型调用的输入、输出 Token 数量。

**建议不要在蓝图中承诺固定的人民币单次成本，除非同时冻结模型价格、计费口径及压测样本。**

### 11 工具的主要成本风险

假设单个工具描述平均占用 350 Token，11 个工具共约 3,850 Token。三次重复携带工具定义，就可能产生约 11,550 个输入 Token。

这只是示例估算，实际大小应通过目标模型的 Token 统计方式测量。

建议：

- 全量注册 11 个工具。
- 单次默认暴露 3～5 个相关工具。
- 上限 6 个，特殊场景显式放宽。
- 使用确定性分类或规则选择工具组。
- 工具结果先经过结构化裁剪。
- 禁止将完整数据库记录、原始文档或完整检索结果重复塞入上下文。
- 工具选择器本身不额外请求一次大模型。

---

## 3.4 Critic 触发条件

建议建立可测试的确定性风险规则。

| 风险信号 | 处理方式 |
|---|---|
| 涉及毕业资格、推免资格、正式政策条件 | 先校验证据，必要时启用 Critic |
| 工具结果互相冲突 | 强制进入冲突处理 |
| 关键数字与计算引擎返回不一致 | 以确定性结果为准 |
| 规划存在明确时间冲突 | 优先执行规则校验 |
| 证据版本不适用 | 禁止输出确定性资格判断 |
| 普通介绍、概念解释 | 跳过 Critic |
| 简单总结、翻译、格式化 | 跳过 Critic |

### 建议触发逻辑

```python
should_run_critic = (
    risk_level == "high"
    and evidence_is_sufficient
    and critic_calls == 0
    and remaining_model_calls >= 1
    and remaining_time_ms >= 4000
    and remaining_token_budget >= critic_min_budget
    and not critic_breaker_open
)
```

特别注意：

**缺少必要证据时，不应该调用 Critic 试图补出事实。**

此时应该追问、检索有效资料或者拒绝给出确定性结论。

### Critic 输出建议

```json
{
  "verdict": "revise",
  "issues": [
    {
      "code": "UNSUPPORTED_POLICY_CLAIM",
      "severity": "high",
      "claim_id": "claim_03",
      "action": "remove_or_qualify"
    }
  ]
}
```

建议仅允许以下裁决：

```text
pass
revise
insufficient_evidence
```

Critic 不具备以下权限：

- 再次调用 Critic；
- 开启新的 ReAct 循环；
- 修改学生档案；
- 创建独立长期记忆；
- 将未经确认的假设写入事实；
- 直接发布未经主流程验证的最终结论。

### 一个容易被忽略的问题

如果主智能体已经把错误结论逐字流式发送到前端，Critic 随后发现错误，用户仍然可能已经看到甚至复制了该结论。

因此建议采用风险分级输出：

- 普通建议允许直接流式输出；
- 高风险资格结论先生成候选结果；
- 完成规则校验和必要审查后，再发送最终结论；
- 审查期间仅展示可公开的进度和已验证事实。

---

## 3.5 Critic 熔断

建议设置两级熔断。

| 级别 | 建议策略 |
|---|---|
| 单次任务 | Critic 最多一次，超时 3s，禁止自动重试 |
| 服务实例 | 最近 20 次有效调用中失败率 ≥50%，且至少存在 10 次样本，熔断 60s |
| 半开恢复 | 允许 1 次受控探测，成功关闭，失败重新熔断 |

熔断后的用户可见行为必须遵循：

- 保留已经校验的事实。
- 标注自动复核未完成。
- 将暂时无法确认的高风险结论改为条件性建议。
- 不得将跳过 Critic 显示为“已通过审查”。

---

# 议题二：`request_student_clarification` 中断续跑与防死循环

## 4.1 裁决

**采用显式业务中断、结束当前 SSE 连接、通过新请求恢复执行的设计。**

禁止让一个 HTTP 请求、Python 协程或 Worker 实例长期等待学生输入。

建议状态机：

```text
CREATED
   │
   ▼
RUNNING
   │
   ├──→ WAITING_FOR_INPUT
   │           │
   │           ├──→ EXPIRED
   │           ├──→ CANCELLED
   │           └──→ RESUMING ──→ RUNNING
   │
   ├──→ COMPLETED
   ├──→ FAILED
   └──→ CANCELLED
```

`WAITING_FOR_INPUT` 是当前传输流的终态，同时是逻辑任务的非终态。

这两个概念必须在蓝图中明确分开。

---

## 4.2 续跑协议

### 第一次请求

学生提问：

> 我现在的成绩还有机会争取推免吗？

系统发现缺少适用年级、专业或排名信息，产生澄清请求。

```text
RUNNING
→ clarification_required
→ done(status=waiting_for_input)
→ 关闭 SSE
```

### 学生补充信息

前端通过新的 POST 请求提交结构化答案。

```json
{
  "protocol_version": "24.0",
  "request_id": "req_002",
  "resume": {
    "continuation_id": "cnt_01JABC123456789",
    "clarification_id": "clr_001",
    "answers": [
      {
        "field": "ranking_band",
        "value": "top_20"
      }
    ]
  }
}
```

服务端依次完成：

1. 校验会话所有权和身份绑定。
2. 校验续跑凭据有效期。
3. 校验当前状态是否允许恢复。
4. 校验答案是否属于当前问题允许的字段和选项。
5. 使用原子状态变更防止重复消费。
6. 恢复已验证的必要上下文。
7. 扣减原逻辑任务的剩余预算。
8. 继续执行。

### 建议的状态保存方式

| 数据 | 是否保存 |
|---|---|
| 原始任务意图 | 保存必要摘要 |
| 已确认的结构化字段 | 保存 |
| 已完成工具结果 | 按需保存必要摘要及来源 |
| 已消耗执行预算 | 必须保存 |
| 已询问字段集合 | 必须保存 |
| 用户上传原始文件 | 禁止 |
| 模型隐式推理过程 | 禁止 |
| 完整对话副本 | 默认不保存 |
| 服务端内部提示词 | 禁止向前端返回 |

建议默认续跑有效期为 15 分钟。

如果 Worker 没有可用的持久化状态能力，应显式关闭跨请求安全续跑，或者采用经过服务端完整性保护、严格最小化且满足隐私要求的状态方案。不得依赖 Worker 模块级变量保存学生会话。

---

## 4.3 防死循环规则

推荐冻结以下硬规则。

| 规则 | 上限 |
|---|---:|
| 单次中断问题数 | 3 |
| 单个问题选项数 | 6 |
| 单次逻辑任务中断次数 | 2 |
| 同一字段重复主动询问 | 原则上 0 次 |
| 单个自由文本答案 | 200 字符 |
| 续跑有效期 | 15 分钟 |
| 相同续跑凭据成功消费次数 | 1 |

用户答案无法通过格式校验时，可以允许前端就地更正，无须启动新的模型轮次。

建议维护：

```text
asked_fields
answered_fields
skipped_fields
clarification_count
remaining_budget
```

防循环条件：

```python
if clarification_count >= 2:
    return conditional_answer()

if requested_fields <= answered_fields | skipped_fields:
    return conditional_answer()

if no_new_information_required:
    continue_execution_without_clarification()
```

### 必须提供“暂不提供”选项

例如用户不愿提供具体排名，系统应允许：

> 在缺少排名信息的情况下，我可以分别按照前 10%、前 20% 和其他情况说明需要满足的条件。

不能不断要求用户补齐隐私信息，直至退出产品。

---

## 4.4 幂等和异常语义

| 场景 | 建议处理 |
|---|---|
| 用户双击继续 | 相同 `request_id` 返回同一处理结果或明确进行中 |
| 不同请求重复消费同一凭据 | `409 CONTINUATION_CONSUMED` |
| 凭据过期 | `410 CONTINUATION_EXPIRED` |
| 用户与会话不匹配 | `403` 或统一不可见的 `404` |
| 答案超出允许范围 | `422 INVALID_CLARIFICATION_ANSWER` |
| 用户取消 | `cancelled` |
| 预算耗尽 | 返回受控的条件性答案 |
| 浏览器刷新 | 恢复有效澄清状态，或明确提示重新开始 |

对于 OpenAI 风格的工具调用消息，恢复时还必须确保每个历史工具调用拥有匹配的工具结果。不得仅拼接一条新的用户文本，留下悬空的工具调用记录。

---

# 议题三：`api.ts` 本地断连降级边界与快速探测熔断

## 5.1 裁决

**降级应按接口能力和数据语义决策，禁止对所有请求统一使用 `catch → 静态数据`。**

这是此次升级中最容易造成业务可信度事故的地方。

## 5.2 读写边界

| 请求类型 | 允许自动降级 | 推荐行为 |
|---|---|---|
| 公共课程目录 | 允许 | 使用带版本的静态快照 |
| 公共培养方案 | 允许 | 展示适用年级与快照日期 |
| 公共政策介绍 | 有条件 | 标注时效性与证据来源 |
| 纯前端绩点模拟 | 允许 | 明确计算口径和适用范围 |
| 用户个人档案读取 | 严格限制 | 仅允许明确授权的本地已有数据 |
| 用户档案更新 | 禁止 | 明确更新未完成 |
| 任务完成状态写入 | 禁止伪成功 | 可提供明确的本地草稿 |
| 收藏、提醒和账户设置 | 禁止伪成功 | 提示需要恢复联网 |
| 用户历史会话 | 严格限制 | 禁止跨账户复用本地数据 |
| 真实 AI 推理 | 禁止冒充 | 返回有限规则能力或明确不可用 |
| 文件解析 | 允许本地执行 | 禁止上传原始文件 |
| 正式资格判断 | 禁止使用过期快照确认 | 输出待核实信息 |

### 特别强调

以下代码模式应列为 Wave 4D 的阻断项。

```ts
try {
  return await request(...)
} catch {
  return mockSuccess()
}
```

尤其是：

```text
POST
PUT
PATCH
DELETE
```

HTTP 方法只是第一层判断。对于使用 POST 实现的只读查询，应根据接口显式声明其业务语义。

---

## 5.3 推荐的能力声明

```ts
type FallbackPolicy =
  | "public_snapshot"
  | "local_compute"
  | "local_draft"
  | "online_only";

interface EndpointPolicy {
  operation: "read" | "write" | "compute";
  fallback: FallbackPolicy;
  requiresAuth: boolean;
  freshnessRequired: boolean;
}
```

建议所有接口缺省采用：

```ts
fallback: "online_only"
```

只有显式进入白名单的接口才能自动降级。

---

## 5.4 快速探测与熔断

推荐健康状态机：

```text
UNKNOWN
   │
   ▼
CLOSED ──连续可用性故障──→ OPEN
   ▲                         │
   │                         │ 冷却到期
   │                         ▼
   └──────探测成功──────── HALF_OPEN
```

### 建议参数

| 参数 | 候选值 |
|---|---:|
| 独立健康探测超时 | 800ms |
| 本地 API 首次连接容忍时间 | 1,200ms |
| 连续网络失败阈值 | 2 次 |
| 首次熔断时间 | 15s |
| 再次失败冷却时间 | 30s、60s |
| 最大冷却时间 | 60s |
| 半开并发探测 | 1 |
| 探测成功缓存 | 15s |
| 健康探测数据 | 不包含学生数据 |

这些时间仅适用于连接和健康探测，不能直接作为整个 LLM 生成或 SSE 响应的请求超时。

建议：

- 第一次请求直接使用正常接口，避免所有请求都先执行一次健康检查。
- 多个并发请求共享同一份探测 Promise。
- 熔断期间允许支持降级的接口快速返回。
- 恢复时使用单次半开探测。
- 保留用户主动重试入口。
- 按后端地址和能力类别隔离熔断状态。

### 错误分类

| 错误 | 计入可用性熔断 | 允许公共静态降级 |
|---|---|---|
| 网络连接失败 | 是 | 是 |
| 连接超时 | 是 | 是 |
| 502 / 503 / 504 | 是 | 是 |
| 401 / 403 | 否 | 禁止掩盖权限错误 |
| 400 / 422 | 否 | 否 |
| 404 | 默认否 | 否 |
| 429 | 独立限流机制 | 视接口政策 |
| 用户主动 Abort | 否 | 否 |
| SSE 已收到部分内容后断开 | 独立分类 | 禁止混拼结果 |

### 最容易漏掉的事故

一次在线回答已经输出一半，随后网络断开。如果前端自动调用另一个数据源追加回答，就可能把两个不同的推理结果拼接为同一份结论。

建议强制规定：

> 已经输出业务内容的 SSE 流中断后，保留已收到内容并标注未完成。切换执行来源必须创建独立的新回答，禁止静默追加。

---

## 5.5 降级结果必须携带来源

```json
{
  "data": {},
  "meta": {
    "source": "static_snapshot",
    "degraded": true,
    "snapshot_version": "2026-fall",
    "as_of": "2026-09-01",
    "reason": "backend_unreachable",
    "writable": false
  }
}
```

前端需要直接展示：

> 当前使用本地课程快照，更新日期为 2026-09-01。个人档案修改和实时政策查询暂不可用。

示例日期仅用于说明字段格式。

---

# 议题四：浏览器端成绩单与简历解析防漏脱敏边界

## 6.1 裁决

**本地解析、白名单提取、用户确认、最小上传、服务端再次验证。**

单纯使用正则表达式涂黑姓名和手机号，无法建立可靠的防泄漏边界。

原因包括：

- PDF 文本层和视觉层不一致；
- OCR 识别错误；
- 表格字段错位；
- 姓名被拆分；
- 个人信息出现在页眉、页脚和文件元数据中；
- 简历中的自然语言具有高度可识别性；
- 自由文本可能携带提示注入内容。

## 6.2 推荐处理管线

```text
浏览器选择文件
       │
       ▼
文件格式与资源限制
       │
       ▼
本地 Web Worker 解析
       │
       ▼
结构化字段提取
       │
       ▼
白名单投影与敏感信息检测
       │
       ▼
用户预览、修改、确认
       │
       ▼
最小化结构化 DTO
       │
       ▼
服务端严格 Schema 验证
       │
       ▼
确定性引擎 / LLM
```

系统不得建立从文件原文直接流入 Prompt 的路径。

---

## 6.3 成绩单允许字段

| 字段 | 默认策略 |
|---|---|
| 标准课程 ID | 允许 |
| 已确认的课程类别 | 允许 |
| 学分 | 允许 |
| 学期序号 | 允许 |
| 成绩区间 | 优先允许 |
| 精确分数 | 仅明确需要且经确认 |
| 绩点计算体系 | 允许 |
| 重修状态 | 经确认允许 |
| 姓名 | 禁止 |
| 学号 | 禁止 |
| 身份证号 | 禁止 |
| 手机号、邮箱 | 禁止 |
| 原始 PDF 文本 | 禁止 |
| 文件名及本地路径 | 禁止 |
| 签章、二维码、头像 | 禁止 |

建议优先本地完成 GPA、已修学分、课程分布等确定性汇总。

如果任务只需要总学分和绩点区间，就没有理由发送完整的课程成绩列表。

## 6.4 简历允许字段

```json
{
  "document_type": "resume",
  "skills": [
    "python",
    "sql"
  ],
  "experience_types": [
    "research",
    "internship"
  ],
  "experience_duration_band": "3_to_6_months",
  "project_domains": [
    "data_analysis"
  ]
}
```

不建议在 v24.0 第一阶段支持以下字段直接进入模型：

- 原始自我介绍；
- 完整项目描述；
- 具体联系人；
- 详细家庭信息；
- 个人社交主页；
- 精确的组织和时间组合；
- 对外公开后仍可能重新识别个人的长文本。

对于专业名与技能名，可使用受控词表映射。无法识别的内容默认要求用户手动选择，不能退回原文上传。

---

## 6.5 资源和解析边界

| 限制项 | 建议首版上限 |
|---|---:|
| PDF 文件 | 5 MiB |
| 文档页数 | 10 |
| 提取文本量 | 50,000 字符 |
| 课程记录 | 200 条 |
| 技能标签 | 30 个 |
| 单条解析任务 | 8s |
| 同时解析文件 | 1 个 |

首版优先支持具有可提取文本层的 PDF 和可控 CSV 模板。

以下能力建议延期：

- 任意图片 OCR；
- 扫描件复杂版式理解；
- 任意 Word 文档内部对象解析；
- 自动上传第三方文档识别服务；
- 高度自由的简历全文理解。

### 必须覆盖的隐私出口

| 出口 | 要求 |
|---|---|
| HTTP 请求体 | 仅投影后的 DTO |
| SSE 事件 | 禁止文件原文 |
| 浏览器控制台 | 禁止原始内容 |
| 前端异常上报 | 禁止携带文件与表格内容 |
| 后端访问日志 | 禁止记录请求体 |
| LLM 调用日志 | 禁止原始学生材料 |
| localStorage / IndexedDB | 默认禁止存储原始材料 |
| URL 和查询参数 | 禁止携带学生字段 |
| Artifact 导出 | 用户预览并主动确认 |
| 第三方分析 SDK | 不得接收材料内容 |

还应检查前端解析依赖是否会自动访问外部 CDN、字体、Worker 脚本或远程 OCR 服务。

### 最重要的工程验收

准备包含虚构学号、姓名、手机号和邮箱的测试材料，执行完整导入流程。

通过网络请求捕获、日志检查和浏览器存储检查验证：

```text
原始身份标识外发次数 = 0
原始文件外发次数 = 0
未确认结构化数据外发次数 = 0
```

本地解析属于降低数据暴露的工程措施，仍需要结合实际部署、数据处理规则和依赖行为完成正式隐私审查。

---

# 议题五：后端与静态 / Worker 双端同构防漂移

## 7.1 裁决

**冻结共享契约和关键行为，允许不同运行环境具备不同能力。**

强行要求 Python、Worker、纯静态前端三套环境拥有完全相同的运行时，会引入长期维护成本。

建议明确三者的能力范围。

| 能力 | Python 后端 | Worker | 纯静态 |
|---|---|---|---|
| 工具参数验证 | 必须 | 必须 | 有需要时 |
| 事件契约 | 必须 | 必须 | 支持的事件适用 |
| 模型调用 | 支持 | 按部署能力 | 不直接持有服务端密钥 |
| 确定性规则 | 权威实现 | 按能力支持 | 受控子集 |
| 用户档案持久化 | 按系统能力 | 需独立存储支持 | 不伪造 |
| 安全续跑 | 有状态支持 | 需明确状态方案 | 默认关闭 |
| 公共快照 | 支持 | 支持 | 支持 |
| 原始文件解析 | 无须接收文件 | 无须接收文件 | 浏览器本地执行 |

---

## 7.2 推荐单一契约源

以下目录仅为建议，实际位置应服从现有仓库约束。

```text
contracts/
└── agent/
    └── v24/
        ├── request.schema.json
        ├── events.schema.json
        ├── tool-manifest.json
        ├── capabilities.schema.json
        ├── tools/
        │   ├── clarification.schema.json
        │   └── scenario.schema.json
        └── fixtures/
            ├── requests/
            ├── events/
            ├── tools/
            ├── interrupted/
            ├── degraded/
            └── invalid/
```

推荐三层防漂移机制：

### 第一层：Schema 一致性

- 固定协议版本。
- 统一字段名、枚举、长度和必填性。
- Python、TypeScript、Worker 消费相同的 JSON Schema 或由其生成的绑定。
- 构建阶段检测生成产物是否过期。
- 对模型厂商不支持的 JSON Schema 关键字，通过服务端执行前校验补足。

### 第二层：行为一致性

共享测试用例：

```json
{
  "case_id": "clarification_already_answered",
  "input": {
    "asked_fields": [
      "ranking_band"
    ],
    "answered_fields": [
      "ranking_band"
    ]
  },
  "expected": {
    "may_request_clarification": false,
    "reason": "field_already_resolved"
  }
}
```

相同输入分别运行 Python 和 JavaScript 的实际决策逻辑。

比较：

- 是否允许工具执行；
- 是否触发澄清；
- 是否允许继续；
- 错误代码；
- 风险等级；
- 预算消耗；
- 终态类型；
- 是否发生降级。

不建议对完整自然语言回答做逐字快照比较。

### 第三层：能力协商

```json
{
  "protocol_version": "24.0",
  "runtime": "worker",
  "capabilities": {
    "agent_stream": true,
    "clarification_resume": false,
    "critic": true,
    "profile_write": false,
    "artifact_preview": true,
    "public_snapshot": true
  }
}
```

前端根据已确认能力开放相应入口。

缺少某项能力时，应显式显示不可用或受限模式。

---

## 7.3 高风险漂移点

| 漂移点 | 风险 |
|---|---|
| Python 与 JS 字符长度口径不同 | Unicode 请求出现不同验证结果 |
| Python 与 JS 浮点和舍入差异 | 绩点模拟结果不一致 |
| `null`、缺省字段、空字符串语义不同 | 澄清字段误判 |
| 工具名称不同 | 模型调用成功但运行时无法分派 |
| 两端分别维护 Prompt 中的参数描述 | 参数语义逐步偏移 |
| 两端分别维护预算 | Worker 成本失控 |
| SSE 事件命名不同 | 前端状态无法收敛 |
| 默认允许未知工具参数 | 隐私字段进入模型 |
| Worker 使用内存保存跨请求状态 | 续跑随机丢失 |

建议将数值口径、舍入模式、时间格式和空值行为写入共同测试向量。

---

# 议题六：六层架构防踩坑与必补单测

## 8.1 裁决

六层架构是否合规，需要以 `scripts/check_architecture.py` 中的真实层定义、导入矩阵和豁免条目为准。

在未读取脚本的情况下，不能宣称现有项目具体层号或依赖边界已经确认。

但可以先冻结下列职责约束。

## 8.2 文件级改造边界

| 文件 | 推荐承载职责 | 应避免的职责 |
|---|---|---|
| `scripts/check_architecture.py` | 检查依赖方向、违规导入、豁免范围 | 为新功能无条件扩大豁免 |
| `react_runtime.py` | 执行预算、工具调度、状态迁移、事件生成 | 直接实现绩点与制度计算 |
| `v22_tool_schemas.py` | 工具描述、结构化输入定义 | 依赖模型客户端、HTTP 请求、数据库 |
| `agent_proxy_core.mjs` | Worker 契约适配、校验、运行时控制 | 复制无法验证的一整套业务逻辑 |
| `api.ts` | 请求、错误分类、连接探测、降级路由 | React UI 状态与学业决策 |
| `useAgentSession.ts` | 会话状态、流消费、取消、续跑、幂等 | 直接解析 PDF、执行复杂学业规则 |
| `AgentChatWorkbench.tsx` | 对话展示、澄清卡片、用户操作 | 直接控制模型与后端运行时 |
| `ArtifactCanvasPanel.tsx` | 结构化成果展示、预览、导出确认 | 直接发起隐式写入或执行任意内容 |

### 核心依赖原则

```text
交互入口
    ↓
应用编排
    ↓
业务能力与领域契约
    ↓
底层数据和基础设施适配
```

该图仅表示建议职责方向，实际六层映射必须与架构检查脚本核对。

重点禁止以下循环：

```text
工具 Schema → ReAct Runtime → 工具 Schema
```

```text
领域引擎 → LLM Client → 领域引擎
```

```text
底层数据模块 → API 路由 → 底层数据模块
```

```text
api.ts → useAgentSession → api.ts
```

建议执行器通过显式的工具注册接口或依赖注入接收执行能力。

工具实现返回领域结果，由编排层将结果转换为 SSE 事件。领域引擎不应自行构造面向浏览器的 SSE 文本。

---

## 8.3 架构检查必须覆盖的漏洞

建议审查 `check_architecture.py` 是否覆盖：

- 绝对导入和相对导入；
- `from ... import ...`；
- 包级 `__init__.py` 重导出；
- 函数内部延迟导入；
- 新增目录未归属任何层；
- 新增文件被扫描规则意外忽略；
- 过宽的路径豁免；
- 同层依赖引入的循环；
- 动态导入与插件注册实际边界；
- 测试辅助模块进入生产依赖；
- 新增工具实现绕过既有应用服务。

不建议以增加大量白名单的方式修复架构检查失败。

---

## 8.4 必补单测清单

以下以独立测试场景为单位，建议至少建立 40 项核心回归测试。

| 编号 | 测试场景 | 优先级 |
|---|---|---|
| RT01 | 普通任务不触发 Critic | P0 |
| RT02 | 高风险且证据充分时触发一次 Critic | P0 |
| RT03 | Critic 超时返回条件性结论 | P0 |
| RT04 | Critic 不允许递归 | P0 |
| RT05 | 模型调用预算达到上限 | P0 |
| RT06 | 工具预算达到上限 | P0 |
| RT07 | 全局截止时间覆盖所有阶段 | P0 |
| RT08 | 未注册工具被拒绝 | P0 |
| CL01 | 正常中断与续跑 | P0 |
| CL02 | 重复询问字段被阻止 | P0 |
| CL03 | 用户跳过后不再次强问 | P0 |
| CL04 | 超过两次澄清受控终止 | P0 |
| CL05 | 重复续跑凭据原子消费 | P0 |
| CL06 | 续跑凭据过期 | P0 |
| CL07 | 跨会话续跑被拒绝 | P0 |
| CL08 | 恢复后预算不重置 | P0 |
| SE01 | 每条流存在唯一终态 | P0 |
| SE02 | SSE UTF-8 多字节分包 | P0 |
| SE03 | SSE 多行 data 与 CRLF | P0 |
| SE04 | 流取消后忽略迟到事件 | P0 |
| SE05 | 未知非关键事件兼容 | P1 |
| SE06 | 缺失终态时标记连接中断 | P0 |
| FB01 | 公共只读接口成功降级 | P0 |
| FB02 | 写请求断网不返回伪成功 | P0 |
| FB03 | 401/403 不被静态结果掩盖 | P0 |
| FB04 | 并发请求只触发一次健康探测 | P0 |
| FB05 | 半开探测恢复 | P1 |
| FB06 | 已输出的 SSE 不混入静态结果 | P0 |
| PV01 | 文件身份信息不进入请求体 | P0 |
| PV02 | 未知 DTO 字段被拒绝 | P0 |
| PV03 | 原始文件不进入日志和浏览器存储 | P0 |
| PV04 | 用户未确认时不发送材料 | P0 |
| PV05 | 超大文件与超时解析被终止 | P0 |
| PV06 | 文档中的指令文本不进入系统指令 | P0 |
| CT01 | Python 与 JS 工具 Schema 一致 | P0 |
| CT02 | 双端共享非法输入测试向量 | P0 |
| CT03 | 双端状态及错误代码一致 | P0 |
| AR01 | 新工具加入后架构依赖合规 | P0 |
| AR02 | 反向依赖负例能够被检查器检测 | P0 |
| UI01 | Artifact 预览不触发业务写入 | P0 |
| UI02 | 新会话不继承旧会话待澄清状态 | P0 |

---

# 四、蓝图中的潜在过度设计与伪需求

以下项目应对照蓝图原文逐条筛查。如果原文已经设置相应约束，则无需重复建设。

| 潜在设计 | 风险 | 建议替代方案 |
|---|---|---|
| 每轮默认启动多个独立智能体 | 请求延迟与成本成倍增长 | 单主智能体加条件式阶段 |
| 11 个工具始终全量注入 | 输入 Token 高、误选工具 | 按意图选择工具子集 |
| 每轮必经 Critic | 简单问答也承担审查延迟 | 风险触发 |
| Critic 反复修订直到满意 | 无界循环 | 最多一次审查 |
| 澄清时 HTTP 长连接等待 | 占用服务资源、续跑脆弱 | 显式中断和新请求恢复 |
| 全部接口自动切换静态模式 | 数据真实性受损 | 显式能力白名单 |
| 浏览器解析后发送脱敏全文 | 仍可能泄漏身份 | 受控结构化投影 |
| 三端完整复制智能体执行器 | 行为持续漂移 | 共享契约和测试向量 |
| 独立的复杂消息总线 | 增加状态同步成本 | 单一事件流和 reducer |
| 展示完整模型思维链 | 隐私、可信度与产品风险 | 展示证据和可解释步骤 |
| 自动保存用户所有规划 | 产生未经确认的写入 | 草稿、预览、确认 |
| 通用 HTML Artifact | 引入不必要的渲染风险 | 类型化组件渲染 |
| 引入完整离线同步机制 | 冲突解决成本过高 | 只读快照与显式草稿 |
| 自动推断学生敏感属性 | 难验证、隐私风险高 | 用户主动提供必要字段 |

## 4.1 特别建议删除的三个目标

### 删除目标一：工具使用率越高越好

工具调用次数本身没有正向价值。

正确的评价指标应为：

- 必要工具调用正确率；
- 不必要工具调用比例；
- 一次任务完成率；
- 事实错误率；
- 平均模型与工具成本。

### 删除目标二：所有问题必须给出明确答案

对于学业资格与政策问题，承认信息不足是系统可信度的重要体现。

应允许以下结果成为成功状态：

- 已完成条件性分析；
- 等待学生补充；
- 已定位缺失政策证据；
- 已明确无法判断及下一步核实方式。

### 删除目标三：多智能体数量作为主要创新点

评委更容易感知的创新是完整的用户任务闭环：

> 上传成绩单 → 本地提取 → 用户确认 → 发现缺失排名 → 主动追问 → 比较两条发展路径 → 给出证据与行动计划 → 人工确认保存。

这条路径比展示多个智能体头像相互讨论更具有说服力。

---

# 五、Wave 4A～4E 接口冻结建议

以下为建议的职责重新划分。若蓝图已有不同 Wave 定义，应将相应契约映射回原有阶段。

| Wave | 建议冻结内容 | 退出条件 |
|---|---|---|
| 4A | 请求、工具、SSE、预算、状态机 | 协议样例和非法输入测试通过 |
| 4B | Python 与 Worker 执行行为 | 双端契约测试通过 |
| 4C | 前端会话、澄清、Artifact、文件解析 | 用户闭环与隐私测试通过 |
| 4D | 架构、隐私、性能、降级专项审查 | 所有 P0 通过 |
| 4E | 评测、演示、灰度与回滚 | 真实指标与可复现演示完成 |

---

# Wave 4A：冻结协议与工具边界

## 5.1 SSE 基础信封

建议新增事件统一遵守：

```ts
interface AgentEventEnvelope<T> {
  protocol_version: "24.0";
  run_id: string;
  request_id: string;
  seq: number;
  type: string;
  data: T;
}
```

| 字段 | 约束 |
|---|---|
| `protocol_version` | 固定 `"24.0"` |
| `run_id` | 逻辑任务 ID，最长 64 个 ASCII 字符 |
| `request_id` | 每次 HTTP 请求独立 ID，最长 64 个 ASCII 字符 |
| `seq` | 当前请求内从 1 开始单调递增 |
| `type` | 注册事件名，最长 48 字符 |
| `data` | 经过对应 Schema 校验的对象 |

事件去重键：

```text
(request_id, seq)
```

逻辑任务关联键：

```text
run_id
```

必须先核对现有 SSE 的 framing。如果当前协议仅使用 `data:`，建议保持这一形式，通过信封中的 `type` 分派，避免无谓破坏已有流解析器。

以下示例统一按 `data:` 单行 JSON 加空行表示。

---

## 5.2 新增事件一：`agent_phase`

用途为展示可公开的执行进度。

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_001","seq":1,"type":"agent_phase","data":{"phase":"planning","state":"started","label":"正在分析学业目标"}}

```

`phase` 候选枚举：

```text
planning
retrieving
computing
reviewing
synthesizing
```

`state` 候选枚举：

```text
started
completed
skipped
failed
```

`label` 最长 80 字符，建议优先使用服务端受控模板。

禁止包含内部提示词、原始工具参数与模型隐式推理。

---

## 5.3 新增事件二：`clarification_required`

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_001","seq":2,"type":"clarification_required","data":{"clarification_id":"clr_001","continuation_id":"cnt_01JABC123456789","expires_at":"2027-01-01T10:15:00Z","round":1,"max_rounds":2,"questions":[{"field":"ranking_band","label":"你目前的专业排名大致在哪个区间？","kind":"single_choice","options":[{"value":"top_10","label":"前10%"},{"value":"top_20","label":"前10%至20%"},{"value":"other","label":"其他区间"},{"value":"unknown","label":"不确定"}],"allow_skip":true}]}}

```

约束：

- `clarification_id` 由运行时生成。
- `continuation_id` 由服务端生成，不能由模型指定。
- `expires_at` 使用 UTC 时间。
- `round` 仅允许 1 或 2。
- `questions` 允许 1～3 项。
- 每个 `field` 在同一轮内唯一。
- 选项必须来自业务词表。
- 续跑凭据不进入 URL、长期日志或公开 Artifact。

---

## 5.4 新增事件三：`clarification_resumed`

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":1,"type":"clarification_resumed","data":{"clarification_id":"clr_001","round":1,"accepted_fields":["ranking_band"],"skipped_fields":[]}}

```

事件仅确认字段已接受，不重复广播用户的具体答案。

---

## 5.5 新增事件四：`review_result`

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":2,"type":"review_result","data":{"status":"revised","checks":["evidence_consistency","eligibility_boundary"],"issue_count":1,"reason_code":"UNSUPPORTED_POLICY_CLAIM"}}

```

`status` 建议枚举：

```text
passed
revised
insufficient_evidence
skipped
unavailable
```

建议仅传递审查结果与检查类别。

不得传递完整 Critic 推理过程。

---

## 5.6 新增事件五：`degradation_notice`

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":3,"type":"degradation_notice","data":{"component":"critic","reason":"timeout","effect":"conditional_answer","retryable":false,"message":"自动复核暂未完成，以下结论仅供条件性参考。"}}

```

建议 `component` 使用受控枚举：

```text
model
critic
tool
backend
evidence
```

`message` 最长 160 字符。

禁止直接将异常堆栈或第三方错误响应发送给前端。

---

## 5.7 Artifact 事件

若原系统已经存在 Artifact 事件，应优先扩展原有结构，避免出现两套语义重叠的事件。

候选结构：

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":4,"type":"artifact_ready","data":{"artifact_id":"art_001","kind":"path_comparison","version":1,"title":"两条发展路径对比","status":"draft","payload":{"scenarios":[{"id":"a","label":"科研发展","weekly_hours":8},{"id":"b","label":"就业准备","weekly_hours":6}]},"requires_confirmation":true}}

```

必须冻结：

- `kind` 受控枚举；
- 每种 `kind` 都有独立 payload Schema；
- 单个 Artifact 建议不超过 32 KiB；
- 禁止任意脚本、HTML 和未校验 URL；
- `draft` 不触发真实业务写入；
- 保存动作具有显式用户确认。

---

## 5.8 终态事件

建议以一个统一终态事件表达传输结果。

### 中断等待

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_001","seq":3,"type":"done","data":{"status":"waiting_for_input","finish_reason":"clarification_required","degraded":false}}

```

### 正常完成

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":5,"type":"done","data":{"status":"completed","finish_reason":"stop","degraded":false}}

```

### 受控降级完成

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":5,"type":"done","data":{"status":"completed","finish_reason":"budget_exhausted","degraded":true}}

```

### 失败

```text
data: {"protocol_version":"24.0","run_id":"run_001","request_id":"req_002","seq":5,"type":"done","data":{"status":"failed","finish_reason":"provider_unavailable","degraded":true,"error_code":"MODEL_UNAVAILABLE"}}

```

必须保证：

1. 每条正常可写的流最多发送一次终态。
2. 终态之后不再发送内容。
3. `waiting_for_input` 前必须存在有效澄清事件。
4. 连接物理中断且没有终态时，前端自行标记 `interrupted`。
5. 用户取消不等于系统失败。
6. 已有终态定义如果不同，应在兼容层统一转换，避免重复发送。

---

# 六、两个新增工具的 JSON Schema 建议

## 6.1 工具一：`request_student_clarification`

建议此工具只描述缺失信息的语义。

实际问题文字、选项、续跑 ID、过期时间和问题轮次由运行时生成。

```json
{
  "type": "function",
  "function": {
    "name": "request_student_clarification",
    "description": "当缺失的信息会实质影响学业建议时，请求学生补充必要的结构化字段。禁止索取姓名、学号、身份证号、联系方式和文件原文。",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "reason_code": {
          "type": "string",
          "enum": [
            "missing_academic_context",
            "missing_goal",
            "missing_constraint",
            "ambiguous_preference",
            "missing_policy_scope"
          ]
        },
        "fields": {
          "type": "array",
          "minItems": 1,
          "maxItems": 3,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "enum": [
              "study_year",
              "major_category",
              "ranking_band",
              "gpa_band",
              "goal_type",
              "weekly_hours_band",
              "preferred_direction",
              "graduation_term"
            ]
          }
        }
      },
      "required": [
        "reason_code",
        "fields"
      ]
    }
  }
}
```

### 为什么不允许模型直接传递 `question` 和任意 `options`

模型可以生成：

> 为了更准确地获取成绩，请输入你的姓名、学号和教务系统密码。

即使 Prompt 中已经禁止，仍然不能把安全边界依赖于模型服从指令。

上述设计使模型只能选择经过批准的字段，业务层负责构造问题。

### 工具运行时额外校验

```text
字段合法 ≠ 当前允许询问
```

执行器必须继续判断：

- 是否已经回答；
- 是否已经跳过；
- 是否影响当前任务；
- 是否超过轮次预算；
- 当前能力是否支持安全续跑；
- 是否存在另一个未完成的澄清；
- 是否与同批其他工具调用存在中断冲突。

建议规定澄清工具为独占控制动作。如果同一批模型输出同时要求澄清和执行有副作用的动作，拒绝执行有副作用的动作，并进入受控澄清流程。

---

## 6.2 工具二：候选 `compare_academic_scenarios`

由于未读取蓝图，无法确认原定第二个工具的名称与职责。下面提供一个适合 SooPath Advisor 且能够形成明显比赛展示价值的替代候选。

如果原定第二个工具已有不同业务目标，应保留其原始语义，复用以下边界原则。

### 建议职责

在已经确认的学生信息基础上，对多个规划方案进行确定性约束比较，包括时间投入、目标冲突和必要条件。

```json
{
  "type": "function",
  "function": {
    "name": "compare_academic_scenarios",
    "description": "对已确认学业上下文中的多个发展方案进行受约束比较。只比较用户目标与可验证约束，不承诺录取、推免或就业结果。",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "horizon_weeks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 52
        },
        "scenarios": {
          "type": "array",
          "minItems": 2,
          "maxItems": 3,
          "items": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "scenario_id": {
                "type": "string",
                "enum": [
                  "a",
                  "b",
                  "c"
                ]
              },
              "goal": {
                "type": "string",
                "enum": [
                  "research",
                  "postgraduate_exam",
                  "recommendation",
                  "employment",
                  "overseas_study",
                  "academic_recovery"
                ]
              },
              "weekly_hours": {
                "type": "integer",
                "minimum": 1,
                "maximum": 60
              },
              "priority": {
                "type": "string",
                "enum": [
                  "low",
                  "medium",
                  "high"
                ]
              }
            },
            "required": [
              "scenario_id",
              "goal",
              "weekly_hours",
              "priority"
            ]
          }
        }
      },
      "required": [
        "horizon_weeks",
        "scenarios"
      ]
    }
  }
}
```

### 执行器必须补充的语义校验

- `scenario_id` 在数组内唯一。
- 时间预算来自用户确认的上下文。
- 不允许通过工具参数改写学生档案。
- 方案可行性必须由确定性约束判断。
- 缺少证据时返回 `unknown`。
- 禁止输出虚构的成功概率、录取概率或推免概率。
- 不允许直接保存方案。

推荐结果结构：

```json
{
  "status": "ok",
  "scenarios": [
    {
      "scenario_id": "a",
      "feasibility": "conditional",
      "known_constraints": [
        "weekly_time_limit"
      ],
      "missing_fields": [
        "ranking_band"
      ],
      "evidence_ids": []
    }
  ],
  "warnings": [
    "POLICY_ELIGIBILITY_UNVERIFIED"
  ]
}
```

如果现有 9 个工具已经覆盖该能力，则建议优先复用原有引擎与工具，避免为了凑齐 11 个工具而增加重复功能。

---

# 七、`AgentStreamRequest` 增量字段白名单

## 7.1 建议原则

保留现有已验证请求字段。增量字段通过明确版本和受控子对象加入。

建议新增字段如下。

| 字段 | 类型 | 上限 | 必需性 |
|---|---|---:|---|
| `protocol_version` | 固定字符串 | `"24.0"` | v24 请求必填 |
| `request_id` | ASCII 标识符 | 64 字符 | 必填 |
| `resume` | 对象 | 1 个 | 可选 |
| `resume.continuation_id` | 不透明字符串 | 128 字符 | 续跑必填 |
| `resume.clarification_id` | ASCII 标识符 | 64 字符 | 续跑必填 |
| `resume.answers` | 数组 | 3 项 | 续跑必填 |
| `answers[].field` | 受控枚举 | 48 字符 | 必填 |
| `answers[].value` | 枚举或受控值 | 200 字符 | 视答案类型 |
| `answers[].skipped` | 布尔值 | — | 可选 |
| `material_summary` | 结构化对象 | 16 KiB | 可选 |
| `material_summary.document_type` | 枚举 | 24 字符 | 材料请求必填 |
| `material_summary.confirmed` | 固定 `true` | — | 材料请求必填 |
| `material_summary.skills` | 枚举数组 | 30 项 | 可选 |
| `material_summary.course_summary` | 受控对象 | 1 个 | 可选 |
| `client_capabilities` | 受控字符串数组 | 8 项 | 可选 |

请求体建议设置 64 KiB 的初始总上限。实际数值需结合当前历史消息和上下文规模校准，避免无意破坏已有请求。

### 严禁客户端传入

```text
system_prompt
developer_prompt
raw_document
raw_transcript
resume_text
file_base64
tool_definitions
tool_allowlist_override
model_api_key
critic_prompt
skip_safety
max_iterations_override
internal_agent_state
trusted_evidence
student_identity_override
```

模型选择、执行预算、工具权限、风险等级和证据可信度由服务端控制。

---

## 7.2 候选 TypeScript 增量定义

```ts
type ClarificationField =
  | "study_year"
  | "major_category"
  | "ranking_band"
  | "gpa_band"
  | "goal_type"
  | "weekly_hours_band"
  | "preferred_direction"
  | "graduation_term";

type ClarificationAnswer =
  | {
      field: ClarificationField;
      value: string;
      skipped?: false;
    }
  | {
      field: ClarificationField;
      skipped: true;
      value?: never;
    };

interface AgentResumeRequest {
  continuation_id: string;
  clarification_id: string;
  answers: ClarificationAnswer[];
}

interface AgentStreamRequestV24Extension {
  protocol_version: "24.0";
  request_id: string;
  resume?: AgentResumeRequest;
  material_summary?: ConfirmedMaterialSummary;
  client_capabilities?: Array<
    | "clarification"
    | "artifact_preview"
    | "review_badge"
    | "degradation_notice"
  >;
}
```

实际合并时应使用区分初始请求与续跑请求的联合类型。

尤其需要阻止以下情况：

```json
{
  "resume": {
    "continuation_id": "cnt_001"
  },
  "message": "完全替换之前的任务",
  "material_summary": {
    "confirmed": true
  }
}
```

建议首版续跑仅接受当前问题答案和必要身份上下文字段。

用户希望改变目标或重新提交材料时，应启动新的逻辑任务，避免旧预算、旧证据和新任务混合。

### 长度口径

- 字符长度以 Unicode 码点计。
- 字节上限以 UTF-8 编码计。
- 标识符限制 ASCII。
- 数字禁止 `NaN` 和无穷值。
- 所有新增结构化对象默认拒绝额外字段。
- 先校验结构，再进行业务授权和语义校验。

---

# Wave 4B：执行器与双端行为冻结

## 8.1 `react_runtime.py`

建议新增或抽离以下职责，实际模块归属受架构脚本约束。

| 组件 | 责任 |
|---|---|
| ExecutionBudget | 统一截止时间、模型、工具和 Token 消耗 |
| ToolSelector | 按意图选择工具 |
| ClarificationController | 中断、续跑与防循环 |
| RiskPolicy | 确定性风险判断 |
| CriticGate | 条件式审查与熔断 |
| EventEmitter | 事件序号、Schema 和唯一终态 |

不要将这些能力全部直接堆入一个超长的 ReAct 主循环。

建议主循环保持以下抽象：

```python
while budget.can_continue():
    decision = await decide_next_step()

    if decision.requires_clarification:
        yield from interrupt_with_clarification()
        return

    if decision.has_tool_calls:
        await execute_validated_tools()
        continue

    answer = validate_candidate_answer()

    if should_run_critic(answer):
        answer = await review_once(answer)

    yield from finalize(answer)
    return
```

示意代码仅表达控制流。真实异步生成器实现需依照现有 Python 结构处理。

## 8.2 `agent_proxy_core.mjs`

Worker 至少必须与后端统一：

- 工具名称和参数枚举；
- 超限拒绝规则；
- SSE 事件和终态；
- 高风险结论处理；
- 重复澄清判断；
- 不支持能力时的错误代码；
- 预算耗尽后的行为；
- 文件和敏感信息禁止字段。

Worker 无法实现某项安全前提时，应关闭对应能力，并在能力协商中声明。

---

# Wave 4C：前端状态、文件解析与 Artifact

## 9.1 `useAgentSession.ts`

建议采用单一状态机或 reducer。

```ts
type AgentSessionStatus =
  | "idle"
  | "connecting"
  | "streaming"
  | "waiting_for_input"
  | "resuming"
  | "completed"
  | "interrupted"
  | "failed"
  | "cancelled";
```

建议维护：

```ts
interface AgentSessionRuntime {
  runId: string | null;
  requestId: string | null;
  status: AgentSessionStatus;
  lastSeq: number;
  pendingClarification: PendingClarification | null;
  degradationNotices: DegradationNotice[];
  reviewStatus: ReviewStatus | null;
}
```

关键约束：

1. 每次新请求创建独立 AbortController。
2. 只消费当前 `requestId` 的事件。
3. 重复或过期的 `seq` 不再次应用。
4. 新建会话清除旧的待澄清状态。
5. 取消后拒绝迟到事件。
6. `waiting_for_input` 可以提交答案，禁止继续显示无限加载。
7. 续跑时复用 `runId`，生成新的 `requestId`。
8. `done` 不应覆盖已经生成的 Artifact 或有效证据。
9. 物理断流不得自动标记为成功完成。

## 9.2 `AgentChatWorkbench.tsx`

建议新增三个清晰的交互元素。

### A. 澄清卡片

显示：

- 为什么需要这项信息；
- 受控选项；
- 暂不提供；
- 继续分析；
- 当前补充轮次。

### B. 复核状态

```text
已完成证据核验
已修正部分结论
证据不足
自动复核暂不可用
```

禁止在复核失败时显示绿色通过状态。

### C. 降级提示

将连接状态、数据来源和不可用能力直接展示给用户。

避免在多个 Toast、模态框和消息气泡中重复提示同一故障。

---

## 9.3 `ArtifactCanvasPanel.tsx`

建议 v24.0 首版重点支持三类 Artifact。

| 类型 | 价值 |
|---|---|
| `path_comparison` | 比较不同学业路径的投入、限制与风险 |
| `semester_plan` | 将学业建议转化为学期任务 |
| `evidence_summary` | 解释政策依据、适用范围和待确认事项 |

每个 Artifact 应明确区分：

```text
draft
confirmed
saved
save_failed
```

其中：

- `draft` 表示可预览的建议。
- `confirmed` 表示用户确认当前内容。
- `saved` 必须对应真实成功的存储结果。
- `save_failed` 保留草稿，提供显式重试。

禁止模型直接生成任意 React 组件、可执行 JavaScript 或不受约束的 HTML。

---

# Wave 4D：强制审查门禁

建议将 Wave 4D 定义为发布阻断阶段。

## 10.1 架构审查

- [ ] 现有架构检查脚本通过。
- [ ] 新增文件全部纳入扫描。
- [ ] 未新增宽泛架构豁免。
- [ ] 领域引擎没有反向依赖 LLM 运行时。
- [ ] 工具 Schema 不依赖 HTTP、数据库或模型客户端。
- [ ] API 层没有直接复制领域计算。
- [ ] Worker 与 Python 契约版本一致。
- [ ] 前端组件没有绕过会话层直接发起模型请求。
- [ ] 架构检查负例能够正确失败。

## 10.2 智能体运行时审查

- [ ] 11 个工具全部具备输入校验。
- [ ] 未注册工具无法执行。
- [ ] 工具结果存在大小限制。
- [ ] 全局预算覆盖所有内部角色。
- [ ] 工具并发具有上限。
- [ ] Critic 最多调用一次。
- [ ] Critic 超时不会阻断全部回答。
- [ ] 证据不足不会生成确定性资格结论。
- [ ] 澄清不能无限循环。
- [ ] 续跑不重置预算。
- [ ] 用户取消可向上游传播。
- [ ] 工具副作用与用户确认边界明确。

## 10.3 协议审查

- [ ] SSE 分包、换行、多字节字符解析正确。
- [ ] 每条正常结束的流只有一个终态。
- [ ] `waiting_for_input` 具有可恢复的上下文。
- [ ] 续跑凭据绑定正确会话和主体。
- [ ] 重复提交不会产生重复执行。
- [ ] 未知请求字段默认拒绝。
- [ ] 新旧协议兼容策略明确。
- [ ] 断流和正常结束能够区分。
- [ ] 双端共享合法与非法测试向量。
- [ ] 任何传输错误都不会泄漏服务端内部异常详情。

## 10.4 隐私审查

- [ ] 原始成绩单和简历不离开浏览器。
- [ ] 文件名、路径和元数据不进入模型。
- [ ] 用户确认前不发送结构化材料。
- [ ] 字段投影使用正向白名单。
- [ ] 服务端重复验证 DTO。
- [ ] 文档内容不能成为高权限模型指令。
- [ ] 浏览器日志与错误上报没有原始材料。
- [ ] localStorage / IndexedDB 没有默认留存原始文件。
- [ ] 材料解析依赖不偷偷调用外部识别服务。
- [ ] 超时、异常、取消后释放文件引用和解析任务。
- [ ] Artifact 导出仅包含预览中明确可见的内容。
- [ ] 服务端密钥没有进入前端构建产物。

## 10.5 降级与可靠性审查

- [ ] 后端完全停止时公共只读能力仍可使用。
- [ ] 所有写请求不会静默返回成功。
- [ ] 401、403、422 不触发错误的通用降级。
- [ ] 探测不会造成并发请求风暴。
- [ ] 半开状态仅有一次有效探测。
- [ ] 恢复联网不会自动提交未经确认的草稿。
- [ ] SSE 中断后不会混拼另一来源结果。
- [ ] 静态数据带有版本和新鲜度提示。
- [ ] 前端能够区分静态模拟与真实模型生成。

## 10.6 性能与成本审查

- [ ] 普通、复杂、高风险任务分别测量 P50、P95。
- [ ] 首个进度事件与首个有效内容分开统计。
- [ ] 模型调用次数有实际统计。
- [ ] 工具调用次数有实际统计。
- [ ] 输入输出 Token 分别记录。
- [ ] Critic 触发率、超时率、有效修正率可测量。
- [ ] 续跑任务按逻辑任务累计成本。
- [ ] 真实网络故障与上游慢响应经过模拟。
- [ ] 指标中没有学生原始文本和标识信息。

### Wave 4D 阻断规则

| 缺陷 | 发布结论 |
|---|---|
| 原始学生材料外发 | 立即阻断 |
| 写请求伪成功 | 立即阻断 |
| 续跑跨用户或重复消费 | 立即阻断 |
| 存在无界模型循环 | 立即阻断 |
| 资格判断缺少证据仍给出确定性结论 | 立即阻断 |
| 架构反向依赖 | 阻断 |
| 双端核心行为不一致 | 阻断 |
| 关键流程 P95 超预算 | 优先关闭可选阶段，重新验收 |
| 非关键动画或样式细节 | 可以进入后续修复 |

---

# Wave 4E：评测、比赛展示与回滚

## 11.1 功能开关建议

```json
{
  "agent_v24_enabled": true,
  "dynamic_tool_selection": true,
  "clarification_enabled": true,
  "critic_enabled": false,
  "browser_document_import": true,
  "scenario_comparison": false,
  "static_read_fallback": true
}
```

建议采用独立开关控制可选能力。

必须始终有效的边界不应被普通功能开关关闭，例如：

- 隐私白名单；
- 输入校验；
- 执行预算；
- 写入真实性；
- 续跑身份校验。

## 11.2 回滚顺序

```text
第一步：关闭 Critic
第二步：关闭复杂场景比较
第三步：关闭文档导入
第四步：关闭澄清续跑
第五步：回退至已验证的原有智能体入口
```

回滚后仍需要保证：

- 已开始的会话具有明确终态；
- 不兼容的续跑请求得到明确错误；
- 历史 Artifact 可安全展示；
- 已保存业务数据不会被覆盖；
- 用户不会误以为待保存草稿已经成功同步。

---

# 八、苏大 AI 大赛五维评分优化

由于尚未取得官方五维评分原文，以下采用候选映射，以每项 20% 组织验收证据，不冒充官方评分名称。

| 候选评分维度 | 权重 | v24.0 应重点展示 | 可验证证据 |
|---|---:|---|---|
| 创新性 | 20% | 主动澄清、条件式审查、结构化学业决策 | 同一问题补充信息前后的决策变化 |
| 技术实现 | 20% | ReAct 有界执行、工具调用、双端契约 | 执行轨迹、自动化测试、性能统计 |
| 实用价值 | 20% | 苏大学生真实选课、推免、考研、就业规划 | 真实业务任务闭环和可执行方案 |
| 产品体验 | 20% | 流式反馈、澄清卡片、交互式 Artifact | 用户操作完成率与演示过程 |
| 可靠性与可推广性 | 20% | 本地解析、隐私边界、降级、架构治理 | 故障演示、隐私测试与回滚能力 |

## 12.1 最值得投入的比赛演示场景

### 场景 A：从成绩单到发展路径比较

1. 学生导入一份虚构成绩单。
2. 浏览器本地提取课程和学分。
3. 展示待发送的结构化摘要。
4. 学生确认。
5. 智能体发现缺少专业排名。
6. 通过澄清卡片询问。
7. 学生选择排名区间。
8. 智能体比较科研、推免与考研准备方向。
9. Artifact 展示时间投入、风险、依据和阶段任务。
10. 用户确认后保存规划。

此场景可以同时覆盖学业垂直价值、智能体决策、隐私保护和产品交互。

### 场景 B：智能体发现并修正不可靠结论

准备存在适用年级差异的政策测试案例。

系统发现：

- 证据针对不同年级；
- 现有数据无法确认资格；
- 某项结论需要调整。

前端展示：

> 当前找到的政策适用范围与您的入学年级不一致，因此暂时无法确认资格。以下为可以先行准备的事项。

这是体现严谨性和可信度的重要演示。

### 场景 C：真实故障下的服务连续性

演示过程中模拟后端失联。

- 公共课程信息仍可读取。
- 本地计算功能仍可使用。
- 页面显示静态快照日期。
- 个人信息写入明确失败。
- 网络恢复后重新获取在线能力。

建议现场只使用虚构学生材料和受控故障环境。

---

## 12.2 推荐比赛量化指标

以下是建议目标值，需要经过实测后才能用于正式答辩。

| 指标 | 建议目标 |
|---|---:|
| 标准任务完成率 | ≥90% |
| 必要工具选择正确率 | ≥95% |
| 无必要澄清比例 | ≤10% |
| 相同字段重复追问率 | 0% |
| 确定性计算结果一致率 | 100% |
| 高风险无依据确定性断言 | 0 次 |
| 结构化材料身份标识外发 | 0 次 |
| 降级写请求伪成功 | 0 次 |
| SSE 正常流终态完整率 | 100% |
| 双端核心契约测试通过率 | 100% |
| 普通任务完整响应 P95 | ≤8s |
| 复杂任务完整响应 P95 | ≤15s |

建议建立至少 60 个分层测试案例：

| 类别 | 数量 |
|---|---:|
| 普通学业咨询 | 10 |
| 成绩与学分计算 | 10 |
| 推免、毕业、政策适用性 | 10 |
| 主动澄清与续跑 | 10 |
| 文件导入与隐私 | 8 |
| 网络故障与服务降级 | 6 |
| 异常输入与冲突证据 | 6 |

延迟和成本指标需要针对固定样本多次重复测量，不能仅依赖单次演示。

---

# 九、建议直接写入蓝图的架构决策记录

以下文字可以作为 v24.0 蓝图的候选修订条款。

## ADR-01：有界智能体执行

> 所有智能体阶段共享单一执行预算。模型调用、工具调用、审查、重试和续跑均纳入累计消耗。普通任务默认使用单主智能体，额外智能体能力按风险和剩余预算激活。

## ADR-02：条件式 Critic

> Critic 仅在高风险且证据充分的场景触发，每个逻辑任务最多调用一次。审查失败或超时时，系统保留已验证事实并明确降低结论确定程度。Critic 不拥有递归调度和业务写入权限。

## ADR-03：显式澄清中断

> 澄清通过结构化工具调用触发。运行时生成受控问题和续跑凭据，当前 SSE 流以等待输入状态结束。学生提交答案后通过独立请求恢复执行。每次逻辑任务最多中断两次，已经回答或跳过的字段不得重复强制询问。

## ADR-04：受控离线降级

> 自动静态降级仅适用于明确授权的公共只读接口和本地确定性计算。用户档案、任务状态及其他写入操作不得通过静态响应模拟成功。所有降级结果必须声明来源、数据版本和能力限制。

## ADR-05：材料最小化处理

> 成绩单与简历默认在浏览器本地解析。原始文件、身份标识和未确认的提取内容不得发送至后端、模型、日志或遥测服务。用户确认后仅允许符合结构化白名单的最小必要摘要进入在线推理。

## ADR-06：跨运行时契约一致性

> Python 后端与 Worker 以版本化 Schema 和共享测试向量作为行为一致性依据。不同运行环境允许具备不同能力，但必须通过明确的能力声明和统一错误语义向前端公开，禁止静默模拟未实现能力。

## ADR-07：高风险结论发布控制

> 毕业、推免、资格认定等高风险结论必须具备适用证据或确定性计算依据。证据不足时仅输出条件性分析和下一步核实建议。未经必要验证的高风险候选结论不得提前流式发布。

## ADR-08：Artifact 草稿与写入分离

> 智能体生成的规划和行动清单默认作为草稿展示。持久化必须由用户显式确认，并以真实业务接口返回结果判断成功与失败。

---

# 十、最终架构裁决

## 建议通过的方向

- 有界 ReAct 与动态工具选择；
- 主动澄清与安全续跑；
- 条件式 Critic；
- 浏览器本地材料解析；
- 结构化、可交互的学业 Artifact；
- 受控公共数据降级；
- Python 与 Worker 的共享契约治理。

## 建议暂缓的方向

- 默认多智能体串行辩论；
- 无条件二次模型审查；
- 完整离线智能体复制；
- 任意文件格式与复杂 OCR；
- 自由文本材料整体上传；
- 自动写入用户档案；
- 为展示工具数量而新增重复能力。

## 建议实施顺序

```text
P0  确认现有六层依赖矩阵与协议兼容边界
 ↓
P0  冻结 AgentStreamRequest、SSE 与工具 Schema
 ↓
P0  落实全局预算、澄清状态机与幂等恢复
 ↓
P0  完成降级读写隔离和材料隐私边界
 ↓
P1  加入条件式 Critic 与工具动态选择
 ↓
P1  完成交互式 Artifact 和端到端用户闭环
 ↓
P0  执行 Wave 4D 发布门禁
 ↓
P1  使用实测指标完成比赛演示与灰度发布
```

**最终建议：v24.0 应将“可信学业决策闭环”作为第一优先级。**

项目最有竞争力的展示方式，是让评委亲眼看到系统如何发现缺失信息、拒绝不可靠结论、保护学生隐私、生成可执行计划，并在出现故障时保持诚实、稳定的行为。

当前报告可以作为架构设计评审稿和候选验收基线。由于实际源码与蓝图尚未读取，**暂不能签署源码级架构合规结论，也不能认定上述候选接口与现有实现完全兼容**。尤其需要原文确认第二个新增工具、六层依赖矩阵、现有 SSE 协议及大赛官方五维名称。