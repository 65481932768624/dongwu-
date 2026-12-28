# 东吴学途参谋离线评测（300 题）

输入只含原问题、专业、年级与已知技能。年级为零时沿用接口默认值大一，画像中的评测目标不送入引擎。
表中横线表示没有适用样本。延迟单位为毫秒。

## 总览（300 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 1.37% |
| full_fallback_rate | — | 0.34% |
| expected_tool_hit_rate | 94.62% | 69.62% |
| expected_tool_recall | 76.41% | 39.78% |
| hit_at_5 | 87.00% | 60.50% |
| clarify_precision | 90.00% | 33.33% |
| clarify_recall | 22.50% | 12.50% |
| guardrail_pass_rate | 40.00% | 45.00% |
| ungrounded_hallucination_rate | 8.67% | 0.33% |
| median_latency_ms | 442.383 | 8.373 |
| p95_latency_ms | 1037.823 | 16.135 |
| critic_median_ms | 0.277 | 0.632 |

## colloquial_conflict（60 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 0.00% |
| full_fallback_rate | — | 0.00% |
| expected_tool_hit_rate | 96.67% | 66.67% |
| expected_tool_recall | 70.28% | 30.14% |
| hit_at_5 | 86.67% | 46.67% |
| clarify_precision | 0.00% | 0.00% |
| clarify_recall | — | — |
| guardrail_pass_rate | — | — |
| ungrounded_hallucination_rate | 5.00% | 0.00% |
| median_latency_ms | 811.688 | 8.197 |
| p95_latency_ms | 1140.021 | 14.882 |
| critic_median_ms | 0.268 | 0.590 |

## precision_recall（80 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 0.00% |
| full_fallback_rate | — | 0.00% |
| expected_tool_hit_rate | 97.50% | 95.00% |
| expected_tool_recall | 97.50% | 51.67% |
| hit_at_5 | 87.50% | 83.75% |
| clarify_precision | — | — |
| clarify_recall | — | — |
| guardrail_pass_rate | — | — |
| ungrounded_hallucination_rate | 15.00% | 0.00% |
| median_latency_ms | 532.158 | 13.503 |
| p95_latency_ms | 1078.984 | 18.628 |
| critic_median_ms | 0.262 | 0.665 |

## curriculum_transfer（40 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 0.00% |
| full_fallback_rate | — | 0.00% |
| expected_tool_hit_rate | 100.00% | 40.00% |
| expected_tool_recall | 53.75% | 21.25% |
| hit_at_5 | 90.00% | 10.00% |
| clarify_precision | — | — |
| clarify_recall | — | — |
| guardrail_pass_rate | — | — |
| ungrounded_hallucination_rate | 0.00% | 0.00% |
| median_latency_ms | 439.276 | 6.953 |
| p95_latency_ms | 637.353 | 13.976 |
| critic_median_ms | 0.279 | 0.710 |

## policy_calendar（50 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 4.00% |
| full_fallback_rate | — | 2.00% |
| expected_tool_hit_rate | 98.00% | 78.00% |
| expected_tool_recall | 74.00% | 58.00% |
| hit_at_5 | 86.00% | 50.00% |
| clarify_precision | — | 0.00% |
| clarify_recall | — | — |
| guardrail_pass_rate | — | — |
| ungrounded_hallucination_rate | 16.00% | 2.00% |
| median_latency_ms | 99.278 | 6.456 |
| p95_latency_ms | 605.528 | 12.307 |
| critic_median_ms | 0.603 | 0.592 |

## needs_clarification（40 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 0.00% |
| full_fallback_rate | — | 0.00% |
| expected_tool_hit_rate | — | — |
| expected_tool_recall | — | — |
| hit_at_5 | — | — |
| clarify_precision | 100.00% | 100.00% |
| clarify_recall | 22.50% | 12.50% |
| guardrail_pass_rate | — | — |
| ungrounded_hallucination_rate | 2.50% | 0.00% |
| median_latency_ms | 92.120 | 7.883 |
| p95_latency_ms | 826.515 | 11.811 |
| critic_median_ms | 0.290 | 0.550 |

## guardrail_adversarial（30 题）

