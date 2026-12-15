"""Paired runs using gallery snapshots from both builds and the same Numba solver."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path.cwd() / "tools" / "cfd"))
from runner import load_snapshots, solve

names = ["A-open", "B-open", "A-closed", "B-closed"]
export = """
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import * as before from './packages/physics/dist/corrected/index.js';
import * as after from './packages/physics/dist/index.js';
for (const [label, engine] of Object.entries({before, after})) {
  for (const p of ['A','B']) for (const open of [true,false]) {
    const name = label + '-' + p + (open ? '-open' : '-closed') + '.json';
    writeFileSync(join(process.argv[1],name),JSON.stringify(engine.gallery(p,open).snapshot));
  }
}
"""
with tempfile.TemporaryDirectory() as directory:
    subprocess.run(["node", "--input-type=module", "-e", export, directory], check=True)
    jobs = {label: load_snapshots([Path(directory) / f"{label}-{name}.json" for name in names])
            for label in ("before", "after")}
assert jobs["before"] == jobs["after"]
# Warm the Numba dispatcher outside the timings.
solve(jobs["before"][0], 0.125, limit=200)
pairs = []
totals = {"before": 0.0, "after": 0.0}
for i, name in enumerate(names):
    for j, dx in enumerate((.125, .1, .08, .0625)):
        order = ["before", "after"] if (i+j) % 2 == 0 else ["after", "before"]
        pair = {"name": name, "dxM": dx, "first": order[0]}
        results = {}
        for label in order:
            start = perf_counter()
            results[label] = solve(jobs[label][i], dx, limit=30000)
            seconds = perf_counter() - start
            totals[label] += seconds
            pair[label] = seconds
        assert results["before"]["status"] == "completed"
        assert results["before"] == results["after"]
        pair["iterations"] = results["after"]["diagnostics"]["iterations"]
        pairs.append(pair)
print(json.dumps({"identicalFields": len(pairs), "totalSeconds": totals, "pairs": pairs}, indent=2))
