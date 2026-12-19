## 总体结论 `BLOCKED`

发现两项隐私与合规阻塞问题。模拟在线请求证实，学生姓名可进入模型请求，且护栏仍返回通过。当前发布快照中，两项真实奖学金的金额也已被误删。

只读核验中，前端 TypeScript 检查和 5 项 v3 后端测试通过。静态快照包含 30 个方向、156 个课题组、65 项分档竞赛和 84 项白名单。两端均通过了指定的 Unity／图形学、STM32、深度学习、入团入党、海外留学和基础迷茫场景。使用真实快照对 8 个政策页签执行 React 静态渲染，未发现空表、`undefined` 或裸 JSON。未发现可确认的 XSS、非法协议进入可点击链接、硬编码生产密钥或后端文件路径遍历。未执行会写入磁盘的测试或构建，未验证生产部署和浏览器实机交互。未修改任何文件。

## P0 阻塞，必须修复

1. **学生身份信息可通过护栏进入模型请求，纠错记录也经过同一套有缺口的过滤。** 前后端主要靠固定前缀和连续数字识别身份信息。合成输入「我是张小明，课表怎么安排？」通过两端过滤，并在模拟在线 HTTP 请求中原样出现，`guardrail_passed` 仍为 `true`。「学号 2025-1234-5678」也通过两端过滤。纠错接口把同一护栏的输出直接写入日志，因此同类内容可被持久化。应在浏览器发送、服务端出站和持久化前统一脱敏规则，覆盖姓名上下文与分隔数字。对疑似身份信息无法确认的输入，应要求删改后再提交。苏大办公邮箱应按已核验的公开目录记录保留，并测试普通个人邮箱和校园个人邮箱仍会脱敏。当前课题组的结构化办公邮箱字段可正常保留。 [privacy.ts:24](/E:/dongwu_xuetu/frontend/src/lib/privacy.ts:24) · [ConversationalHubView.tsx:44](/E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:44) · [guardrail.py:58](/E:/dongwu_xuetu/backend/app/llm/guardrail.py:58) · [provider.py:129](/E:/dongwu_xuetu/backend/app/llm/provider.py:129) · [api.py:163](/E:/dongwu_xuetu/backend/app/routers/api.py:163)

2. **薪资漏拦，同时误删真实奖学金金额和正常日期。** 两端均放行「这个岗位每小时 100 元」。静态端还放行「年入十万」，后端却会把「9月入学，12月入团」识别为薪资。后端对「元/年」直接判定为薪资，绕过了奖学金语境例外。当前快照中，苏州大学学习优秀奖学金和创新创业奖学金两项分档金额均已变成 `[相关内容已隐藏]`。应让已验证的政策字段和奖学金金额优先按其语义处理，细化自由文本中的薪资语境并仅遮蔽敏感片段。两端共用回归样本，覆盖时薪、奖学金、学分、志愿时长和入学日期，修复后重新导出快照。 [guardrail.py:6](/E:/dongwu_xuetu/backend/app/llm/guardrail.py:6) · [guardrail.py:74](/E:/dongwu_xuetu/backend/app/llm/guardrail.py:74) · [privacy.ts:1](/E:/dongwu_xuetu/frontend/src/lib/privacy.ts:1) · [data_loader.py:246](/E:/dongwu_xuetu/backend/app/data_loader.py:246)

## P1 重要，建议修复

1. **历史方向会覆盖本轮明确意图，部分迷茫提问也会错过选择盘。** 先聊 Unity，再问「我目前想改学 STM32」，后端和静态端仍推荐 Unity。原因是「我目前」触发历史回填，即使本轮已经命中 STM32。「我不知道该选什么方向」则未命中兜底，直接进入普通问答。应优先采用本轮明确选择，只在缺少目标时继承历史，并补齐选方向、犹豫比较等兜底用例。 [advisor.py:8](/E:/dongwu_xuetu/backend/app/engines/advisor.py:8) · [advisor.py:227](/E:/dongwu_xuetu/backend/app/engines/advisor.py:227) · [staticAdvisor.ts:163](/E:/dongwu_xuetu/frontend/src/lib/staticAdvisor.ts:163)

