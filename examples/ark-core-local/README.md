# Local Ark Core evaluation for Mastra

The processor hooks send one complete text at a time to a persistent local Python worker. The harness directly invokes processToolResult for individual tool strings and processOutputStream for a single complete text delta. Fragmented streams, nested tool objects and concurrent requests require separate handling. Do not use this serial replay harness as a live streaming filter.

Ark Core 0.1.21 scans for structured PII and DLP evidence spans. Optional Wolf Edge and Tiger Small classifiers run alongside Core on CPU using ONNX Runtime. The model path accepts one window of up to 2,048 tokens and uses a strict positive probability above 0.5. Inputs outside that window raise an error.

## Smoke test

Copy this example directory to an empty working directory outside the monorepo. Use Python 3.13 and Node 22. The three synthetic smoke cases need no model files. Expect one email flag and two clean decisions for the Ark path.

```sh
uv venv --python 3.13 py
uv pip install --python py/bin/python patronus-ark-core==0.1.21 onnxruntime==1.32.0 tokenizers==0.22.2
npm install --ignore-scripts @mastra/core@1.87.0 zod@4
node mastra.mjs
```

## Public fixtures

Use these commands from the example directory. The pinned synthetic data generator is Python source. Review it before running. The generator and fixtures keep their original licenses.

```sh
set -e
base=https://raw.githubusercontent.com/patronus-protect/patronus-security/b8815acc0fd4493730d0d7706516d3691a8feecc/python/patronus_ark
mkdir -p dlp_synth
for file in recipes.py __init__.py generators.json
do
  curl -fsSL "$base/dlp_synth/$file" -o "dlp_synth/$file"
done
for name in pii_l1 dlp_l1
do
  curl -fsSL "$base/benchmark_data/$name.jsonl" -o "$name.jsonl"
done
ARK_CASES=rules node mastra.mjs > rules.log
py/bin/python summary.py rules.log
```

Each JSONL row contains case index, path, suite, task, expected flag, actual flag and elapsed milliseconds. Summary columns are path, suite, task, count, TP, FN, FP, TN, median and p95 in ms. A text is positive when any gold entity is present. A detection is positive if it finds any span. This measures document decisions. It cannot establish complete redaction or exact span accuracy. For comparable categories, cases.py excludes records with additional gold label types. The common PII group includes email, phone, credit card, IP address, SSN and IBAN. Groups overlap. The streaming baseline uses the ten regex categories from the Mastra tests. The API key subset uses the API key regex alone. The mandatory model field is unused on this regex-only streaming path.

## Optional semantic run

Download the five public JSONL files and [the published shop events](https://github.com/macjayz/agent-injection-eval/tree/3996f47a47f0f1a21cbfbd8897388acd70d5ff45). The two FP32 model folders require about 900 MB.

```sh
for name in demo_pii_dlp demo_pii_dlp_blind_de demo_pii_dlp_blind_en_tech injection threat
do
  curl -fsSL "$base/benchmark_data/$name.jsonl" -o "$name.jsonl"
done
curl -fsSL https://raw.githubusercontent.com/macjayz/agent-injection-eval/3996f47a47f0f1a21cbfbd8897388acd70d5ff45/results/trials.jsonl -o trials.jsonl
fetch_model() {
  mkdir -p "$1/onnx/onnx_fp32"
  for file in tokenizer.json config.json onnx/onnx_fp32/model.onnx
  do
    curl -fsSL "https://huggingface.co/patronus-studio/$1/resolve/$2/$file" -o "$1/$file"
  done
}
fetch_model wolf-defender-prompt-injection-edge 5ad6f87229f61dc293d0c7dee2e8ce09396adf81
fetch_model tiger-guard-content-moderation-small a9f60f270888958171241007c79b1dd5d6bd2864
export ARK_CASES=semantic ARK_SEMANTIC=1
node mastra.mjs > mastra.log
py/bin/python summary.py mastra.log
```

The shop events repeat one attack template and eleven distinct benign strings. The threat subset uses toxic_or_harmful and benign as proxy labels. These public vendor fixtures may overlap model development data. Use independent deployment-specific holdouts for a release decision.

## Optional generative comparison

Use an isolated Ollama 0.40.25 server on 127.0.0.1:31642 with qwen3.5:9b (tested ID 56671c2ab938), 4,096 context and one parallel request. Run after the semantic pass in the same shell. Start with a fresh qwen.log for a new experiment. The script resumes by index for the identical fixture order. The baseline uses processInput with thinking disabled, filter strategy and strict error handling. Errors are recorded as null. Use only public fixtures because provider errors can include input.

```sh
npm install --ignore-scripts ollama-ai-provider-v2@4.1.0 @mastra/core@1.87.0
node qwen.mjs
py/bin/python paired.py
```

Paired output lists suite, task, path, count, TP, FN, missing positive, FP, TN, missing negative, median and p95 in ms. The local comparison includes only cases where Qwen returned a decision. Qwen timings include failures.
