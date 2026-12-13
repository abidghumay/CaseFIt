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
  const edges: Flow[] = m.faces.map((f) => ({ from: f.a, to: f.b, kgS: 0 }));
  function distribute(imbalance: number[], flows: Flow[], used: number) {
    if (maxAbs(imbalance) <= tolerance) return used; // No internal correction needed.
    let reuse = stats.distributionSolves > 0;
    // Compare with the last *solve*, never with the last hit (prevents cumulative drift).
    for (let i = 0; reuse && i < imbalance.length; i++) {
      if (Math.abs(imbalance[i]! - lastSupply[i]!) > pressureResidualTarget) reuse = false;
    }
    if (reuse) {
      stats.distributionReuses++;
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
        const edge = edges[i]!;
        edge.from = f > 0 ? a : b;
        edge.to = f > 0 ? b : a;
        edge.kgS = Math.abs(f);
      }
    }
    for (const edge of edges) {
      flows[used++] = edge;
      imbalance[edge.from]! -= edge.kgS;
      imbalance[edge.to]! += edge.kgS;
    }
    return used;
  }
  return { distribute, stats };
}

// All working storage is owned by one simulation. The returned flow and exchange
// lists are live buffers: callers retaining a snapshot must copy it before the next step.
export function createAirflow(m: PhysicsModel) {
  const { distribute, stats } = makeDistribution(m);
  const roomIndex = new Map(m.zones.map((z, i) => [z.zoneId, i]));
  const exterior = m.zones.length;
  const cellRoom = m.cells.map((c) => roomIndex.get(c.zoneId)!);
  const volume = m.zones.map(() => 0);
  m.cells.forEach((c, i) => {
    volume[cellRoom[i]!]! += c.airVolumeM3;
  });
  const net = m.zones.map(() => 0),
    mean = net.slice(),
    p = net.slice();
  const parent = Array.from({ length: exterior + 1 }, (_, i) => i);
  const groupBalance = net.slice();
  const residual = m.cells.map(() => 0);
  const flows: Flow[] = m.vents.map((v) => ({
    from: v.direction === 'supply' ? -1 : v.cell,
    to: v.direction === 'supply' ? v.cell : -1,
    kgS: 0,
    tempK: v.supplyTempK,
    w: v.supplyHumidityRatio,
  }));
  // Overwrite the occupied prefix in place. Truncating to the vents first
  // would repeatedly discard capacity when most edges stay active.
  let used = m.vents.length;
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
      edge: { from: 0, to: 0, kgS: 0 },
    })),
    k: 0,
  }));
  const err = net.slice(),
    trial = net.slice(),
    delta = net.slice();
  const matrix = exterior <= 100 && openings.length ? p.map(() => net.slice()) : [];

  function root(i: number): number {
    return parent[i] === i ? i : (parent[i] = root(parent[i]!));
  }

  // Evaluate the smoothed orifice law. Trials write only scratch residuals.
  function evaluate(pressures: number[], jacobian: boolean, publish = false) {
    for (let i = 0; i < exterior; i++) {
      err[i] = net[i]!;
      if (jacobian) matrix[i]!.fill(0);
    }
    for (const { a, b, k, o, e, strips } of openings) {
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
        if (publish) {
          if (q >= 0) e.inKgS += q;
          else e.outKgS -= q;
          residual[o.cell]! += q;
          if (o.other >= 0) residual[o.other]! -= q;
          strip.edge.from = q >= 0 ? o.other : o.cell;
          strip.edge.to = q >= 0 ? o.cell : o.other;
          strip.edge.kgS = Math.abs(q);
          flows[used++] = strip.edge;
        }
      }
    }
    return maxAbs(err);
  }

  function solvePressure() {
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
    exchanges: exchanges.map((e) => ({ ...e })),
    pressurePa: p.slice(),
    maxResidual: 0,
  };
  function airflow(t: number, temp: Float64Array, weather?: Weather) {
    used = m.vents.length;
    residual.fill(0);
    net.fill(0);
    mean.fill(0);
    if (openings.length) {
      for (let i = 0; i < m.cells.length; i++) mean[cellRoom[i]!]! += temp[i]! * m.cells[i]!.airVolumeM3;
      for (let i = 0; i < exterior; i++) mean[i]! /= volume[i]!;
    }
    for (let i = 0; i < m.vents.length; i++) {
      const v = m.vents[i]!;
      const kgS = v.kgDryPerS * level(v.schedule, t);
      flows[i]!.kgS = kgS;
      const signed = v.direction === 'supply' ? kgS : -kgS;
      residual[v.cell]! += signed;
      net[cellRoom[v.cell]!]! += signed;
    }
    for (let i = 0; i <= exterior; i++) parent[i] = i;
    let active = false,
      topologyChanged = false;
    for (const port of openings) {
      const { a, b, o, e, strips } = port;
      const open = o.openFraction * level(o.schedule, t);
      const area = o.widthM * o.heightM * open + o.leakageAreaM2 * (1 - open);
      e.inKgS = 0;
      e.outKgS = 0;
      const wasOpen = port.k > 0;
      const isOpen = area > 0;
      if (wasOpen !== isOpen) topologyChanged = true;
      port.k = o.discharge * area * 0.5 * Math.sqrt(2 * RHO);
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
      const stack = (9.81 * RHO * ((mean[b] ?? weather!.outdoorTempK) - mean[a]!)) / 293.15;
      for (const strip of strips) strip.bias = wind + stack * strip.height;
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
    if (active) {
      if (exterior > 100) throw new Unsupported('Pressure solve limited to 100 rooms');
      if (!solvePressure()) {
        p.fill(0);
        if (!solvePressure()) throw new Unsupported('Pressure solve failed to balance');
      }
      if (!(evaluate(p, false, true) <= 1e-8)) throw new Unsupported('Pressure solve failed to balance');
    }
    flows.length = distribute(residual, flows, used);
    result.maxResidual = maxAbs(residual);
    if (!(result.maxResidual <= tolerance)) throw new Unsupported('Cell airflow imbalance');
    for (let i = 0; i < exchanges.length; i++) {
      result.exchanges[i]!.inKgS = exchanges[i]!.inKgS;
      result.exchanges[i]!.outKgS = exchanges[i]!.outKgS;
    }
    for (let i = 0; i < exterior; i++) result.pressurePa[i] = p[i]!;
    return result;
  }
  return { airflow, stats };
}
