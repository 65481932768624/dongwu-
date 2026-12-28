# 东吴学途训练与评测

以下命令从仓库根目录的 PowerShell 执行。数据准备使用项目 `.venv`。CUDA、PyTorch、bitsandbytes、LLaMA-Factory 和转换工具单独放在 `E:\soopath_train_venv`，无需安装到应用环境。仓库只引用模型名称，不含模型权重。指定的 [Qwen2.5-3B-Instruct 权重许可](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE) 为 `qwen-research`，训练、导出和分发前应单独核对使用范围。

## 重建与审查

```powershell
$python = '.\.venv\Scripts\python.exe'
& $python train/build_sft_dataset.py
& $python train/build_simpo_pairs.py
& $python eval/check_leakage.py --release
& $python train/build_simpo_pairs.py --dry-run
```

默认按种子 42 生成 3,600 条训练样本和 300 条验证样本。检查脚本默认执行 `--release`，要求两个集合的 A/B/C/D 切片各占至少 38%、17%、35%、10%，校准集 160 条，验证集实际覆盖全目录至少 10% 的冷实体。若同目录存在 SimPO 文件或指定 `--simpo-path`，同时核验 800 对的训练来源、偏好方向、护栏和泄露。小集可用 `--train-size 96 --val-size 32 --output-dir <目录>`，再给检查脚本和偏好对脚本传入同一 `--data-dir`，检查时另加 `--allow-subset` 和独立的 `--report` 路径。小集仍要通过安全、证据和实体隔离检查。

- 构建器沿用后端的 DataLoader、RagStore、ToolRegistry、会话合并、提示词与审查逻辑。种子中的旧合成轮次仅取可用的规划示范，事实从当前工具重新检索。薪资触发词仅允许出现在拒答请求中。运行时仍可能在模型调用前拦截这些请求。
- 评测问题仅参与去污染和评测。对当前问题与历史用户问题做 Unicode 归一化并剔除空白和标点。全文相等、包含不足 13 字的短题或任意连续 13 字命中即失败。SimPO 同时检查提示、正负回答及解码后的字段。余弦值使用字符 2–4 gram 与检索词表中的概念特征，IDF 固定由评测问题计算，达到 0.85 即失败。
- 规划标签统一将政策筛选条件映射到实际父页，在 query 中保留子页主题。每个调用都用当前 ToolRegistry 回放，零命中时淘汰整条样本。
- 以五类目录的 ID 为单位分别抽取约 15% 供验证。检查器独立重算实体归属，回查证据原文或允许的反事实改写，并逐条验证校准文本与训练样本的 ChatML 完全相同。校准排除拒答和反事实。门禁失败时先排查 `eval/leakage_report.json`。
- `dataset_info.json` 中的三个标准名称使用 OpenAI 格式。`_exact` 别名使用 ShareGPT 的角色映射读取完全相同的 JSONL。训练 YAML 选择别名，避免部分版本的 [OpenAI 转换器](https://github.com/hiyouga/LLaMA-Factory/blob/main/src/llamafactory/data/converter.py) 在系统提示词后追加文本。

## 独立 GPU 环境

基线配方使用支持 sm_120 的 PyTorch cu128、bitsandbytes NF4、bf16 和 LoRA。先执行硬件检查，失败时先解决设备或驱动问题。可选的 Liger 探测单独运行，最长五分钟。只有看到 `LIGER_OK` 才考虑手动打开配置开关。默认配置保持关闭。

```powershell
$gpu = 'E:\soopath_train_venv\Scripts'
& "$gpu\python.exe" train/smoke_blackwell.py
& "$gpu\python.exe" train/smoke_blackwell.py --probe-liger
& "$gpu\llamafactory-cli.exe" train train/qwen25_3b_sft.yaml
```

SFT 适配器写入 `E:\soopath_models\sft`。先导出、启动并保留其全量评测结果，再进行偏好训练。

## 导出与本地推理

建议使用 llama.cpp [b9000 的 imatrix 参数定义](https://github.com/ggml-org/llama.cpp/blob/b9000/common/arg.cpp#L2657-L2663) 对应的版本，或确认 `llama-imatrix.exe --help` 列出 `--parse-special` 的兼容版本。导出脚本先检查该能力，再显式传入参数，使校准集里的 `<|im_start|>`、`<|im_end|>` 按 ChatML 特殊标记解析。转换器、imatrix 与量化程序请使用同一版本。

```powershell
.\train\export_gguf.ps1 -Merge -LlamaDir E:\llama.cpp
.\train\start_local_gguf.ps1 -Engine Llama
```

脚本先复验校准集，再合并适配器并依次生成 F16、重要性矩阵和 Q4_K_M。已合并时可省略 `-Merge`。默认查找 `E:\llama.cpp\build\bin\Release` 下的程序，也可传 `-BinDir` 指定便携目录。选择 `-Engine Ollama` 时需要已安装 Ollama，脚本会用生成的 Modelfile 注册模型。两种服务共用本机端口，一次只运行一种。在另一窗口执行评测。

```powershell
$python = '.\.venv\Scripts\python.exe'
& $python eval/run_benchmark.py --mode legacy_rules --output eval/results/legacy_rules.json
& $python eval/run_benchmark.py --mode offline_hybrid --output eval/results/offline_hybrid.json
& $python eval/run_benchmark.py --mode local_gguf --base-url http://127.0.0.1:11434/v1 --model soopath-qwen25-3b --output eval/results/sft_3b.json
& $python eval/run_benchmark.py --compare eval/results/legacy_rules.json eval/results/offline_hybrid.json eval/results/sft_3b.json --report docs/AGENT_BENCHMARK_REPORT.md
```

`--limit N` 用于冒烟测试。比较要求用例 ID 和顺序一致。模型模式沿用线上超时与回退逻辑，检查报告中的回退次数。若全部模型调用均回退，脚本会失败。云端测试需要显式提供 `--mode cloud_api`、HTTPS 地址和模型名，通过环境变量 `AGENT_API_KEY` 读取密钥。

## Critic-SimPO

```powershell
& $python train/build_simpo_pairs.py
& $python eval/check_leakage.py --release
& "$gpu\llamafactory-cli.exe" train train/qwen25_3b_simpo.yaml
```

默认对训练集确定性抽样，用规则构造负例。改用已启动的 SFT 模型时，在生成偏好对的命令中加 `--base-url http://127.0.0.1:11434/v1 --model soopath-qwen25-3b`。仅发送提示消息，跳过同样合格的候选。干跑不联网、不覆盖文件。

偏好训练接续 SFT 适配器，另存至 `E:\soopath_models\simpo`。对比时复制合并配置，改用该适配器和独立的导出目录（例如 `E:/soopath_models/simpo_eval/merged`）。通过 `llamafactory-cli export` 执行新配置，给导出和启动脚本传入 `-ModelDir E:\soopath_models\simpo_eval` 并省略 `-Merge`。使用独立模型名和结果文件，保留原始 SFT。只有同一批 300 题的实测结果优于 SFT 时才替换交付权重。
