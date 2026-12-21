"""Shared local classifiers for the sequential example."""
import json
import os
from pathlib import Path

import numpy as np
import onnxruntime as ort
from patronus_ark_core import Scanner
from tokenizers import Tokenizer


class Layer:
    def __init__(self):
        self.core = Scanner({"categories": ["pii", "dlp"], "download": "never"})
        self.models = {}
        if os.getenv("ARK_SEMANTIC") != "1":
            return
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        for key, folder in (("wolf", "wolf-defender-prompt-injection-edge"),
                            ("tiger", "tiger-guard-content-moderation-small")):
            root = Path(folder)
            label = json.loads((root / "config.json").read_text())["id2label"]["1"]
            if label != ("INJECTION" if key == "wolf" else "UNSAFE"):
                raise ValueError(f"Unexpected positive label for {key}")
            tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
            tokenizer.no_truncation()
            model = ort.InferenceSession(str(root / "onnx/onnx_fp32/model.onnx"),
                                         opts, providers=["CPUExecutionProvider"])
            self.models[key] = tokenizer, model

    def detect(self, task, text):
        if task in ("pii", "dlp"):
            result = self.core.scan(text, categories=[task])["native"][0]
            return bool(result["evidence_spans"])
        tokenizer, model = self.models[task]
        encoded = tokenizer.encode(text)
        if len(encoded.ids) > 2048:
            raise ValueError("outside single-window pilot")
        logits = model.run(None, {"input_ids": np.array([encoded.ids], dtype=np.int64),
                                  "attention_mask": np.array([encoded.attention_mask], dtype=np.int64)})[0][0]
        if len(logits) != 2 or not np.isfinite(logits).all():
            raise ValueError("bad logits")
        return bool(logits[1] > logits[0])
