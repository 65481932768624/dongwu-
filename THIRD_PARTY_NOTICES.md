# 东吴学途参谋 v20.1 第三方声明

依据[苏州大学学生校园人工智能应用大赛通知（学字﹝2026﹞88号）](https://xsc.suda.edu.cn/1e/c6/c5665a728774/page.htm)，本页说明使用的第三方代码、模型和素材。再分发包含这些库或模型的产物时，请核对对应版本的使用范围，随附完整许可证、版权和上游 NOTICE（如有）。前端静态包的 MiniSearch 许可见 [随站声明](frontend/public/minisearch-license.txt)。

## 检索与应用依赖

| 项目 / 模型 | 来源 | 许可 | 用途与声明 |
| --- | --- | --- | --- |
| MiniSearch 7.3.0 | [lucaong/minisearch](https://github.com/lucaong/minisearch) | MIT | 浏览器全文索引。Copyright 2022 Luca Ongaro |
| BM25S 0.3.17 | [xhluca/bm25s](https://github.com/xhluca/bm25s) | MIT | 离线构建稀疏索引。Copyright (c) 2024 Xing Han Lu。本地 wheel 的 LICENSE 和分类均为 MIT |
| jieba 0.42.1 | [fxsjy/jieba](https://github.com/fxsjy/jieba) | MIT | 中文分词。fxsjy 与贡献者 |
| json_repair 0.64.11 | [mangiucugna/json_repair](https://github.com/mangiucugna/json_repair) | MIT | 模型 JSON 容错。Copyright (c) 2023 Stefano Baccianella |
| FastEmbed 0.10.0 | [qdrant/fastembed](https://github.com/qdrant/fastembed) | Apache-2.0 | 可选本地 CPU 编码。Qdrant 与贡献者 |
| ONNX Runtime | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) | MIT | 可选本地推理。Copyright (c) Microsoft Corporation |
| Tokenizers | [huggingface/tokenizers](https://github.com/huggingface/tokenizers) | Apache-2.0 | 标准 ONNX 目录分词。Hugging Face 与贡献者 |
| BAAI/bge-small-zh-v1.5 | [BAAI](https://huggingface.co/BAAI/bge-small-zh-v1.5) · [Qdrant ONNX](https://huggingface.co/Qdrant/bge-small-zh-v1.5) | MIT | 可选权重，致谢 BAAI / FlagEmbedding 团队。仓库不包含权重，实际编码方式见 rag_meta.json |

运行环境已有的 [NumPy](https://github.com/numpy/numpy) 用于矩阵点积。NumPy 核心按 BSD-3-Clause 授权，Copyright (c) 2005–2025, NumPy Developers。本机 2.4.6 wheel 另含 0BSD、MIT、Zlib 和 CC0-1.0 组件。仓库没有复制该库的源代码，也没有打包该 wheel。后端沿用已有的 [FastAPI](https://github.com/fastapi/fastapi)（MIT）、[Pydantic](https://github.com/pydantic/pydantic)（MIT）和 [HTTPX](https://github.com/encode/httpx)（BSD-3-Clause）接口，前端沿用 [React](https://github.com/facebook/react) 与 [Next.js](https://github.com/vercel/next.js)（MIT）。

## Phase 3 训练、量化与本地推理

**模型底座**为 Alibaba Qwen Team 发布的 [`Qwen/Qwen2.5-3B-Instruct`](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct)，适用 [`qwen-research` 研究许可](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE)。本项目将该权重的微调、本地量化与推理限定在非商业学术竞赛中的研究和评测用途。研究许可的适用范围也需在使用衍生权重时核对。对外提供服务或分发前须核对许可条件，包括附带协议、标明修改并保留指定归属声明。

GitHub 仓库包含[训练种子](train/seeds/)、[数据构建与训练配方](train/README.md)、[推理启动脚本](train/start_local_gguf.ps1)和[评测报告](docs/AGENT_BENCHMARK_REPORT.md)。底模、LoRA 适配器、合并与量化权重均未提交，训练工具和推理程序需单独安装。训练种子、合成样本和评测题请按各自来源、授权范围与评测隔离要求使用。

如需商业分发，可另行取得适用授权，或评估迁移到采用 Apache-2.0 的 [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct) 或 [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B)。迁移需基于新底模重新训练、量化和评测。更换底模不会改变现有 3B 产物的许可。

| 工具与上游许可 | 许可证 | 在本项目中的用途 |
| --- | --- | --- |
| [LLaMA-Factory](https://github.com/hiyouga/LLaMA-Factory/blob/main/LICENSE) | Apache-2.0 | SFT、Critic-SimPO 训练与适配器合并导出 |
| [PyTorch](https://github.com/pytorch/pytorch/blob/main/LICENSE) | BSD-3-Clause | GPU 张量计算与训练，随附组件的授权见对应发行包 |
| [PEFT](https://github.com/huggingface/peft/blob/main/LICENSE) | Apache-2.0 | LoRA 参数高效微调 |
| [TRL](https://github.com/huggingface/trl/blob/main/LICENSE) | Apache-2.0 | 偏好训练支持 |
| [Transformers](https://github.com/huggingface/transformers/blob/main/LICENSE) | Apache-2.0 | 模型、分词器加载与训练接口 |
| [bitsandbytes](https://github.com/bitsandbytes-foundation/bitsandbytes/blob/main/LICENSE) | MIT | NF4 低比特训练。Copyright (c) Facebook, Inc. and its affiliates. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/LICENSE) | MIT | Vulkan 与 CPU 推理、`llama-imatrix` 校准、GGUF 量化、`convert_lora_to_gguf.py` 适配器转换及动态加载。Copyright (c) 2023–2026 The ggml authors |

[Apache License 2.0 全文](https://www.apache.org/licenses/LICENSE-2.0)。各工具的许可证适用于相应代码。使用第三方云端模型还须遵循相应服务商的模型和 API 条款。

## 视觉素材与吉祥物

- **苏小吴**的形象设定、场景设计与提示词由团队创作，插画通过 Google Nano Banana / Gemini 图像生成工具生成，素材见 [mascot](frontend/public/mascot/)。生成素材的使用受生成时所用服务条款约束。
- **江南风 SVG** 由项目在仓库内绘制和组合，见 [JiangnanArt.tsx](frontend/src/components/JiangnanArt.tsx)。下方软件许可文本不代表对插画、校名或标识的统一授权。

## 架构和交互参考

仅借鉴公开设计思路，没有引入以下项目源码。

- 强类型工具、规划、校验与轨迹参考 [Pydantic AI](https://github.com/pydantic/pydantic-ai)、[OpenAI Agents SDK](https://github.com/openai/openai-agents-python)、[Instructor](https://github.com/567-labs/instructor)、[LangGraph](https://github.com/langchain-ai/langgraph)（MIT）和 [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent)（Apache-2.0）。
- 结构化切块和排序参考 [RAGFlow](https://github.com/infiniflow/ragflow)（Apache-2.0）、[LightRAG](https://github.com/HKUDS/LightRAG)（MIT）。评测思路参考 [Ragas](https://github.com/explodinggradients/ragas)（Apache-2.0）。
- 交互参考 [assistant-ui](https://github.com/assistant-ui/assistant-ui)、[CopilotKit](https://github.com/CopilotKit/CopilotKit)（MIT 开源部分）以及 [Vercel AI SDK](https://github.com/vercel/ai)（Apache-2.0）。
- LobeHub、Open WebUI、Dify、FastGPT、QAnything 和 Unsloth Studio / CLI 仅列于选型文档，未引入代码或依赖。

## MIT 许可

上述 MIT 版权声明和下列许可文本均应随相关软件副本或重要部分保留。

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
