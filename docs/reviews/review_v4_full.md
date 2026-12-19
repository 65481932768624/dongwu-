## 总体结论

**`BLOCKED`。** v4.0 存在三项发布阻塞：学生隐私与薪资内容可穿过护栏，静态纠错会原样保存可识别信息，前端会隐藏两项苏大奖学金的分档金额。

## P0（阻塞，必须修复）

1. **访谈、自由聊天、纠错和岗位数据未共用可靠的隐私边界。** 合成姓名以无称谓的自我介绍出现时，连同 8 位带标签学号和带“约”的薪资表述，均通过了前后端护栏。实测在线 API 和静态访谈回包原样保留这些内容，`guardrail_passed` 仍为 `true`；后端纠错也将其交给持久化层。岗位导入使用 `free_text=False` 跳过姓名、学号和邮箱识别，合成 JD 经热更新后可从 `/outlets` 直接读出。自由聊天沿用同一套漏判规则，在线模式的资料选择请求也依赖这套规则。修复应覆盖发送、落盘、模型调用、目录导入和响应输出；对高风险自由文本采用拒绝或确认后提交，公开导师办公邮箱通过专用字段保留。 [guardrail.py:65](E:/dongwu_xuetu/backend/app/llm/guardrail.py:65) · [guardrail.py:121](E:/dongwu_xuetu/backend/app/llm/guardrail.py:121) · [advisor.py:464](E:/dongwu_xuetu/backend/app/engines/advisor.py:464) · [provider.py:177](E:/dongwu_xuetu/backend/app/llm/provider.py:177) · [api.py:182](E:/dongwu_xuetu/backend/app/routers/api.py:182) · [privacy.ts:34](E:/dongwu_xuetu/frontend/src/lib/privacy.ts:34)

2. **纠错表单发送原始字段，静态版还会绕过部分字段的脱敏直接落盘。** 表单将条目名称、描述和来源 URL 原样交给 API。静态实现只处理描述，再展开原始对象写入 `localStorage`。用合成姓名填条目名称、合成个人邮箱填来源 URL 查询参数，两个字段均被原样保存，返回仍为 `guardrail_passed: true`。修复应在发送或存储前逐字段校验与脱敏，按 URL 结构处理来源地址，并迁移或清理旧静态记录。 [WorkspaceShell.tsx:207](E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:207) · [staticDemo.ts:523](E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:523)

3. **两项苏大奖学金的分档金额在页面被误判为薪资。** 学习优秀奖学金和创新创业奖学金的 `amount_reference` 均包含 1500／1000／750 元每年的参考档位。API 和快照保留了原文，但两种运行模式共用的 `PolicyValue` 将金额字符串交给通用 `safeText`，实测两项的分档金额均被隐藏。修复应让经过校验的官方奖学金金额走专用渲染路径，保留档位和原有的时效说明，并对七项奖学金做渲染断言。 [PoliciesHubView.tsx:159](E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:159) · [PoliciesHubView.tsx:244](E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:244) · [privacy.ts:3](E:/dongwu_xuetu/frontend/src/lib/privacy.ts:3) · [test_v4_full_platform.py:94](E:/dongwu_xuetu/tests/test_v4_full_platform.py:94)

## P1（重要，建议修复）

1. **静态版和后端给出不同的转专业置换结果。** 实测人工智能转计算机科学与技术，第一学期、未勾选已修课程时，后端给出 **23 门、85 学分**，静态版给出 **8 门、29.5 学分**。静态版还会去掉括号中的课程分段信息、按目标课全额认定，并允许同一门已修课匹配多个目标。后端采用单门学分上限和一对一匹配。应统一匹配、补修范围和舍入口径，再用同一批样例对照两端输出。 [academic_graph.py:91](E:/dongwu_xuetu/backend/app/engines/academic_graph.py:91) · [staticDemo.ts:184](E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:184)

2. **热更新能发布缩水数据或使报告生成失败。** 内存中将一个岗位分片替换为结构合法但条目无效的列表后，岗位目录从 120 条降为 55 条，新快照覆盖了旧快照。将通识选修的必修类别列表设为空值时，外层校验也放行，随后报告生成读取该字段发生异常。静态加载只检查三个顶层入口，导出脚本也没有发布前完整性门槛。应在替换快照或导出前校验关键嵌套结构、必需分片及资源引用，失败时保留上一份有效快照。 [data_loader.py:334](E:/dongwu_xuetu/backend/app/data_loader.py:334) · [data_loader.py:349](E:/dongwu_xuetu/backend/app/data_loader.py:349) · [advisor.py:415](E:/dongwu_xuetu/backend/app/engines/advisor.py:415) · [staticDemo.ts:31](E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:31) · [sync_static_data.py:103](E:/dongwu_xuetu/scripts/sync_static_data.py:103)

3. **访谈存在输入丢失、错误识别和旧请求覆盖。** “我是新闻学，大二”中的专业被当成姓名遮盖，实测停在第 1 步；同一步未推进时，界面也会清空补充框。第 3 步已选基础水平时，未匹配目录的自由兴趣只进入备注，画像兴趣仍为空。脱敏占位符还可能使合法长度的输入超过提交上限，后端重新校验脱敏后的 `intake` 时实测可返回 500。报告追问期间点击“重新开始访谈”，旧请求返回后仍会用旧会话覆盖已清空的聊天记录。应保留未提交成功的草稿，区分专业识别与姓名识别，统一脱敏后的长度校验，并在重开时作废旧请求。 [ConversationalHubView.tsx:59](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:59) · [ConversationalHubView.tsx:113](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:113) · [ConversationalHubView.tsx:158](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:158) · [advisor.py:464](E:/dongwu_xuetu/backend/app/engines/advisor.py:464) · [advisor.py:486](E:/dongwu_xuetu/backend/app/engines/advisor.py:486) · [staticAdvisor.ts:354](E:/dongwu_xuetu/frontend/src/lib/staticAdvisor.ts:354)

