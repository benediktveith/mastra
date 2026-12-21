"""Paired outcomes and end-to-end hook times, including errors in timing."""
import collections
import json
import numpy as np


def read(path):
    with open(path) as stream:
        return [json.loads(line) for line in stream if line.startswith("[")]


ark = {row[0]: row for row in read("mastra.log") if row[1] == "mastra_ark" and row[3] != "dlp"}
qwen = read("qwen.log")
assert len(qwen) == len(set(row[0] for row in qwen))
groups = collections.defaultdict(list)
for row in qwen:
    i, name, suite, task, expected, actual, ms = row
    assert row[2:5] == ark[i][2:5]
    group = "privacy" if suite.startswith("demo") else suite
    groups[group, task].append(row)
print("completed", len(qwen), "expected", len(ark))
for key, rows in groups.items():
    paired = [r for r in rows if r[5] is not None]
    for name, items in [("qwen", rows), ("ark_paired", [ark[r[0]] for r in paired])]:
        counts = collections.Counter((r[4], r[5]) for r in items)
        totals = [counts[actual, prediction] for actual in [True, False]
                  for prediction in [True, False, None]]
        latency = np.percentile([r[6] for r in items], [50, 95])
        print(*key, name, len(items), *totals, *latency.round(3))
