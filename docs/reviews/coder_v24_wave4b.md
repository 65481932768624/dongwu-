## Wave 4B 已完成

后端、云代理、前端引擎及自动化测试均已落地，保留 Wave 4A 已有改动，两个受保护基线文件未修改。

### 一、改动清单

| 模块 | 完成内容 |
|---|---|
| 三端工具契约 | 11 个原生工具同步，Worker 与两份云函数包已重建 |
| 主动澄清 | 敏感信息拦截、字段去重、两轮上限、可跳过及 SSE 显式中断 |
| 决策矩阵 | 百分制加权计算、排序、证据过滤、多版本演化 |
| 三角色协同 | Scout → Strategist → Critic，默认极速模式，语义复核最多一次、6 秒超时、零重试 |
| 安全护栏 | L1/L2/L3 分级、危机优先熔断、七个官方座机保护 |
| 学业引擎 | GPA 新规、8 项学业技能、动态追问 |
| 前端纯函数 | 本地附件脱敏解析、五类画布 Diff、Markdown 与打印报告 |
| 断连降级 | 19 个只读接口白名单、20 秒熔断、状态订阅及手动重连 |

L5 仅对 `ArtifactCanvasPanel.tsx` 补充了决策矩阵的最小兼容分支。

### 二、验证结果

| 门禁 | 结果 |
|---|---|
| `scripts/check_architecture.py` | ✅ 0 circular dependencies，0 layer boundary violations |
| 指定 v22 / v23 / v24 四文件联合测试 | ✅ 46/46 |
| 全量分文件回归 | ✅ 319/319，含历史 306 项及新增 13 项 |
| `npm --prefix frontend run typecheck` | ✅ 0 错误 |
| `scripts/validate_data.py` | ✅ 61 个 JSON，0 错误 |
| `scripts/security_scan.py` | ✅ 0 密钥泄漏、0 数据个人手机号 |
| `node deploy/llm-proxy/build.mjs` | ✅ 构建成功，产物哈希一致 |
| 受保护文件 `git diff --stat` | ✅ 空输出 |

**兼容性说明**：历史测试中固定为 9 个工具、258 条政策和 2615 篇索引文档的数量断言，已分别同步至 11、338、2695，保留原有行为及容量检查。传统政策接口保留原有 12 个 `metadata` 键，新增来源通过 `extended_metadata` 返回。

### 三、Wave 4C 接口对接

| UI 功能 | 对接入口 |
|---|---|
| 澄清选择卡 | `clarification_request`、`done.waiting_for_input` |
| 技能与实体引用 | `ACADEMIC_SKILLS`、`active_skill_id`、`pinned_entities` |
| 深度协同时间线 | `collaboration_mode`、`agent_handoff`、`critic_review` |
| 附件预览 | `parseLocalAttachment`、`parseLocalAttachmentFile`，确认后提交摘要 |
| 决策矩阵滑块 | `rankDecisionOptions` |
| 画布版本对比 | `diffArtifacts`、`diffArtifactVersions` |
| 学业报告 | `buildFullAcademicReportMarkdown`、`buildFullAcademicReportPrintHtml` |
| 断连状态条 | `subscribeBackendFallback`、`retryBackendConnection` |

认证和纠错提交始终要求真实在线服务，未配置后端时明确报错。

**当前交付边界**：模型交互已通过模拟流、真实校本数据分片及代理契约测试验证。尚未进行真实付费模型联调、云端发布及 Wave 4C 完整 UI 验收。

可以进入 **Wave 4C**。