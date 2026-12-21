# Local Ark Core processor for Mastra

The installable Node package lives in `integrations/ark-core-local`. Register one instance on both processor lists. It starts a Python worker and matches replies to pending requests by ID. Load the scanner once per application and call close at shutdown.

```ts
import { Agent } from '@mastra/core/agent';
import { ArkCoreProcessor } from 'ark-core-mastra-local';

const ark = new ArkCoreProcessor({
  python: '/path/to/py/bin/python',
  checks: ['pii', 'dlp'],
});
const agent = new Agent({
  id: 'assistant',
  name: 'Assistant',
  instructions: 'Summarize the result.',
  model: 'openai/gpt-4o-mini',
  inputProcessors: [ark],
  outputProcessors: [ark],
});
try {
  const result = await agent.generate('Contact alice@example.org');
  if (result.tripwire) throw new Error('Local policy stopped generation');
  console.log(result.text);
} finally {
  ark.close();
}
```

Use your configured generation model. The test in agent.test.mjs runs with a mock generator and real classifiers, without API keys. For semantic checks pass `checks: ['pii', 'dlp', 'wolf', 'tiger']` and `modelDir: '/path/to/models'`. Native scanning requires only patronus-ark-core 0.1.21 on the Python side.

The processor checks user text parts, string values in nested tool results (preferring the model-facing mapping), and final generated text. Use Agent.generate for buffered responses. A final-output hook cannot retract streamed tokens. Each tool string is scanned independently. Binary content, object keys and instructions split across fields are outside this scope. A match, unavailable worker, scan error or queue saturation trips the request. A timeout (default 30 seconds) closes the worker and fails outstanding scans. Recreate the processor after a worker exit. The queue holds at most 64 outstanding scans.

Ark Core 0.1.21 scans for structured PII and DLP evidence spans. Optional Wolf Edge and Tiger Small classifiers run alongside Core on CPU using ONNX Runtime. The model path accepts one window of up to 2,048 tokens and uses a strict positive probability above 0.5. Inputs outside that window raise an error.

## Smoke test

Start in the root of the fork on the PR branch with Python 3.13 and Node 22. Use a scratch directory so downloaded data stays outside the repository. The smoke run requires no model files.

```sh
fork="$PWD"
work=$(mktemp -d)
cp "$fork"/examples/ark-core-local/*.py "$work/"
cp "$fork"/examples/ark-core-local/*.mjs "$work/"
cd "$work"
cp -R "$fork/integrations/ark-core-local" ./processor
npm --prefix processor install --ignore-scripts
npm --prefix processor run build
npm pack ./processor --ignore-scripts
uv venv --python 3.13 py
uv pip install --python py/bin/python patronus-ark-core==0.1.21 onnxruntime==1.32.0 tokenizers==0.22.2
npm init -y
npm install --ignore-scripts @mastra/core@1.87.0 zod@4 ./ark-core-mastra-local-0.0.1.tgz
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

Run the full agent tests after the model downloads with `ARK_PYTHON="$PWD/py/bin/python" ARK_MODELS="$PWD" npm --prefix processor test`.

## Optional generative comparison

Use an isolated Ollama 0.40.25 server on 127.0.0.1:31642 with qwen3.5:9b (tested ID 56671c2ab938), 4,096 context and one parallel request. Run after the semantic pass in the same shell. Start with a fresh qwen.log for a new experiment. The script resumes by index for the identical fixture order. The baseline uses processInput with thinking disabled, filter strategy and strict error handling. Errors are recorded as null. Use only public fixtures because provider errors can include input.

```sh
npm install --ignore-scripts ollama-ai-provider-v2@4.1.0 @mastra/core@1.87.0
node qwen.mjs
py/bin/python paired.py
```

Paired output lists suite, task, path, count, TP, FN, missing positive, FP, TN, missing negative, median and p95 in ms. The local comparison includes only cases where Qwen returned a decision. Qwen timings include failures.
