## 总体结论 · `BLOCKED`

发现两项合规阻塞：学生隐私信息可在聊天界面原样显示或被发送给在线模型，常见待遇表述可进入计划响应和纠错记录。前后端已接入路由的 HTTP 方法和 Query 参数名一致，TypeScript 无输出类型检查通过。以下结论基于逐文件静态审查、真实数据的只读 API 检查及内存模拟。未运行会写入测试目录的完整后端套件，移动端与图表结论基于源码核对。未修改代码。

## P0（阻塞，必须修复）

1. **学生隐私在发送前和模型边界漏拦。** [AdvisorChatDrawer.tsx:27](E:/dongwu_xuetu/frontend/src/components/AdvisorChatDrawer.tsx:27)、[workspace.ts:72](E:/dongwu_xuetu/frontend/src/lib/workspace.ts:72)、[provider.py:133](E:/dongwu_xuetu/backend/app/llm/provider.py:133)  
   聊天提交时，前端先把问题放入待发送气泡，随后保留在对话历史，而 `safeText` 只处理待遇相关内容。输入含手机号的问题，即使后端拦截，号码仍会留在用户气泡里。使用虚构邮箱和内存模型替身实测，聊天、生成计划备注、调整指令均原样进入在线模型请求，三个接口都返回 `guardrail_passed=true`。项目章程要求对话前置替换姓名、学号和手机号，现有后端规则也缺少姓名和学号处理。修复时让前端在写入气泡及历史前脱敏，后端在调用模型前集中处理隐私字段和历史消息。用合成数据断言界面、模型请求和审计标志三处结果。

2. **待遇金额可进入计划响应和纠错记录。** [guardrail.py:6](E:/dongwu_xuetu/backend/app/llm/guardrail.py:6)、[guardrail.py:31](E:/dongwu_xuetu/backend/app/llm/guardrail.py:31)、[routers/api.py:150](E:/dongwu_xuetu/backend/app/routers/api.py:150)  
   金额检测依赖先匹配待遇关键词，金额规则主要覆盖周期置于金额之后的形式。用常见的“按月＋金额＋实习待遇”表述作为周任务标题，实测 `/planner/adjust` 返回原文，超负荷提示也会复述，且标记为通过。同类描述经 `/feedback/correction` 原样交给持久化层。修复时统一识别周期、金额和待遇语境，在模型调用、响应序列化及纠错写入前校验完整内容。回归覆盖四个入口及模型输出，同时保留合法的奖学金金额和学分数字。

## P1（重要，强烈建议修复）

1. **计划请求跨页面时可能丢结果或清空新指令。** [PlannerView.tsx:48](E:/dongwu_xuetu/frontend/src/components/PlannerView.tsx:48)、[PlannerView.tsx:79](E:/dongwu_xuetu/frontend/src/components/PlannerView.tsx:79)、[WorkspaceShell.tsx:117](E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:117)  
   计划保存依赖视图内的状态和持久化 effect。发起请求后立即切换导航或专业，旧视图卸载，成功结果可能无法保存。旧调整回调仍会调用工作台的清空函数，可能抹掉新会话刚带入的指令。将异步保存和请求归属提升到工作台，按完整画像键和请求版本提交结果，且只清除该请求消费的指令。

2. **自然语言调整无法执行规范和界面自带的示例。** [planner.py:101](E:/dongwu_xuetu/backend/app/engines/planner.py:101)、[PlannerView.tsx:13](E:/dongwu_xuetu/frontend/src/components/PlannerView.tsx:13)  
   实测在已有竞赛任务的计划中，提交规范示例“竞赛任务往后推一周”，或点击界面示例“帮我加入大一入党申请和志愿时长安排”，均返回无可执行变更。前者未被延期规则识别，新增任务规则只实现了英语和论文。补齐延期语义与任务类型，并将这两条可见示例加入端到端回归，断言实际任务和时间节点发生变化。

3. **政策页基本能渲染真实结构，但双创总入口丢失溯源，聊天引用恒缺日期。** [data_loader.py:61](E:/dongwu_xuetu/backend/app/data_loader.py:61)、[PoliciesHubView.tsx:49](E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:49)、[provider.py:203](E:/dongwu_xuetu/backend/app/llm/provider.py:203)  
   实际 `/policies` 的四个升学主题、七条奖学金和双创子专题均可按当前组件结构展示。考公条目的异构列会显示占位符。双创根对象的真实 `official_url` 未被后端归一化，前端又优先采用补出的“未检索到公开信息”，导致双创页脚和总览条目缺失官网入口。聊天则只发 `title/url/status`，前端读取的 `collected_at` 恒为空。后端统一生成有效来源和采集日期，前后端共用明确的政策溯源和引用类型。为双创数据缺失时补上空态。

