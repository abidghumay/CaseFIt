"""Independent CFD checks. Run replay.py first to refresh the example inputs."""
from pathlib import Path
import json
from runner import solve

base = Path(__file__).resolve().parent
channel = dict(widthM=8, heightM=2, obstacles=[], speedMs=.08,
               effectiveViscosityM2S=.02)
spec = json.loads((base / "runs/A-open.json").read_text())
splits = []
for step in [.125, .1]:
    result = solve(channel, step, channel=True)
    diagnostic = result["diagnostics"]
    print("Channel", step, diagnostic)
    assert result["status"] == "completed"
    assert diagnostic["profileError"] < .02
    field = solve(spec, step)
    assert field["status"] == "completed"
    flow = field["diagnostics"]
    print("Gallery", step, flow)
    splits.append(flow["northKgPerSM"]/(flow["northKgPerSM"]+flow["eastKgPerSM"]))
print("North outlet shares", splits)
assert abs(splits[0]-splits[1]) < .01
assert solve(spec, .125, limit=200)["status"] == "not_converged"
print("Channel, mesh comparison and deliberate non-convergence passed")
