"""Use one Node process to qualify the package against common-source."""
import json
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from consume_test import positive, invalid_sources, inputs, expected

rows=inputs+[(0,0,0),(2**53+1,0,-2**63),(-2**63,1,2**63-1),(11,1,0)]
cases=[[[str(x) for x in row] for row in rows],
       [[src,[str(expected(row,slot)) for row in rows]] for src,slot in positive],
       list(invalid_sources())]
subprocess.run(["node",Path(__file__).with_suffix(".mjs"),Path(sys.argv[2]).resolve(strict=True)],
               input=json.dumps(cases).encode(),check=True,timeout=240)
