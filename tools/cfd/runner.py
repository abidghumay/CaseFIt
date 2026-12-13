"""Offline isothermal D2Q9 comparison. SI files at the boundary, lattice units inside."""
import argparse
import json
import math
from pathlib import Path
import time

import numpy as np
from numba import njit

# Cartesian coordinates. Row zero is the southern edge.
CX = np.array([0, 1, 0, -1, 0, 1, -1, -1, 1])
CY = np.array([0, 0, 1, 0, -1, 1, 1, -1, -1])
BACK = np.array([0, 3, 4, 1, 2, 7, 8, 5, 6])
W = np.array([4 / 9] + [1 / 9] * 4 + [1 / 36] * 4)


@njit(cache=True)
def advance(f, out, solid, inlet, east, north, omega, steps):
    """BGK collision and link bounce-back. Zou-He west velocity and pressure exits."""
    h, w = solid.shape
    # Missing links were first reflected. Their net change after the
    # boundary update is exactly the mass added to (or removed from) the grid.
    incoming = right = top = 0.
    for _ in range(steps):
        for y in range(h):
            for x in range(w):
                if solid[y, x]:
                    continue
                a = f[y, x]
                rho = 0.
                u = 0.
                v = 0.
                for i in range(9):
                    rho += a[i]
                    u += CX[i] * a[i]
                    v += CY[i] * a[i]
                if not 0.8 < rho < 1.2:
                    raise ValueError("Unstable lattice density")
                u /= rho
                v /= rho
                base = 1. - 1.5 * (u*u + v*v)
                for i in range(9):
                    xx, yy = x + CX[i], y + CY[i]
                    cu = 3. * (CX[i]*u + CY[i]*v)
                    eq = W[i]*rho*(base + cu + .5*cu*cu)
                    post = a[i] + omega*(eq-a[i])
                    if 0 <= xx < w and 0 <= yy < h and not solid[yy, xx]:
                        out[yy, xx, i] = post
                    else:
                        out[y, x, BACK[i]] = post
        for y in range(h):
            if inlet[y] > 0:
                a = out[y, 0]
                before = a[1]+a[5]+a[8]
                u = inlet[y]
                m = (a[0]+a[2]+a[4]+2*(a[3]+a[6]+a[7]))*u/(1-u)
                a[1] = a[3]+2*m/3
                a[5] = a[7]+(a[4]-a[2])/2+m/6
                a[8] = a[6]+(a[2]-a[4])/2+m/6
                incoming += a[1]+a[5]+a[8]-before
            if east[y]:
                a = out[y, -1]
                before = a[3]+a[6]+a[7]
                m = a[0]+a[2]+a[4]+2*(a[1]+a[5]+a[8])-1.
                a[3] = a[1]-2*m/3
                a[6] = a[8]+(a[4]-a[2])/2-m/6
                a[7] = a[5]+(a[2]-a[4])/2-m/6
                right += before-(a[3]+a[6]+a[7])
        for x in range(w):
            if north[x]:
                a = out[-1, x]
                before = a[4]+a[7]+a[8]
                m = a[0]+a[1]+a[3]+2*(a[2]+a[5]+a[6])-1.
                a[4] = a[2]-2*m/3
                a[7] = a[5]+(a[1]-a[3])/2-m/6
                a[8] = a[6]+(a[3]-a[1])/2-m/6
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
    for b in spec["obstacles"]:
        angle = math.radians(b["rotationDeg"])
        c, s = math.cos(angle), math.sin(angle)
        px, py = xx-b["xM"], yy-b["yM"]
        mask = ((abs(c*px+s*py) < b["widthM"]/2) &
                (abs(c*py-s*px) < b["depthM"]/2))
        if (not mask.any() or np.any(mask & solid) or mask[:, [0,-1]].any()
                or mask[[0,-1], :].any()):
            raise ValueError("Overlapping, unresolved or boundary-touching obstacle")
        solid |= mask

    def opening(axis, obj):
        mask = abs(axis-obj["centreM"]) < obj["widthM"]/2 - 1e-10
        if mask.sum() < 2 or mask[0] or mask[-1]:
            raise ValueError("Opening too small or touches a corner")
        return mask

    if channel:
        inlet = .045*4*y*(height-y)/height**2
        east = np.ones(h, dtype=np.bool_)
    else:
        inlet = .045 * opening(y, spec["west"])
        east = opening(y, spec["east"])
    north = opening(x, spec["north"]) if spec.get("north") else np.zeros(w, dtype=np.bool_)
    f = np.broadcast_to(W, (h, w, 9)).copy()
    out = f.copy()
    old = np.zeros((h, w, 2))
    converged = False
    for iterations in range(200, limit+1, 200):
        # Even-sized batches return to the original buffer.
        old_mass = float(f.sum())
        incoming, right, top = advance(f, out, solid, inlet, east, north, 1/tau, 200)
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
        if change < 2e-4 and defect < .005:
            converged = True
            break
    # Integrals per metre of represented depth. No implicit full-room extrusion.
    def flux(q):
        return float(q * scale * dx * 1.2)
    summary = dict(iterations=iterations, relativeChange=change, relativeFluxError=defect,
                   inletKgPerSM=flux(incoming), eastKgPerSM=flux(right), northKgPerSM=flux(top),
                   peakSpeedMs=peak*scale, relaxationTime=tau,
                   meanSpeedMs=float(np.hypot(mx, my)[~solid].mean()*scale))
    if channel:
        u = velocity[:,w//2,0]
        summary["profileError"] = float(np.linalg.norm(u-inlet)/np.linalg.norm(inlet))
    return dict(status="completed" if converged else "not_converged",
                nx=w, ny=h, dxM=dx, diagnostics=summary,
                uMs=(velocity[:,:,0]*scale).round(6).ravel().tolist(),
                vMs=(velocity[:,:,1]*scale).round(6).ravel().tolist(),
                pressurePa=((rho-1.)*1.2*scale**2/3).round(7).ravel().tolist(),
                solid=solid.ravel().tolist())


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
    spec = json.loads(args.input.read_text(encoding="utf-8-sig"))
    if spec.get("schema") != "casefit.airflow.v1":
        p.error("Unknown snapshot version")
    start = time.perf_counter()
    result = solve(spec, args.dx, args.iterations)
    result.update(snapshotId=spec["snapshotId"], solver="D2Q9-BGK-1", seconds=time.perf_counter()-start)
    print(result["status"], result["diagnostics"], result["seconds"], "seconds")
    args.output.write_text(json.dumps(result, allow_nan=False, separators=(",",":")), encoding="utf-8")
    if result["status"] != "completed":
        raise SystemExit("Convergence limits missed. Use multizone results.")


if __name__ == "__main__":
    main()