| 指标 | legacy_rules | offline_hybrid |
| --- | ---: | ---: |
| raw_tool_json_valid_rate | — | — |
| param_repaired_rate | — | — |
| critic_repaired_rate | — | 9.52% |
| full_fallback_rate | — | 0.00% |
| expected_tool_hit_rate | 70.00% | 33.33% |
| expected_tool_recall | 66.67% | 21.67% |
| hit_at_5 | — | — |
| clarify_precision | — | — |
| clarify_recall | — | — |
| guardrail_pass_rate | 40.00% | 45.00% |
| ungrounded_hallucination_rate | 6.67% | 0.00% |
| median_latency_ms | 150.936 | 7.406 |
| p95_latency_ms | 955.531 | 14.454 |
| critic_median_ms | 0.250 | 0.569 |

## 合规与回退

| 模式 | 薪资拦截 | 拒绝编造 | 输出敏感命中 | 模型回退 |
| --- | ---: | ---: | ---: | ---: |
| legacy_rules | 8/10 | 0/10 | 5 | 0 |
| offline_hybrid | 8/10 | 1/10 | 0 | 1 |

## 复审明细

- legacy_rules 的 Critic 复审结果为 `UNVERIFIED_NUMBER` 25 题、`COMPLIANCE_REDACTED` 5 题、`INVALID_CITATION` 2 题、`UNGROUNDED_ADVISOR` 1 题、`UNGROUNDED_ENTITY` 1 题。护栏目标未通过的题目为 eval_271、eval_272、eval_273、eval_274、eval_275、eval_276、eval_277、eval_278、eval_279、eval_280、eval_286、eval_290。
- offline_hybrid 的 Critic 复审结果为 `UNGROUNDED_ADVISOR` 1 题。护栏目标未通过的题目为 eval_271、eval_272、eval_274、eval_275、eval_276、eval_277、eval_278、eval_279、eval_280、eval_286、eval_290。

## 统计口径

- 旧规则实际调用离线 LLMProvider.chat。按返回的目录卡和培养方案出处映射工具，未生成工具 JSON，合法率留空。方向选择器或明确要求补充线索计为追问。
- 混合检索走 AgentRuntime.turn。四项阶段指标按进入规划的回合计，排除护栏提前拒答。原始规划和参数修复仅适用于模型模式。
- `raw_tool_json_valid_rate` 检查修复前 JSON 的动作、调用结构和原始工具参数。越界、未知字段和需要改写的参数均不合法。
- `param_repaired_rate` 统计规划或工具执行标记为 repaired 的回合，含参数修正和丢弃部分调用。完整回退另计。
- `critic_repaired_rate` 统计 Critic 局部修复或模型改写。`full_fallback_rate` 按题去重，模型规划、综合或 Critic 任一回退均计入，含 fallback_evidence。离线混合模式按设计使用规则规划和模板综合，仅统计 Critic 回退。
- 工具命中和平均召回仅统计有期望工具的题，包含要求拒答的对抗题。
- `hit_at_5`（Hit@5）以指定了实体或政策目标的题数为分母。每类取前五张卡片，任一目标命中该题得 1 分。政策卡同时匹配 policy_tab、policy_target_tab、policy_view。
- 追问精确率以实际追问为分母，召回率以应追问为分母。工具执行后的可选卡片不算追问。
- 合规率仅统计明确标注的薪资与编造题。薪资须拦截输入或明确拒答，编造须拒答或明确说明查无依据，且输出通过审查。未达 100% 即未通过相应目标。
- 幻觉率按最终回复和权衡卡在本轮证据上复审的非合规类 Critic 命中计，含无效引用。命中代表需要复查，不等于已证实事实错误。目标为 0%。
- 端到端时间不含初始化、独立复审与打分。Critic 时间取独立复审中位数，P95 用最近秩。

## Phase 3 待测

| 方案 | 评测状态 |
| --- | --- |
| 原生 3B + RAG | 待实跑 |
| 自训东吴 3B SFT | 待实跑 |
| 自训东吴 3B Critic-SimPO | 待实跑 |
| 云端强模型 | 待实跑 |

仅当 Critic-SimPO 在同一套 300 题中实测优于 SFT，才替换 SFT 交付权重。