4. **“迷茫”、留学和跳过访谈后的上下文没有闭环。** 先选迷茫、随后明确“我决定直接找工作”，报告仍保留 `undecided` 并显示全景选盘，因为目标和旧备注只累加。留学目标会被工作台画像过滤掉；报告追问仅注入首个推荐方向，切到自由聊天后连这条上下文也不再附带。应支持用户明确修订意向，将当前意向与历史备注分开，并按用户选择传递完整的脱敏画像摘要。 [advisor.py:483](E:/dongwu_xuetu/backend/app/engines/advisor.py:483) · [advisor.py:564](E:/dongwu_xuetu/backend/app/engines/advisor.py:564) · [staticAdvisor.ts:423](E:/dongwu_xuetu/frontend/src/lib/staticAdvisor.ts:423) · [ConversationalHubView.tsx:76](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:76) · [ConversationalHubView.tsx:101](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:101)

5. **部分留学政策卡跳到奖学金专屏。** 在线和静态聊天查询“中外合作办学与联合培养硕士通道”均返回 `all_advancement`，前端将它路由到「奖学金·双创·书院选拔」，实际内容位于「考研·保研·海外留学」。港澳台读研条目也受同一映射影响。应在构建索引时按政策来源生成明确的目标专屏、专题及条目 ID，前端直接使用这些字段。 [advisor.py:161](E:/dongwu_xuetu/backend/app/engines/advisor.py:161) · [ConversationalHubView.tsx:337](E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:337) · [PoliciesHubView.tsx:206](E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:206)

6. **学分规则 API 有数据，培养方案页只展示其中一部分。** 页面能显示通识选修 10 学分、美育至少 2 学分和部分新生研讨课条款，但未消费 `graduation_and_credit_system`，遗漏学期修读量、补重修和转专业认定等规则，也未完整展示双创与集中实践。劳育和新生研讨课的部分摘要写死，热更新后可能与细则不一致。应按规则对象渲染各节，摘要从同一字段计算，并用实际快照核对页面内容。 [CourseDagView.tsx:316](E:/dongwu_xuetu/frontend/src/components/CourseDagView.tsx:316) · [CourseDagView.tsx:336](E:/dongwu_xuetu/frontend/src/components/CourseDagView.tsx:336) · [data_loader.py:444](E:/dongwu_xuetu/backend/app/data_loader.py:444)

7. **全校目录纳入了五年制专业，访谈和画像仍只支持大一到大四。** 快照内有 13 个 `duration_years > 4` 的条目，包括建筑学和临床医学。第五年本科生无法选择真实年级，课程屏也无法切换到第 9、10 学期。应按所选专业的本科培养阶段提供年级和学期，明确处理 `5+3` 项目的本科阶段，并同步更新两端的建议模板。 [schemas.py:514](E:/dongwu_xuetu/backend/app/schemas.py:514) · [advisor.py:470](E:/dongwu_xuetu/backend/app/engines/advisor.py:470) · [workspace.ts:16](E:/dongwu_xuetu/frontend/src/lib/workspace.ts:16) · [CourseDagView.tsx:109](E:/dongwu_xuetu/frontend/src/components/CourseDagView.tsx:109)

## P2（可选优化）

- 岗位、方向和课题组详情在指定 ID 缺失时会自动展示首条。显示“原条目已下线或当前不可用”，可以避免用户把替代详情误当作报告推荐项。 [CareerRoadmapsView.tsx:42](E:/dongwu_xuetu/frontend/src/components/CareerRoadmapsView.tsx:42) · [DirectionsCatalogView.tsx:25](E:/dongwu_xuetu/frontend/src/components/DirectionsCatalogView.tsx:25) · [ResearchLabsView.tsx:33](E:/dongwu_xuetu/frontend/src/components/ResearchLabsView.tsx:33)
- 岗位库在无筛选条件时会发出两次相同请求，细分行业下拉也会在目录请求失败后静默变空。可复用无筛选的岗位列表，并让筛选器显示加载失败状态。 [CareerRoadmapsView.tsx:34](E:/dongwu_xuetu/frontend/src/components/CareerRoadmapsView.tsx:34)
- 静态纠错在浏览器存储失败后仍返回 `recorded`，界面会显示“已记录”。应将存储结果返回给表单，以便用户保留输入并重试。 [staticDemo.ts:531](E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:531) · [WorkspaceShell.tsx:217](E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:217)

**验证范围**　审查以当前工作树为准，包含尚未跟踪的 v4 文件。未修改代码或生成构建产物。TypeScript 无写入类型检查通过，11 项可直接只读运行的现有 API 测试通过。另用内存探针核对了 143 个静态培养方案、16 个详细 DAG、120 个岗位、30 个方向、156 个课题组、65 项竞赛及八项侧栏入口。当前岗位快照的四类能力字段均有内容，现有薪资规则对其文本未命中；这与热更新可引入违规内容的复现结果相符。样例中的通识 10 学分、美育 2 学分及“9月入学，12月入团”均保留。

源码中未发现可确认的 XSS、非法协议执行、硬编码有效密钥或服务端路径遍历。静态加载分别验证了 `/dongwu-/demo-snapshot.json` 和 `/demo-snapshot.json`，Vercel 实际环境变量、线上部署和浏览器交互未做端到端验证。涉及磁盘写入的测试未执行。