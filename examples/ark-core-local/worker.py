"""One request at a time. An invalid request terminates the worker."""
import json
import sys

from layer import Layer


detector = Layer()
for line in sys.stdin:
    task, text = json.loads(line)
    print(json.dumps(detector.detect(task, text)), flush=True)
