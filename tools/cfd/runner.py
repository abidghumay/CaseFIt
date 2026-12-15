"""Offline isothermal D2Q9 comparison. SI files at the boundary, lattice units inside."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import tempfile
import time

import numpy as np
from numba import get_num_threads, njit, prange, set_num_threads

# Cartesian coordinates. Row zero is the southern edge.
CX = np.array([0, 1, 0, -1, 0, 1, -1, -1, 1])
CY = np.array([0, 0, 1, 0, -1, 1, 1, -1, -1])
BACK = np.array([0, 3, 4, 1, 2, 7, 8, 5, 6])
W = np.array([4 / 9] + [1 / 9] * 4 + [1 / 36] * 4)


def streaming_links(solid):
    """Precompute flat destinations for the static mesh, including bounce-back."""
    h, w = solid.shape
    y, x = np.nonzero(~solid)
    cells = (y*w + x).astype(np.int32)
    links = np.empty((cells.size, 9), dtype=np.int32)
    for i in range(9):
        xx, yy = x + CX[i], y + CY[i]
        valid = (xx >= 0) & (xx < w) & (yy >= 0) & (yy < h)
        valid[valid] = ~solid[yy[valid], xx[valid]]
        links[:, i] = np.where(valid, (yy*w+xx)*9+i, cells*9+BACK[i])
    # Each fluid population has exactly one writer, even at a reflected
    # link. This makes the parallel scatter safe without atomic updates.
    return cells, links


@njit(inline="always")
def collide(a, omega, weight, rho, base, cu):
    return a + omega*(weight*rho*(base + cu + .5*cu*cu) - a)


@njit(cache=True, parallel=True)
def advance(f, out, cells, links, inlet, east, north, omega, steps, channel):
    """Zou-He reconstruction with prescribed inlet momentum and pressure exits."""
    h, w = f.shape[:2]
    # Missing links were first reflected. Their net change after the
    # boundary update is exactly the mass added to (or removed from) the grid.
    incoming = right = top = 0.
    for _ in range(steps):
        src = f.reshape(h*w*9)
        dst = out.reshape(h*w*9)
        bad = 0
        for k in prange(cells.size):
            b = cells[k]*9
            rho = src[b+0]+src[b+1]+src[b+2]+src[b+3]+src[b+4]+src[b+5]+src[b+6]+src[b+7]+src[b+8]
            if not 0.8 < rho < 1.2:
                bad += 1
                continue
            u = (src[b+1]-src[b+3]+src[b+5]-src[b+6]-src[b+7]+src[b+8])/rho
            v = (src[b+2]-src[b+4]+src[b+5]+src[b+6]-src[b+7]-src[b+8])/rho
            base = 1. - 1.5 * (u*u + v*v)
            # Same D2Q9 order as CX/CY. Constant directions avoid branches
            # and per-link bounds checks inside every collision.
            dst[links[k, 0]] = collide(src[b+0], omega, W[0], rho, base, 0.)
            dst[links[k, 1]] = collide(src[b+1], omega, W[1], rho, base, 3*u)
            dst[links[k, 2]] = collide(src[b+2], omega, W[2], rho, base, 3*v)
            dst[links[k, 3]] = collide(src[b+3], omega, W[3], rho, base, -3*u)
            dst[links[k, 4]] = collide(src[b+4], omega, W[4], rho, base, -3*v)
            dst[links[k, 5]] = collide(src[b+5], omega, W[5], rho, base, 3*(u+v))
            dst[links[k, 6]] = collide(src[b+6], omega, W[6], rho, base, 3*(-u+v))
            dst[links[k, 7]] = collide(src[b+7], omega, W[7], rho, base, 3*(-u-v))
            dst[links[k, 8]] = collide(src[b+8], omega, W[8], rho, base, 3*(u-v))
        if bad:
            raise ValueError("Unstable lattice density")
        for y in range(h):
            if inlet[y] > 0:
                a = out[y, 0]
                before = a[1]+a[5]+a[8]
                # The case input prescribes mass flux, so impose rho*u directly.
                # Only the channel benchmark prescribes a velocity profile.
                m = inlet[y]
                if channel:
                    m = (a[0]+a[2]+a[4]+2*(a[3]+a[6]+a[7]))*m/(1-m)
                a[1] = a[3]+2*m/3
                a[5] = a[7]+(a[4]-a[2])/2+m/6
                a[8] = a[6]+(a[2]-a[4])/2+m/6
                incoming += a[1]+a[5]+a[8]-before
            if east[y]:
                a = out[y, -1]
                before = a[3]+a[6]+a[7]
                m = a[0]+a[2]+a[4]+2*(a[1]+a[5]+a[8])-1.
                # The covered fraction retains its reflected populations.
                g = east[y]
                a[3] += g*(a[1]-2*m/3-a[3])
                a[6] += g*(a[8]+(a[4]-a[2])/2-m/6-a[6])
                a[7] += g*(a[5]+(a[2]-a[4])/2-m/6-a[7])
                right += before-(a[3]+a[6]+a[7])
        for x in range(w):
            if north[x]:
                a = out[-1, x]
                before = a[4]+a[7]+a[8]
                m = a[0]+a[1]+a[3]+2*(a[2]+a[5]+a[6])-1.
                g = north[x]
                a[4] += g*(a[2]-2*m/3-a[4])
                a[7] += g*(a[5]+(a[1]-a[3])/2-m/6-a[7])
                a[8] += g*(a[6]+(a[3]-a[1])/2-m/6-a[8])
                top += before-(a[4]+a[7]+a[8])
        f, out = out, f
    return incoming/steps, right/steps, top/steps


def solve(spec, dx, limit=20000, channel=False):
    width, height = spec["widthM"], spec["heightM"]
    if not all(math.isfinite(v) and v > 0 for v in
               [dx, width, height, spec["speedMs"], spec["effectiveViscosityM2S"]]):
        raise ValueError("Expected positive finite geometry and flow parameters")
    w, h = round(width/dx), round(height/dx)
    if min(w, h) < 8 or w*h > 50000 or max(abs(width-w*dx), abs(height-h*dx)) > 1e-7:
        raise ValueError("Use an aligned rectangular mesh with 8–50000 cells and >=8 per axis")
    if not 200 <= limit <= 100000:
        raise ValueError("Iteration budget out of range")
    scale = spec["speedMs"] / .045
    tau = .5 + 3 * spec["effectiveViscosityM2S"] / (dx*scale)
    if not .52 <= tau <= 1.95:
        raise ValueError("Unsupported relaxation time; check mesh and flow scaling")
    x, y = (np.arange(w)+.5)*dx, (np.arange(h)+.5)*dx
    xx, yy = np.meshgrid(x, y)
    solid = np.zeros((h, w), dtype=np.bool_)
    max_area_error = max_centroid_error = 0.
    if len(spec["obstacles"]) > 512:
        raise ValueError("Too many CFD obstacles")
    for b in spec["obstacles"]:
        # Reduce to the first quadrant. Snap ties consistently at
        # opposing edges so a grid-aligned n-cell span covers exactly n cells.
        deg = b["rotationDeg"] % 180
        bw, bd = b["widthM"], b["depthM"]
        if deg >= 90:
            deg, bw, bd = deg-90, bd, bw
        angle = math.radians(deg)
        c, s = math.cos(angle), math.sin(angle)
        px, py = xx-b["xM"], yy-b["yM"]
        u, v = c*px+s*py, c*py-s*px
        eps = 1e-9 * dx
        mask = ((u >= -bw/2-eps) & (u < bw/2-eps) &
                (v >= -bd/2-eps) & (v < bd/2-eps))
        if (not mask.any() or np.any(mask & solid) or mask[:, [0,-1]].any()
                or mask[[0,-1], :].any()):
            raise ValueError("Overlapping, unresolved or boundary-touching obstacle")
        solid |= mask
        max_area_error = max(max_area_error, abs(mask.sum()*dx**2/(bw*bd)-1))
        max_centroid_error = max(max_centroid_error, math.hypot(px[mask].mean(), py[mask].mean()))

    def opening(axis, obj):
        centre, span = obj["centreM"], obj["widthM"]
        if not math.isfinite(centre) or not math.isfinite(span) or span < 2*dx-1e-10:
            raise ValueError("Unresolved opening")
        # Fraction of each boundary face inside the physical interval.
        lo = np.maximum(axis-dx/2, centre-span/2)
        hi = np.minimum(axis+dx/2, centre+span/2)
        fraction = np.clip((hi-lo)/dx, 0., 1.)
        fraction[fraction < 1e-10] = 0.
        fraction[fraction > 1-1e-10] = 1.
        if fraction[0] or fraction[-1] or not math.isclose(fraction.sum()*dx, span):
            raise ValueError("Opening too small or touches a corner")
        return fraction

    if channel:
        inlet = .045*4*y*(height-y)/height**2
        east = np.ones(h)
    else:
        inlet = .045 * opening(y, spec["west"])
        east = opening(y, spec["east"])
    north = opening(x, spec["north"]) if spec.get("north") else np.zeros(w)
    target = None if channel else .045 * spec["west"]["widthM"] / dx
    gain = 1.
    cells, links = streaming_links(solid)
    f = np.broadcast_to(W, (h, w, 9)).copy()
    out = f.copy()
    old = np.zeros((h, w, 2))
    converged = False
    for iterations in range(200, limit+1, 200):
        # Even-sized batches return to the original buffer.
        old_mass = float(f.sum())
        # Respect a smaller caller budget and restore the thread mask even
        # when Numba raises. Small grids do not amortize thread barriers.
        previous = get_num_threads()
        try:
            set_num_threads(min(previous, 4 if cells.size >= 4096 else 1))
            incoming, right, top = advance(f, out, cells, links, inlet*gain, east, north, 1/tau, 200, channel)
        finally:
            set_num_threads(previous)
        rho = f.sum(axis=2)
        mx, my = f @ CX.astype(float), f @ CY.astype(float)
        velocity = np.stack((mx, my), axis=-1) / rho[:, :, None]
        peak = float(np.max(np.hypot(velocity[:,:,0], velocity[:,:,1])))
        if not np.isfinite(peak) or peak > .16:
            raise ValueError("Flow outside supported low-speed regime")
        change = float(np.sqrt(np.sum((velocity-old)**2)/np.sum(velocity**2)))
        old = velocity
        storage = (float(f.sum())-old_mass)/200
        if incoming <= 0 or abs(storage-(incoming-right-top))>1e-9:
            raise ValueError("Boundary transport does not explain stored mass change")
        defect = abs(incoming-right-top)/incoming
        supply_error = 0. if channel else abs(incoming-target)/target
        if change < 2e-4 and defect < .005 and supply_error < 1e-4:
            converged = True
            break
        if not channel and iterations+200 <= limit:
            # At port edges, diagonal streaming makes actual transfer differ
            # from node momentum. Correct the whole profile between batches.
            gain += .5 * (target-incoming)/target
            if not .8 < gain < 1.2:
                raise ValueError("Inlet requires excessive correction. Refine the mesh.")
    # Integrals per metre of represented depth. No implicit full-room extrusion.
    def flux(q):
        return float(q * scale * dx * 1.2)
    summary = dict(iterations=iterations, relativeChange=change, relativeFluxError=defect,
                   maxObstacleAreaError=float(max_area_error), maxCentroidErrorM=max_centroid_error,
                   inletKgPerSM=flux(incoming), eastKgPerSM=flux(right), northKgPerSM=flux(top),
                   peakSpeedMs=peak*scale, relaxationTime=tau,
                   meanSpeedMs=float(np.hypot(velocity[:,:,0], velocity[:,:,1])[~solid].mean()*scale))
    if not channel:
        summary.update(targetInletKgPerSM=flux(target), relativeInletError=supply_error, inletGain=gain,
                       westWidthM=float(inlet.sum()*dx/.045), eastWidthM=float(east.sum()*dx),
                       northWidthM=float(north.sum()*dx))
    if channel:
        u = velocity[:,w//2,0]
        summary["profileError"] = float(np.linalg.norm(u-inlet)/np.linalg.norm(inlet))
    return dict(status="completed" if converged else "not_converged",
                nx=w, ny=h, dxM=dx, diagnostics=summary,
                uMs=(velocity[:,:,0]*scale).round(6).ravel().tolist(),
                vMs=(velocity[:,:,1]*scale).round(6).ravel().tolist(),
                pressurePa=((rho-1.)*1.2*scale**2/3).round(7).ravel().tolist(),
                solid=solid.ravel().tolist())


def load_snapshots(paths):
    batch = []
    for path in paths:
        with path.open("rb") as source:
            raw = source.read(262145)
        if len(raw) > 262144:
            raise ValueError("CFD snapshot exceeds 256 KiB")
        batch.append(json.loads(raw.decode("utf-8-sig")))
    verified = subprocess.run(
        ["node", Path(__file__).with_name("verify.mjs")],
        input=json.dumps(batch, allow_nan=False).encode(), stdout=subprocess.PIPE, check=True,
    )
    return json.loads(verified.stdout)


def run_snapshot(spec, dx, limit):
    start = time.perf_counter()
    result = solve(spec, dx, limit)
    result.update(snapshotId=spec["snapshotId"], solver="D2Q9-BGK-2", seconds=time.perf_counter()-start)
    print(result["status"], result["diagnostics"], result["seconds"], "seconds")
    return result


def write_result(path, result):
    payload = json.dumps(result, allow_nan=False, separators=(",", ":")) + "\n"
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as dest:
        tmp = Path(dest.name)
    try:
        tmp.write_bytes(payload.encode())
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path, nargs="?")
    p.add_argument("output", type=Path, nargs="?")
    p.add_argument("--channel", action="store_true")
    p.add_argument("--dx", type=float, default=.125)
    p.add_argument("--iterations", type=int, default=20000)
    args = p.parse_args()
    if args.channel:
        trial = solve(dict(widthM=8, heightM=2, obstacles=[], speedMs=.08,
                           effectiveViscosityM2S=.02), args.dx, args.iterations, True)
        print(trial["status"], trial["diagnostics"])
        if trial["status"] != "completed" or trial["diagnostics"]["profileError"] > .02:
            raise SystemExit("Channel check failed")
        return
    if not args.input or not args.output or args.input.resolve()==args.output.resolve():
        p.error("Specify distinct input and output files")
    try:
        spec, = load_snapshots([args.input])
        result = run_snapshot(spec, args.dx, args.iterations)
    except (ValueError, subprocess.CalledProcessError, OverflowError, RecursionError) as error:
        p.error(str(error))
    write_result(args.output, result)
    if result["status"] != "completed":
        raise SystemExit("Convergence limits missed. Use multizone results.")


if __name__ == "__main__":
    main()