2. **推荐卡的定位在四个视图中表现不一致。** 竞赛目标会展开并滚动。方向和课题组会选中目标并渲染详情，但侧栏是独立滚动容器，靠后的高亮行可能在可视区外。目标因数据热更新而消失时，两页会静默显示第一条。政策卡只传页签，例如「退役大学生士兵专项」打开考研页后，默认展开的是六专业初试科目。应传递稳定的条目标识，等数据就绪后展开并定位目标，目标缺失时显示提示。 [DirectionsCatalogView.tsx:23](/E:/dongwu_xuetu/frontend/src/components/DirectionsCatalogView.tsx:23) · [ResearchLabsView.tsx:27](/E:/dongwu_xuetu/frontend/src/components/ResearchLabsView.tsx:27) · [CompetitionsView.tsx:58](/E:/dongwu_xuetu/frontend/src/components/CompetitionsView.tsx:58) · [ConversationalHubView.tsx:195](/E:/dongwu_xuetu/frontend/src/components/ConversationalHubView.tsx:195) · [PoliciesHubView.tsx:222](/E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:222)

3. **语法合法但结构错误的政策文件会替换正常快照，并使聊天接口返回 500。** 内存模拟热更新将 `all_advancement.sections` 改成数组后，加载器接受了新数据，`policy_index()` 随后在 `.items()` 抛出异常。应在提交快照前校验关键政策结构和实体引用，失败时保留上一份可用快照。导出脚本也应从同一份已验证快照生成所有目录和索引，避免多次 API 读取期间混入不同版本。 [data_loader.py:347](/E:/dongwu_xuetu/backend/app/data_loader.py:347) · [advisor.py:158](/E:/dongwu_xuetu/backend/app/engines/advisor.py:158) · [sync_static_data.py:32](/E:/dongwu_xuetu/scripts/sync_static_data.py:32)

4. **静态部署依赖构建开关，且不会拒绝旧版或残缺快照。** 模拟验证的请求地址分别为 `/dongwu-/demo-snapshot.json` 和 `/demo-snapshot.json`。GitHub Pages 工作流显式打开静态模式。Vercel 根路径也需要在构建时设置 `NEXT_PUBLIC_STATIC_DEMO=1`，仓库中未找到相应配置。若该变量缺失，前端会请求 `/api/v1`。若服务器返回 HTTP 200 和旧版 JSON，加载器会直接缓存，缺少 `advisor` 或 `direction_matches` 时后续功能才会失败，页面内重试仍会使用同一份快照。应明确 Vercel 构建配置，在发布前验证快照版本及结构，并让校验失败可重新拉取。 [deploy-pages.yml:25](/E:/dongwu_xuetu/.github/workflows/deploy-pages.yml:25) · [api.ts:24](/E:/dongwu_xuetu/frontend/src/lib/api.ts:24) · [staticDemo.ts:28](/E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:28) · [staticAdvisor.ts:59](/E:/dongwu_xuetu/frontend/src/lib/staticAdvisor.ts:59)

5. **三层行动计划和就业路线的原有入口消失。** 与当前提交基线相比，新工作台移除了这两个独立页面的入口。旧组件仍在，但主路由没有挂载它们，既有计划和路线进度无法从当前界面继续使用。应恢复入口和既有保存状态的读取，或由项目总监明确确认这两项功能退役。 [page.tsx:1](/E:/dongwu_xuetu/frontend/src/app/page.tsx:1) · [WorkspaceShell.tsx:27](/E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:27) · [WorkspaceShell.tsx:131](/E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:131)

6. **静态纠错显示已记录，实际没有保存。** 静态提交只生成随机编号，弹窗收到编号就显示成功。静态部署应明确显示演示状态，或实现真实的保存通道后再返回成功编号。 [staticDemo.ts:507](/E:/dongwu_xuetu/frontend/src/lib/staticDemo.ts:507) · [WorkspaceShell.tsx:198](/E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:198)

## P2 可选优化

- 将后端政策推荐卡的 `Dict[str, str]` 改成与前端 `PolicyTab` 对齐的显式模型，并在渲染前校验页签值，避免未知值导致八个页签均未选中。 [schemas.py:454](/E:/dongwu_xuetu/backend/app/schemas.py:454) · [WorkspaceShell.tsx:143](/E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:143)
- 将只读验证补成发布回归测试。现有 v3 测试主要覆盖后端响应，可增加同一组问题的静态对照、四类卡片的实际跳转，以及两种部署前缀的快照加载。 [test_v3_conversational.py:35](/E:/dongwu_xuetu/tests/test_v3_conversational.py:35)