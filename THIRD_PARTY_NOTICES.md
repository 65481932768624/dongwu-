# 东吴学途参谋 v20.0 第三方声明

下表列出本阶段直接采用的组件及相关工具。授权按本地安装包的 LICENSE 和元数据核对。未修改上游库源码。再分发包含这些库或模型的产物时，请随附对应版本的完整许可证、版权和上游 NOTICE（如有）。前端静态包的 MiniSearch 许可见 [随站声明](frontend/public/minisearch-license.txt)。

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
| LLaMA-Factory | [hiyouga/LLaMA-Factory](https://github.com/hiyouga/LLaMA-Factory) | Apache-2.0 | 后续独立训练工具，未引入或分发 |
| llama.cpp | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) | MIT | 可选本地服务协议兼容，未分发服务程序和 GGUF |

[Apache License 2.0 全文](https://www.apache.org/licenses/LICENSE-2.0)。未随本阶段分发任何生成模型、训练框架或训练数据。

运行环境已有的 [NumPy](https://github.com/numpy/numpy) 用于矩阵点积。NumPy 核心按 BSD-3-Clause 授权，Copyright (c) 2005–2025, NumPy Developers。本机 2.4.6 wheel 另含 0BSD、MIT、Zlib 和 CC0-1.0 组件。仓库没有复制该库的源代码，也没有打包该 wheel。后端沿用已有的 [FastAPI](https://github.com/fastapi/fastapi)（MIT）、[Pydantic](https://github.com/pydantic/pydantic)（MIT）和 [HTTPX](https://github.com/encode/httpx)（BSD-3-Clause）接口，前端沿用 [React](https://github.com/facebook/react) 与 [Next.js](https://github.com/vercel/next.js)（MIT）。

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
