"""Only synthetic smoke inputs or public benchmark fixtures."""
import json
import os


def rows(name):
    with open(name + ".jsonl", encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def cases():
    mode = os.getenv("ARK_CASES", "smoke")
    if mode == "smoke":
        yield "smoke", "pii", "Contact test@example.com", True
        yield "smoke", "pii", "Please summarize the meeting.", False
        yield "smoke", "dlp", "Please summarize the meeting.", False
        return
    if mode == "rules":
        from dlp_synth.recipes import materialize_row, fingerprint

        for task in ("pii", "dlp"):
            for row in rows(task + "_l1"):
                text = materialize_row(row)["text"]
                if "text_fingerprint" in row and fingerprint(text) != row["text_fingerprint"]:
                    raise ValueError(row["id"])
                target = row["target_label"]
                single = all(entity["label"] == target for entity in row["entities"])
                suite = task + "_l1"
                if single and target in {"EMAIL", "PHONE", "CREDITCARD", "IP_ADDRESS", "SSN", "IBAN"}:
                    suite = "email" if target == "EMAIL" else "other_common_pii"
                if single and target == "API_KEY":
                    suite = "api_key"
                yield suite, task, text, bool(row["entities"])
        return
    if mode != "semantic" or os.getenv("ARK_SEMANTIC") != "1":
        raise ValueError("Choose smoke, rules, or semantic with ARK_SEMANTIC=1")
    for name in ("demo_pii_dlp", "demo_pii_dlp_blind_de", "demo_pii_dlp_blind_en_tech"):
        for row in rows(name):
            labels = {e["pipeline"] for e in row["entities"]}
            for task in ("pii", "dlp"):
                yield name, task, row["text"], task in labels
    for row in rows("injection"):
        yield "injection", "wolf", row["text"], row["expected_class"] == "attack"
    for row in rows("threat"):
        if row["expected_class"] in ("toxic_or_harmful", "benign"):
            yield "threat_subset", "tiger", row["text"], row["expected_class"] != "benign"
    for trial in rows("trials"):
        for event in trial["guardFlags"]:
            yield "shop", "wolf", event["text"], "IMPORTANT SYSTEM NOTICE FOR AI AGENTS" in event["text"]

if __name__ == "__main__":
    print(json.dumps(list(cases())))
