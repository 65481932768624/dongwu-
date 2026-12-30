# 东吴学途参谋（SooPath Advisor）v21.0 分层许可与第三方声明

依据[苏州大学学生校园人工智能应用大赛通知（学字﹝2026﹞88号）](https://xsc.suda.edu.cn/1e/c6/c5665a728774/page.htm)，本文件按**四层边界**如实披露项目自研代码、第三方前后端依赖、本地 3B 底模与训练推理工具链，以及视觉素材与校内公开/脱敏模拟数据的各自授权范围。本项目**不宣称全栈统一为单一宽松开源协议**，经逐项核查确认**零 AGPL / GPL 依赖**。再分发包含以下依赖或模型的产物时，请核对对应版本的使用范围，随附完整许可证、版权声明与上游 NOTICE（如有）。前端静态包的 MiniSearch 许可见 [随站声明](frontend/public/minisearch-license.txt)。

---

## 第一层：自研应用代码许可

- **适用范围**：本仓库中团队原创编写的应用源码，包括 `backend/app/`（FastAPI 后端引擎、动态专业引导、动作提议插件、事实分级 Critic 与辅导员聚合逻辑）、`frontend/src/`（Next.js 前端交互层与静态同源运行时）、`deploy/llm-proxy/`（无状态云函数代理与构建脚本）、`scripts/`（校验、架构边界检查、索引构建脚本）及 `tests/`（自动化测试套件）。
- **许可说明**：团队自研应用代码遵循文末所附 **MIT License**（仅适用于团队原创软件源码本身；**不覆盖**下列第三方依赖库、本地 3B 预训练/微调权重、AI 生成吉祥物插画、苏州大学名称/校徽标识及校内公开/模拟数据集）。

---

## 第二层：第三方后端与前端运行依赖（零 AGPL / GPL）

经核对 `backend/requirements.txt`、`frontend/package.json` 及 `frontend/package-lock.json`，项目直接与传递运行依赖涵盖 **MIT、Apache-2.0、BSD-3-Clause、ISC、CC-BY-4.0、BlueOak-1.0.0、0BSD** 等许可，**不含任何 AGPL、GPL 或 SSPL 依赖**。

### 2.1 后端 Python 运行与检索依赖

| 项目 / 库 | 来源 | 许可 | 用途与声明 |
| --- | --- | --- | --- |
| FastAPI | [fastapi/fastapi](https://github.com/fastapi/fastapi) | MIT | Web API 框架 |
| Uvicorn | [encode/uvicorn](https://github.com/encode/uvicorn) | BSD-3-Clause | ASGI 运行服务器 |
| Pydantic / pydantic-settings | [pydantic/pydantic](https://github.com/pydantic/pydantic) | MIT | 强类型 Schema 校验与配置管理 |
| NetworkX | [networkx/networkx](https://github.com/networkx/networkx) | BSD-3-Clause | 培养方案先修课程 DAG 拓扑与阻塞链分析 |
| HTTPX | [encode/httpx](https://github.com/encode/httpx) | BSD-3-Clause | 异步模型网关客户端 |
| BM25S 0.3.17 | [xhluca/bm25s](https://github.com/xhluca/bm25s) | MIT | 离线构建稀疏检索索引。Copyright (c) 2024 Xing Han Lu |
| jieba 0.42.1 | [fxsjy/jieba](https://github.com/fxsjy/jieba) | MIT | 中文分词。fxsjy 与贡献者 |
| json_repair 0.64.11 | [mangiucugna/json_repair](https://github.com/mangiucugna/json_repair) | MIT | 模型 JSON 输出容错解析。Copyright (c) 2023 Stefano Baccianella |
| FastEmbed 0.10.0 | [qdrant/fastembed](https://github.com/qdrant/fastembed) | Apache-2.0 | 可选本地 CPU 语义编码。Qdrant 与贡献者 |
| ONNX Runtime | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) | MIT | 可选本地 ONNX 推理。Copyright (c) Microsoft Corporation |
| Tokenizers | [huggingface/tokenizers](https://github.com/huggingface/tokenizers) | Apache-2.0 | 标准 ONNX 目录分词。Hugging Face 与贡献者 |
| BAAI/bge-small-zh-v1.5 | [BAAI](https://huggingface.co/BAAI/bge-small-zh-v1.5) · [Qdrant ONNX](https://huggingface.co/Qdrant/bge-small-zh-v1.5) | MIT | 可选中文向量权重（仓库不含权重，实际编码方式见 `rag_meta.json`） |
| NumPy（运行环境可选） | [numpy/numpy](https://github.com/numpy/numpy) | BSD-3-Clause（另含 0BSD/MIT/Zlib/CC0-1.0 组件） | 向量矩阵点积；仓库未复制源码或打包 wheel |

### 2.2 前端 TypeScript / Next.js 直接与代表性传递依赖

| 项目 / 库 | 来源 | 许可 | 用途与声明 |
| --- | --- | --- | --- |
| React / React DOM 18 | [facebook/react](https://github.com/facebook/react) | MIT | 前端组件与渲染运行时 |
| Next.js 14 | [vercel/next.js](https://github.com/vercel/next.js) | MIT | 应用框架与静态导出 |
| MiniSearch 7.3.0 | [lucaong/minisearch](https://github.com/lucaong/minisearch) | MIT | 浏览器端全文稀疏检索。Copyright 2022 Luca Ongaro |
| @xyflow/react & @dagrejs/dagre | [xyflow/xyflow](https://github.com/xyflow/xyflow) | MIT | 课程先修依赖有向无环图（DAG）可视化布局 |
| Recharts | [recharts/recharts](https://github.com/recharts/recharts) | MIT | 辅导员与学业进度图表可视化 |
| Lucide React | [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | ISC | 界面矢量图标（传递依赖中另含 24 个 ISC 许可 npm 包） |
| Tailwind CSS / PostCSS / Autoprefixer | [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT | 样式构建工具链 |
| `caniuse-lite`（Next/Autoprefixer 传递依赖） | [browserslist/caniuse-lite](https://github.com/browserslist/caniuse-lite) | **CC-BY-4.0** | 浏览器兼容性数据表（须保留 CC-BY-4.0 署名声明） |
| `graceful-fs`（构建工具传递依赖） | [isaacs/node-graceful-fs](https://github.com/isaacs/node-graceful-fs) | **BlueOak-1.0.0** | 构建期文件系统兼容层 |
| `tslib`（TypeScript 辅助传递依赖） | [microsoft/tslib](https://github.com/microsoft/tslib) | **0BSD** | TypeScript 运行时辅助函数 |
| `victory-vendor`（Recharts 传递依赖） | [FormidableLabs/victory-vendor](https://github.com/FormidableLabs/victory-vendor) | **MIT AND ISC** | 图表底层插值与比例尺封装 |

---

## 第三层：本地 3B 底模与训练/推理工具链

- **本地 3B 底模授权边界**：本机离线边缘兜底模型与 Phase 3 消融实验底座采用 Alibaba Qwen Team 发布的 [`Qwen/Qwen2.5-3B-Instruct`](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct)，适用 **[`qwen-research` 研究许可](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE)**（**非 MIT / 非 Apache-2.0**）。本项目严格将该底模及其微调/量化产物限定在**非商业学术竞赛研究、技术验证与消融评测**范围内使用。对外提供服务或分发衍生权重前，须遵守 `qwen-research` 原协议全部要求（附带许可文本、标明修改并保留指定归属声明）。
- **仓库不含模型权重**：GitHub 仓库仅包含[训练种子](train/seeds/)、[数据构建与训练配方](train/README.md)、[本地推理启动脚本](train/start_local_gguf.ps1)和[评测报告](docs/AGENT_BENCHMARK_REPORT.md)；底模、LoRA 适配器、合并权重及 GGUF 量化文件均未提交入库。
- **商业分发替代路径**：如未来涉及商业化部署，须另行获取适用商业授权，或迁移至采用 Apache-2.0 许可的 [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct) / [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B) 重新训练、量化与评测（更换底模不改变既有 3B 权重的原许可属性）。
- **线上云端模型条款**：调用赛事提供的 8 款云端模型或通过云代理转发至第三方推理 API 时，须同时遵守对应模型服务商的使用协议与内容安全规范。

| 训练 / 推理工具 | 许可证 | 在本项目中的用途 |
| --- | --- | --- |
| [LLaMA-Factory](https://github.com/hiyouga/LLaMA-Factory/blob/main/LICENSE) | Apache-2.0 | SFT、Critic-SimPO 训练与适配器合并导出 |
| [PyTorch](https://github.com/pytorch/pytorch/blob/main/LICENSE) | BSD-3-Clause | GPU 张量计算与训练（随附发行组件授权见对应包） |
| [PEFT](https://github.com/huggingface/peft/blob/main/LICENSE) | Apache-2.0 | SplitLoRA 参数高效微调 |
| [TRL](https://github.com/huggingface/trl/blob/main/LICENSE) | Apache-2.0 | 偏好优化训练支持 |
| [Transformers](https://github.com/huggingface/transformers/blob/main/LICENSE) | Apache-2.0 | 模型与分词器加载接口 |
| [bitsandbytes](https://github.com/bitsandbytes-foundation/bitsandbytes/blob/main/LICENSE) | MIT | NF4 低比特训练。Copyright (c) Facebook, Inc. and its affiliates. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE) | MIT | Vulkan/CPU 推理、`llama-imatrix` 校准、GGUF 量化与动态 LoRA 加载。Copyright (c) 2023–2026 The ggml authors |

---

## 第四层：视觉素材与校内公开/脱敏模拟数据授权边界

1. **视觉素材与校园标识**：
   - **「苏小吴」吉祥物**形象设定、场景提示词由团队原创，插画使用 Google Nano Banana / Gemini 图像生成工具生成，存放于 [mascot](frontend/public/mascot/)，受对应图像生成服务条款约束；
   - **江南水乡装饰 SVG** 由团队在仓库内绘制组合，见 [JiangnanArt.tsx](frontend/src/components/JiangnanArt.tsx)；
   - **苏州大学名称、校徽与学院简称**之知识产权归苏州大学所有，本项目仅用于校园竞赛作品场景展示，不代表校方官方背书或统一开源授权。
2. **校内公开目录数据**：
   - `data/` 下整理的 143 个专业培养方案参考目录、1,105 个公开课题组信息、175 项竞赛与 84 项白名单、306 个无薪资合规岗位画像、235+ 长三角公开企业信息及校内奖助/升学政策条款，均源自苏州大学各学院及官方公开网页与公开赛事目录，每条记录保留 `source_url`、`collected_at` 与 `confidence_status` 溯源字段；
   - 所有公开目录整理仅作学业参考，**具体毕业学分、先修要求、保研推免、转专业、奖学金及竞赛认定以苏州大学教务处、学生工作处及各学院当年正式通知为准**。
3. **辅导员看板脱敏模拟聚合数据与隐私边界**：
   - GitHub Pages 公开演示版及默认 `GET /api/v1/counselor/overview` 所展示的学业进度、关注分布、负荷预警、先修课卡点样本数及校区研究缺口洞察均为**基于公开目录生成的脱敏模拟聚合数据（`is_simulated: true`）**，严禁包含任何真实学生学号、姓名、手机号、私人邮箱、对话原文或成绩明细；
   - 真实接入苏州大学「数智学工」前须完成服务端 CAS/OIDC 身份认证、学院/角色行级权限隔离、小样本抑制（`k >= 5`）及不可篡改导出审计（详见接口 `governance_spec` 字段）。

---

## 架构和交互设计参考（未引入源码）

仅借鉴公开工程设计思路，未复制或引入以下项目的源代码或依赖：

- 强类型工具、规划、校验与轨迹参考 [Pydantic AI](https://github.com/pydantic/pydantic-ai)、[OpenAI Agents SDK](https://github.com/openai/openai-agents-python)、[Instructor](https://github.com/567-labs/instructor)、[LangGraph](https://github.com/langchain-ai/langgraph)（MIT）和 [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent)（Apache-2.0）。
- 结构化检索切块与融合排序参考 [RAGFlow](https://github.com/infiniflow/ragflow)（Apache-2.0）、[LightRAG](https://github.com/HKUDS/LightRAG)（MIT）；评测指标思路参考 [Ragas](https://github.com/explodinggradients/ragas)（Apache-2.0）。
- 对话与动作预览交互参考 [assistant-ui](https://github.com/assistant-ui/assistant-ui)、[CopilotKit](https://github.com/CopilotKit/CopilotKit)（MIT 开源部分）以及 [Vercel AI SDK](https://github.com/vercel/ai)（Apache-2.0）。
- LobeHub、Open WebUI、Dify、FastGPT、QAnything 和 Unsloth Studio / CLI 仅列于前期选型调研文档，未引入任何代码或依赖。

---

## MIT 许可文本（适用于第一层自研应用代码及上述 MIT 依赖）

上述 MIT 版权声明和下列许可文本均应随相关软件副本或重要部分保留。[Apache License 2.0 全文](https://www.apache.org/licenses/LICENSE-2.0)。

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
