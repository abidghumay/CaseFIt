import type { PhysicsModel } from './compiler.js';
import { level, type Scenario } from './inputs.js';

export const RHO = 1.2; // reference dry air kg/m³, Boussinesq approximation
export const CP = 1006;
export type Weather = Scenario['weather'][number];
export type Flow = { from: number; to: number; kgS: number; tempK?: number; w?: number };
export type Exchange = { id: string; inKgS: number; outKgS: number };
export class Unsupported extends Error {}
const tolerance = 1e-7;
// Keep solver noise and reuse error far below the final dry-air balance check (kg/s).
const pressureResidualTarget = 1e-13;
function maxAbs(r: number[]) {
  let max = 0;
  for (let i = 0; i < r.length; i++) max = Math.max(max, Math.abs(r[i]!));
  return max;
}
function dot(u: Float64Array, v: Float64Array) {
  let sum = 0;
  for (let i = 0; i < u.length; i++) sum += u[i]! * v[i]!;
  return sum;
}

// Small room-level Newton system. Ground one node per sealed component.
function solve(A: number[][], b: number[]) {
  for (let i = 0; i < b.length; i++) {
    const pivot = A[i]![i]!;
    if (!(pivot > 1e-14)) throw new Unsupported('Unresolved pressure network');
    for (let j = i + 1; j < b.length; j++) {
      const k = A[j]![i]! / pivot;
      for (let h = i; h < b.length; h++) A[j]![h]! -= k * A[i]![h]!;
      b[j]! -= k * b[i]!;
    }
  }
  for (let i = b.length - 1; i >= 0; i--) {
    for (let j = i + 1; j < b.length; j++) b[i]! -= A[i]![j]! * b[j]!;
    b[i]! /= A[i]![i]!;
  }
  return b;
}

// Distribute net room flows over open faces using a graph Laplacian.
// This minimum-resistance closure is a transport approximation, not a velocity field.
function makeDistribution(m: PhysicsModel) {
  // Only the cell-to-cell correction depends solely on the net source vector.
  // A window can exchange different amounts in both directions even at zero net flow.
  const stats = { distributionSolves: 0, distributionReuses: 0 };
  const lastSupply = new Float64Array(m.cells.length);
  const x = new Float64Array(lastSupply.length),
    r = new Float64Array(x.length),
    d = new Float64Array(x.length),
    y = new Float64Array(x.length);
  // Face transport is dense and internal. Keep it separate from the few
  // supplies and openings so a reuse does not rebuild a list of flow objects.
  const from = new Uint32Array(m.faces.length),
    to = new Uint32Array(m.faces.length);
  const kgS = new Float64Array(m.faces.length);
  const faces = { from, to, kgS, count: 0 };
  // Only cells on vents and either side of an opening can change source.
  // On reuse the other cells have exactly the residual of the last solve.
  const boundary = new Uint8Array(m.cells.length);
  for (const v of m.vents) for (const p of v.ports) boundary[p.cell] = 1;
  for (const o of m.openings)
    for (const p of o.paths) {
      boundary[p.cell] = 1;
      if (p.other >= 0) boundary[p.other] = 1;
    }
  const ports = Int32Array.from(boundary.keys()).filter((i) => boundary[i]);
  const touching = Int32Array.from(m.faces.keys()).filter((i) => {
    const { a, b } = m.faces[i]!;
    return boundary[a] || boundary[b];
  });
  let interiorMax = 0;
  function distribute(imbalance: Float64Array) {
    let largest = 0,
      reuse = stats.distributionSolves > 0;
    // Compare with the last *solve*, never with the last hit (prevents cumulative drift).
    for (let j = 0; j < ports.length; j++) {
      const i = ports[j]!;
      largest = Math.max(largest, Math.abs(imbalance[i]!));
      if (Math.abs(imbalance[i]! - lastSupply[i]!) > pressureResidualTarget) reuse = false;
    }
    if (largest <= tolerance) {
      faces.count = 0;
      return largest;
    }
    faces.count = kgS.length;
    if (reuse) {
      stats.distributionReuses++;
      // Replay incident flows in the original order, including roundoff.
      for (let j = 0; j < touching.length; j++) {
        const i = touching[j]!;
        imbalance[from[i]!]! -= kgS[i]!;
        imbalance[to[i]!]! += kgS[i]!;
      }
    } else {
      stats.distributionSolves++;
      lastSupply.set(imbalance);
      x.fill(0);
      r.set(imbalance);
      d.set(imbalance);
      let rr = dot(r, r);
      for (let k = 0; k < 2 * x.length && rr > 1e-16; k++) {
        y.fill(0);
        for (const { a, b, areaM2: g } of m.faces) {
          const f = g * (d[a]! - d[b]!);
          y[a]! += f;
          y[b]! -= f;
        }
        const denom = dot(d, y);
        if (denom <= 1e-18) break;
        const alpha = rr / denom;
        for (let i = 0; i < x.length; i++) {
          x[i]! += alpha * d[i]!;
          r[i]! -= alpha * y[i]!;
        }
        const next = dot(r, r);
        const beta = next / rr;
        for (let i = 0; i < x.length; i++) d[i] = r[i]! + beta * d[i]!;
        rr = next;
      }
      for (let i = 0; i < m.faces.length; i++) {
        const { a, b, areaM2 } = m.faces[i]!;
        const f = areaM2 * (x[a]! - x[b]!);
        from[i] = f > 0 ? a : b;
        to[i] = f > 0 ? b : a;
        kgS[i] = Math.abs(f);
        imbalance[from[i]!]! -= kgS[i]!;
        imbalance[to[i]!]! += kgS[i]!;
      }
      interiorMax = 0;
      for (let i = 0; i < imbalance.length; i++)
        if (!boundary[i]) interiorMax = Math.max(interiorMax, Math.abs(imbalance[i]!));
    }
    let maximum = interiorMax;
    for (let j = 0; j < ports.length; j++) maximum = Math.max(maximum, Math.abs(imbalance[ports[j]!]!));
    return maximum;
  }
  return { distribute, stats, faces };
}

