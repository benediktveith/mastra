"""Local text classification. Assets are loaded once, never fetched at scan time."""
from __future__ import annotations

import json
from pathlib import Path
from threading import Lock


class LocalScanner:
    def __init__(self, checks: tuple[str, ...], model_dir: Path | None = None):
        from patronus_ark_core import Scanner

        if not checks or set(checks) - {"pii", "dlp", "wolf", "tiger"}:
            raise ValueError("Choose one or more of pii, dlp, wolf and tiger")
        self.checks = checks
        self._lock = Lock()
        self._native = Scanner({"categories": ["pii", "dlp"], "download": "never"})
        self._models = {}
        for task, folder, positive in (
            ("wolf", "wolf-defender-prompt-injection-edge", "INJECTION"),
            ("tiger", "tiger-guard-content-moderation-small", "UNSAFE"),
        ):
            if task not in checks:
                continue
            if model_dir is None:
                raise ValueError("Semantic checks require a local model directory")
            import onnxruntime as ort
            from tokenizers import Tokenizer

            root = Path(model_dir) / folder
            config = json.loads((root / "config.json").read_text(encoding="utf-8"))
            if config["id2label"]["1"] != positive:
                raise ValueError(f"Unexpected positive label for {task}")
            tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
            tokenizer.no_truncation()
            options = ort.SessionOptions()
            options.intra_op_num_threads = 1
            options.inter_op_num_threads = 1
            session = ort.InferenceSession(
                str(root / "onnx/onnx_fp32/model.onnx"),
                options,
                providers=["CPUExecutionProvider"],
            )
            self._models[task] = tokenizer, session

    def detect(self, task: str, text: str) -> bool:
        if task not in self.checks:
            raise ValueError("Check not enabled")
        with self._lock:
            if task in ("pii", "dlp"):
                report = self._native.scan(text, categories=[task])
                return bool(report["native"][0]["evidence_spans"])

            import numpy as np

            tokenizer, session = self._models[task]
            tokens = tokenizer.encode(text)
            if len(tokens.ids) > 2048:
                raise ValueError("Text exceeds the supported single window")
            inputs = {
                "input_ids": np.asarray([tokens.ids], dtype=np.int64),
                "attention_mask": np.asarray([tokens.attention_mask], dtype=np.int64),
            }
            logits = session.run(None, inputs)[0]
            if logits.shape != (1, 2) or not np.isfinite(logits).all():
                raise ValueError("Invalid classifier output")
            return bool(logits[0, 1] > logits[0, 0])

    def first_match(self, text: str) -> str | None:
        return next((task for task in self.checks if self.detect(task, text)), None)
