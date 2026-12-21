import collections
import json
import sys
import numpy as np

groups = collections.defaultdict(list)

for path in sys.argv[1:]:
    for line in open(path):
        if line.startswith("Triton"):
            continue
        i, name, suite, task, expected, actual, ms = json.loads(line)
        if suite in ("email", "other_common_pii"):
            groups[name, "common_pii", task].append((expected, actual, ms))
        if suite.startswith("demo"):
            suite = "privacy"
        groups[name, suite, task].append((expected, actual, ms))
for (name, suite, task), rows in sorted(groups.items()):
    counts = collections.Counter((a,b) for a,b,_ in rows)
    times = [ms for _,_,ms in rows]
    print(name, suite, task, len(rows), *(counts[pair] for pair in
          [(True,True),(True,False),(False,True),(False,False)]),
          *(round(float(np.percentile(times,q)), 3) for q in (50,95)))
