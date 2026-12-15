"""Bounded grid refinement for a verified CaseFit snapshot or the demo gallery."""
import argparse
import math
from pathlib import Path
import subprocess

import numpy as np

from runner import load_snapshots, run_snapshot, write_result

HERE = Path(__file__).resolve().parent
DEFAULT = (.125, .1, .08, .0625, .05)
LIMITS = dict(deltaShare=.01, relativePeak=.05, relativeMean=.03, relativeVelocity=.10)


def overlaps(n, dx, m, dy):
    """Linear-size partition of two aligned axes, including non-nested grids."""
    if not math.isclose(n * dx, m * dy, abs_tol=2e-7):
        raise ValueError("Different mesh extents")
    edges = np.unique(np.concatenate((np.arange(n+1)*dx, np.arange(m+1)*dy)))
    lengths = np.diff(edges)
    mid = edges[:-1] + lengths / 2
    use = (lengths > 1e-12) & (mid < min(n*dx, m*dy))
    return (mid[use] / dx).astype(int), (mid[use] / dy).astype(int), lengths[use]


def relative_velocity_change(a, b):
    """Area-weighted relative L2 of piecewise constant velocities on common fluid."""
    x, u, width = overlaps(a["nx"], a["dxM"], b["nx"], b["dxM"])
    y, v, height = overlaps(a["ny"], a["dxM"], b["ny"], b["dxM"])
    i = y[:, None]*a["nx"] + x
    j = v[:, None]*b["nx"] + u
    area = height[:, None] * width
    area[np.asarray(a["solid"])[i] | np.asarray(b["solid"])[j]] = 0
    error = reference = 0.
    for key in ("uMs", "vMs"):
        coarse, fine = np.asarray(a[key])[i], np.asarray(b[key])[j]
        error += np.sum(area * (fine-coarse)**2)
        reference += np.sum(area * fine**2)
    if not reference > 0:
        raise ValueError("No resolved velocity on common fluid")
    return float(math.sqrt(error/reference))


def refine(spec, spacings=DEFAULT, limit=30000, min_levels=3):
    if (not 3 <= min_levels <= len(spacings) <= 8 or
            any(not math.isfinite(dx) or dx <= 0 for dx in spacings) or
            any(x <= y for x, y in zip(spacings, spacings[1:]))):
        raise ValueError("Use 3–8 strictly decreasing positive mesh spacings")
    grids = [(round(spec["widthM"]/dx), round(spec["heightM"]/dx)) for dx in spacings]
    if any(c <= a or d <= b for (a, b), (c, d) in zip(grids, grids[1:])):
        raise ValueError("Each level must use a distinct, finer lattice on both axes")
    levels = []
    report = dict(snapshotId=spec["snapshotId"], solver="D2Q9-BGK-2", levels=levels,
                  limits=LIMITS, reason=None, requested=list(spacings), minLevels=min_levels)
    previous = None
    consecutive = 0
    area = sum(b["widthM"]*b["depthM"] for b in spec["obstacles"])
    for dx in spacings:
        try:
            field = run_snapshot(spec, dx, limit)
            if field["status"] != "completed":
                raise ValueError("Iteration or flux criteria missed")
            d = field["diagnostics"]
            outlet = d["northKgPerSM"] + d["eastKgPerSM"]
            level = dict(dxM=dx, cells=field["nx"]*field["ny"], iterations=d["iterations"],
                         share=d["northKgPerSM"]/outlet, mean=d["meanSpeedMs"],
                         peak=d["peakSpeedMs"], solidM2=sum(field["solid"])*dx**2,
                         maxObstacleAreaError=d["maxObstacleAreaError"],
                         maxCentroidErrorM=d["maxCentroidErrorM"],
                         massError=d["relativeFluxError"], supplyError=d["relativeInletError"])
            if previous is not None:
                last = levels[-1]
                level.update(deltaShare=abs(last["share"]-level["share"]),
                             relativeMean=abs(last["mean"]/level["mean"]-1),
                             relativePeak=abs(last["peak"]/level["peak"]-1),
                             relativeVelocity=relative_velocity_change(previous, field))
                stable = all(level[k] < bound for k, bound in LIMITS.items())
                consecutive = consecutive+1 if stable else 0
            levels.append(level)
            # A stable split alone cannot qualify an unresolved obstacle.
            if (len(levels) >= min_levels and consecutive >= 2 and
                    level["maxObstacleAreaError"] <= .03 + 1e-10 and
                    level["maxCentroidErrorM"] <= dx/math.sqrt(2) + 1e-10 and
                    abs(level["solidM2"]-area) <= .03*area + 1e-10):
                field.pop("seconds", None)
                field["refinement"] = report
                return field
            previous = field
        except (ValueError, OverflowError) as exc:
            report["reason"] = f"Grid {dx:g} m: {exc}"
            break
    if report["reason"] is None:
        report["reason"] = ("Need two stable transitions, 3% area agreement per obstacle "
                            "and centroid errors within half a cell diagonal")
    return dict(status="mesh_unresolved", snapshotId=spec["snapshotId"], refinement=report)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", nargs="?", type=Path)
    p.add_argument("output", nargs="?", type=Path)
    p.add_argument("--gallery", action="store_true")
    p.add_argument("--spacings", nargs="+", type=float, default=DEFAULT)
    p.add_argument("--iterations", type=int, default=30000)
    args = p.parse_args()
    if args.gallery:
        if args.input or args.output or tuple(args.spacings) != DEFAULT:
            p.error("Gallery uses its own inputs, report path and grid sequence")
        subprocess.run(["node", HERE/"export.mjs"], check=True)
        paths = [HERE/"runs"/(name+".json") for name in ("A-open","B-open","A-closed","B-closed")]
    else:
        if not args.input or not args.output or args.input.resolve() == args.output.resolve():
            p.error("Specify separate input and output files")
        paths = [args.input]
    reports = {}
    for path, spec in zip(paths, load_snapshots(paths), strict=True):
        result = refine(spec, args.spacings, args.iterations, 4 if args.gallery else 3)
        reports[path.stem] = result["refinement"]
        dest = path.with_stem(path.stem+"-refined") if args.gallery else args.output
        write_result(dest, result)
        print(path.stem, result["status"], reports[path.stem]["reason"])
    if args.gallery:
        write_result(HERE.parents[1]/"app/ui/src/mesh-study.json", reports)
    if any(r["reason"] for r in reports.values()):
        raise SystemExit("Mesh sensitivity unresolved. Use the independent room model.")


if __name__ == "__main__":
    main()
