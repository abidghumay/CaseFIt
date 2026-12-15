"""After building the physics workspace, regenerate the synthetic gallery fields."""
from pathlib import Path
import hashlib
import subprocess
from runner import load_snapshots, run_snapshot, write_result

here = Path(__file__).resolve().parent
dest = here.parents[1] / "app/ui/public/airflow"
dest.mkdir(parents=True,exist_ok=True)
subprocess.run(["node",here/"export.mjs"],check=True)
names = ("A-open", "B-open", "A-closed", "B-closed")
paths = [here / "runs" / (name + ".json") for name in names]
fields = []
for spec in load_snapshots(paths):
    # This spacing represents both gallery footprints and all ports exactly.
    result = run_snapshot(spec, .1, 30000)
    if result["status"] != "completed":
        raise SystemExit("Replay did not converge. No gallery fields published.")
    fields.append(result)

# All four must converge before replacing any saved field.
manifest = {}
for path, result in zip(paths, fields, strict=True):
    write_result(path.with_stem(path.stem + "-field"), result)
    # Keep the shipped example reproducible across computers.
    result.pop("seconds")
    write_result(dest / path.name, result)
    manifest[path.stem] = hashlib.sha256((dest / path.name).read_bytes().strip()).hexdigest()
# Bundle these pins with trusted application code, separately from fetched data.
write_result(here.parents[1] / "app/ui/src/airflow-pins.json", manifest)