4. **无效目标与空请求被误报为成功，前端又丢弃具体错误。** [planner.py:62](E:/dongwu_xuetu/backend/app/engines/planner.py:62)、[schemas.py:382](E:/dongwu_xuetu/backend/app/schemas.py:382)、[lib/api.ts:28](E:/dongwu_xuetu/frontend/src/lib/api.ts:28)  
   实测不存在的计划目标被静默丢弃，空调整、空聊天与空纠错也能返回 `200`。学业评估的未知专业和邮件草稿的未知课题组能正确返回 `404`，非法学期和负任务时长返回 `422`，纠错写入失败返回 `503`。在后端统一校验必填文本、目标 ID、URL 协议及输入长度，约定 `404/422/503` 的错误结构。前端解析经过校验的 `detail`，提示用户具体该改哪个字段或何时重试。

5. **科研名录来源链接嵌在按钮内，邮件草稿可能漏掉已修内容。** [ResearchLabsView.tsx:53](E:/dongwu_xuetu/frontend/src/components/ResearchLabsView.tsx:53)、[ResearchLabsView.tsx:88](E:/dongwu_xuetu/frontend/src/components/ResearchLabsView.tsx:88)、[WorkspaceShell.tsx:45](E:/dongwu_xuetu/frontend/src/components/WorkspaceShell.tsx:45)  
   名录条目把可点击的来源链接放在选择按钮内，点击链接同时触发条目选择，并造成键盘交互冲突。课题组列表先于培养方案加载完成时，也可以点击生成邮件，提交的已修课程和技能会是空数组。将选择按钮和来源链接改为同级控件，画像资料加载完成后再启用草稿生成，失败时提供重试。

6. **热更新读失败会替换掉上一份可用数据。** [data_loader.py:231](E:/dongwu_xuetu/backend/app/data_loader.py:231)、[data_loader.py:254](E:/dongwu_xuetu/backend/app/data_loader.py:254)、[data_loader.py:340](E:/dongwu_xuetu/backend/app/data_loader.py:340)  
   已加载的 JSON 在更新途中出现解析错误或暂时无法读取时，加载器把失败当作空目录，发布新快照并缓存签名。用户可能突然看到空列表或专业 `404`。区分首次缺失、显式删除与读取失败。发布前完成校验，失败时保留上一份可用数据并允许下次重试。现有测试覆盖首次缺失后补齐，建议增加已有快照遇到更新失败的回归。

## P2（优化建议，可选）

- **校准画像默认方向。** 金融画像的「量化」查询实际第一项是「数据科学 / 机器学习工程师」，明确的「量化投研 / 策略研究员」排第二。按标题匹配优先，或为预设绑定目标方向 ID。 [PlannerView.tsx:38](E:/dongwu_xuetu/frontend/src/components/PlannerView.tsx:38)
- **让零记录和小屏交互更明确。** 主色、描边和分栏符合「东吴钟楼 · 姑苏清砚」的基本规范。政策条件目前主要用于阅读，可补可勾选的自检。移动端横向导航可在切换时确保当前项可见。 [PoliciesHubView.tsx:63](E:/dongwu_xuetu/frontend/src/components/PoliciesHubView.tsx:63) · [globals.css:240](E:/dongwu_xuetu/frontend/src/app/globals.css:240)
- **补图谱与图表的浏览器回归。** 列表请求已有过期响应保护，`localStorage` 在 effect 中访问，Recharts 使用固定高度。重点回归快速切换画像和标签、窄屏 DAG 平移缩放、图表宽度及 90 天溯源边界。 [workspace.ts:118](E:/dongwu_xuetu/frontend/src/lib/workspace.ts:118) · [CourseDagView.tsx:180](E:/dongwu_xuetu/frontend/src/components/CourseDagView.tsx:180) · [CounselorDashboardView.tsx:46](E:/dongwu_xuetu/frontend/src/components/CounselorDashboardView.tsx:46)

审查范围内未发现硬编码真实密钥、`dangerouslySetInnerHTML`、可执行的非 HTTP(S) 前端链接，或由用户 ID 拼接读取路径的代码。