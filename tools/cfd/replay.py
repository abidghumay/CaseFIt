"""After building the physics workspace, regenerate the synthetic gallery fields."""
from pathlib import Path
import json
import subprocess
import sys

here = Path(__file__).resolve().parent
dest = here.parents[1] / "app/ui/public/airflow"
dest.mkdir(parents=True,exist_ok=True)
subprocess.run(["node",here/"export.mjs"],check=True)
for name in ("A-open","B-open","A-closed","B-closed"):
    snapshot = here / "runs" / (name+".json")
    output = here / "runs" / (name+"-field.json")
    subprocess.run([sys.executable,here/"runner.py",snapshot,output,"--iterations","30000"],check=True)
    result = json.loads(output.read_text())
    assert result["snapshotId"] == json.loads(snapshot.read_text())["snapshotId"]
    # Keep the shipped example reproducible across computers.
    result.pop("seconds")
    (dest / snapshot.name).write_text(json.dumps(result,separators=(",",":"))+"\n",encoding="utf8")