export type Transport = { flows: Flow[]; faces: ReturnType<typeof makeDistribution>['faces'] };

// All working storage is owned by one simulation. The returned flow and exchange
// lists are live buffers: callers retaining a snapshot must copy it before the next step.
export function createAirflow(m: PhysicsModel) {
  const { distribute, stats, faces } = makeDistribution(m);
  const roomIndex = new Map(m.zones.map((z, i) => [z.zoneId, i]));
  const exterior = m.zones.length;
  const cellRoom = m.cells.map((c) => roomIndex.get(c.zoneId)!);
  const volumes = Float64Array.from(m.cells, (c) => c.airVolumeM3);
  const volume = m.zones.map(() => 0);
  m.cells.forEach((c, i) => {
    volume[cellRoom[i]!]! += c.airVolumeM3;
  });
  const net = m.zones.map(() => 0),
    mean = net.slice(),
    p = net.slice();
  const parent = Array.from({ length: exterior + 1 }, (_, i) => i);
  const groupBalance = net.slice();
  const residual = new Float64Array(m.cells.length);
  const ventResidual = new Float64Array(m.cells.length);
  const vents = m.vents.flatMap((v) =>
    v.ports.map(({ cell, weight }) => ({ ...v, cell, kgDryPerS: v.kgDryPerS * weight })),
  );
  const flows: Flow[] = vents.map((v) => ({
    from: v.direction === 'supply' ? -1 : v.cell,
    to: v.direction === 'supply' ? v.cell : -1,
    kgS: 0,
    tempK: v.supplyTempK,
    w: v.supplyHumidityRatio,
  }));
  const exchanges: Exchange[] = m.openings.map((o) => ({ id: o.id, inKgS: 0, outKgS: 0 }));
  const openings = m.openings.map((o, i) => ({
    o,
    a: roomIndex.get(o.zoneId)!,
    b: o.toZoneId ? roomIndex.get(o.toZoneId)! : exterior,
    e: exchanges[i]!,
    // Two heights support opposite flows through the same opening.
    strips: [0.25, 0.75].map((f) => ({
      height: o.sillM + f * o.heightM,
      bias: 0,
      q: 0,
      edges: o.paths.map((path) => {
        const edge = { from: 0, to: 0, kgS: 0 };
        flows.push(edge);
        return { ...path, edge };
      }),
    })),
    wind: 0,
    k: 0,
  }));
  const err = net.slice(),
    trial = net.slice(),
    delta = net.slice();
  const matrix = exterior <= 100 && openings.length ? p.map(() => net.slice()) : [];

  function root(i: number): number {
    return parent[i] === i ? i : (parent[i] = root(parent[i]!));
  }

  // Evaluate the smoothed orifice law into scratch residuals and strip fluxes.
  function evaluate(pressures: number[], jacobian: boolean) {
    for (let i = 0; i < exterior; i++) {
      err[i] = net[i]!;
      if (jacobian) matrix[i]!.fill(0);
    }
    for (const { a, b, k, strips } of openings) {
      if (k === 0) continue;
      for (const strip of strips) {
        const dp = strip.bias + (pressures[b] ?? 0) - pressures[a]!;
        const square = dp * dp + 1e-8;
        const scale = k / Math.sqrt(Math.sqrt(square)),
          q = scale * dp;
        err[a]! += q;
        if (b < exterior) err[b]! -= q;
        if (jacobian) {
          const g = scale * (1 - (0.5 * dp * dp) / square);
          matrix[a]![a]! += g;
          if (b < exterior) {
            matrix[b]![b]! += g;
            matrix[a]![b]! -= g;
            matrix[b]![a]! -= g;
          }
        }
        strip.q = q;
      }
    }
    return maxAbs(err);
  }

  function solvePressure() {
    // For a single room the Jacobian is scalar. Avoid building and
    // factorizing a matrix at every RK stage. Fall back to damped Newton
    // if the undamped update stops improving near a flow reversal.
    if (exterior === 1) {
      let pressure = p[0]!,
        previous = Infinity;
      for (let attempt = 0; attempt < 12; attempt++) {
        let imbalance = net[0]!,
          derivative = 0;
        for (let i = 0; i < openings.length; i++) {
          const { k, strips } = openings[i]!;
          if (!k) continue;
          for (let j = 0; j < strips.length; j++) {
            const dp = strips[j]!.bias - pressure;
            const square = dp * dp + 1e-8,
              scale = k / Math.sqrt(Math.sqrt(square));
            strips[j]!.q = scale * dp;
            imbalance += strips[j]!.q;
            derivative += scale * (1 - (0.5 * dp * dp) / square);
          }
        }
        const error = Math.abs(imbalance);
        if (error < pressureResidualTarget) {
          p[0] = pressure;
          return true;
        }
        if (!(error < previous && derivative > 1e-14)) break;
        previous = error;
        pressure += imbalance / derivative;
      }
    }
    for (let k = 0; k < 32; k++) {
      const norm = evaluate(p, true);
      if (norm < pressureResidualTarget) return true;
      for (let i = 0; i < exterior; i++) {
        if (root(i) === i && i !== root(exterior)) matrix[i]![i]! += 1;
        delta[i] = err[i]!;
      }
      solve(matrix, delta);
      let step = 1;
      while (true) {
        for (let i = 0; i < exterior; i++) trial[i] = p[i]! + step * delta[i]!;
        if (step <= 1e-6 || evaluate(trial, false) < norm) break;
        step *= 0.5;
      }
      for (let i = 0; i < exterior; i++) p[i] = trial[i]!;
    }
    return evaluate(p, false) <= 1e-8;
  }

  // Publish only a balanced solution. Failed schedule transitions must leave the
  // previous diagnostics intact even though the solver reuses its scratch space.
  const result = {
    flows,
    faces,
    exchanges: exchanges.map((e) => ({ ...e })),
    pressurePa: p.slice(),
    maxResidual: 0,
  };
  // Schedules, connected components and wind are constant between events.
  // Buoyancy, pressure and individual stream rates still depend on each RK state.
  let active = false,
    outsideK = 0;
  function prepare(t: number, weather?: Weather) {
    outsideK = weather?.outdoorTempK ?? 0;
    ventResidual.fill(0);
    net.fill(0);
    for (let i = 0; i < vents.length; i++) {
      const v = vents[i]!;
      const kgS = v.kgDryPerS * level(v.schedule, t);
      flows[i]!.kgS = kgS;
      const signed = v.direction === 'supply' ? kgS : -kgS;
      ventResidual[v.cell]! += signed;
      net[cellRoom[v.cell]!]! += signed;
    }
    for (let i = 0; i <= exterior; i++) parent[i] = i;
    active = false;
    let topologyChanged = false;
    for (const port of openings) {
      const { a, b, o, strips } = port;
      const open = o.openFraction * level(o.schedule, t);
      const area = o.widthM * o.heightM * open + o.leakageAreaM2 * (1 - open);
      const wasOpen = port.k > 0;
      const isOpen = area > 0;
      if (wasOpen !== isOpen) topologyChanged = true;
      port.k = o.discharge * area * 0.5 * Math.sqrt(2 * RHO);
      if (!port.k) {
        for (const strip of strips) for (const { edge } of strip.edges) edge.kgS = 0;
      }
      if (!area) continue;
      active = true;
      if (b === exterior && !weather) throw new Unsupported('Outdoor weather missing at ' + o.id);
      let wind = 0;
      if (b === exterior && weather!.windSpeedMs > 0) {
        if (!m.env.site || weather!.windFromDeg === undefined || o.windCoefficient === undefined)
          throw new Unsupported('Missing wind direction, exposure or north at ' + o.id);
        const angle = ((m.env.site.northDeg - weather!.windFromDeg - o.normalDeg) * Math.PI) / 180;
        const u = weather!.windSpeedMs * Math.cos(angle);
        wind = 0.5 * RHO * o.windCoefficient * u * Math.abs(u);
      }
      parent[root(a)] = root(b);
      port.wind = wind;
    }
    groupBalance.fill(0);
    for (let i = 0; i < exterior; i++) {
      const group = root(i);
      if (group !== root(exterior)) groupBalance[group]! += net[i]!;
    }
    for (let i = 0; i < exterior; i++)
      if (Math.abs(groupBalance[i]!) > tolerance)
        throw new Unsupported('Unbalanced supply and extract in sealed room group: ' + m.zones[i]!.zoneId);

    // Warm start from the preceding pressure solution only while paths stay connected.
    if (topologyChanged) p.fill(0);
    if (active && exterior > 100) throw new Unsupported('Pressure solve limited to 100 rooms');
  }
  function airflow(temp: Float64Array) {
    residual.set(ventResidual);
    if (active) {
      if (exterior === 1) {
        let sum = 0;
        for (let i = 0; i < volumes.length; i++) sum += temp[i]! * volumes[i]!;
        mean[0] = sum / volume[0]!;
      } else {
        mean.fill(0);
        for (let i = 0; i < volumes.length; i++) mean[cellRoom[i]!]! += temp[i]! * volumes[i]!;
        for (let i = 0; i < exterior; i++) mean[i]! /= volume[i]!;
      }
      for (let i = 0; i < openings.length; i++) {
        const { a, b, k, wind, strips } = openings[i]!;
        if (!k) continue;
        const stack = (9.81 * RHO * ((mean[b] ?? outsideK) - mean[a]!)) / 293.15;
        for (let j = 0; j < strips.length; j++) strips[j]!.bias = wind + stack * strips[j]!.height;
      }
      if (!solvePressure()) {
        p.fill(0);
        if (!solvePressure()) throw new Unsupported('Pressure solve failed to balance');
      }
    }
    // The converged evaluation already computed each orifice flux. Keep
    // trial fluxes private until the pressure residual has passed.
    for (let i = 0; i < openings.length; i++) {
      const { k, e, strips } = openings[i]!;
      e.inKgS = 0;
      e.outKgS = 0;
      if (!k) continue;
      for (let j = 0; j < strips.length; j++) {
        const { q, edges } = strips[j]!;
        if (q >= 0) e.inKgS += q;
        else e.outKgS -= q;
        for (let h = 0; h < edges.length; h++) {
          const { cell, other, weight, edge } = edges[h]!;
          residual[cell]! += q * weight;
          if (other >= 0) residual[other]! -= q * weight;
          edge.from = q >= 0 ? other : cell;
          edge.to = q >= 0 ? cell : other;
          edge.kgS = Math.abs(q) * weight;
        }
      }
    }
    result.maxResidual = distribute(residual);
    if (!(result.maxResidual <= tolerance)) throw new Unsupported('Cell airflow imbalance');
    for (let i = 0; i < exchanges.length; i++) {
      result.exchanges[i]!.inKgS = exchanges[i]!.inKgS;
      result.exchanges[i]!.outKgS = exchanges[i]!.outKgS;
    }
    for (let i = 0; i < exterior; i++) result.pressurePa[i] = p[i]!;
    return result;
  }
  return { prepare, airflow, stats, result };
}
