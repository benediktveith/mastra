"""Private JSON-lines transport for the Mastra processor."""
import json
from pathlib import Path
import sys

from scanner import LocalScanner

scanner = LocalScanner(tuple(json.loads(sys.argv[1])), Path(sys.argv[2]) if sys.argv[2] else None)
for line in sys.stdin:
    request = json.loads(line)
    try:
        match = scanner.first_match(request["text"])
        result = {"id": request["id"], "match": match}
    except Exception:
        result = {"id": request["id"], "error": True}
    print(json.dumps(result), flush=True)
