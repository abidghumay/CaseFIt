import { CP, RHO, type Transport, type Weather, Unsupported } from './airflow.js';
import type { PhysicsModel } from './compiler.js';
import { level } from './inputs.js';
import { humidityRatioFromTRH, relativeHumidityFromTW, saturationVaporPressurePa } from './psychrometrics.js';

const vaporEnergy = 2.5e6; // J/kg, constant latent heat approximation
export function balances(m: PhysicsModel, pressure: number) {
  const n = m.cells.length,
    count = n + m.cases.length;
  const heat = new Float64Array(count),
    mass = new Float64Array(count);
  const roomMap = new Map(m.zones.map((z) => [z.zoneId, z]));
  const rooms = m.cells.map((c) => roomMap.get(c.zoneId)!);
  m.cells.forEach((cell, i) => {
    const room = rooms[i]!;
    mass[i] = cell.airVolumeM3 * RHO;
    heat[i] = mass[i]! * CP + (room.extraHeatCapacityJK * cell.areaM2) / room.floorAreaM2;
  });
  m.cases.forEach((c, i) => {
    heat[n + i] = c.thermalMassJK;
    mass[n + i] = c.volumeM3 * RHO * (1 + c.sorbentBufferFactor);
  });
  const linings = m.linings.slice();
  const walls = rooms.flatMap((z, i) =>
    z.exteriorUA_WK ? [{ i, ua: (z.exteriorUA_WK * m.cells[i]!.areaM2) / z.floorAreaM2 }] : [],
  );
  // Both case contacts and face mixing transfer equal and opposite loads.
  // Pack static links once for the five rate evaluations per trial step.
  const size = m.faces.length + m.cases.reduce((sum, c) => sum + c.contacts.length, 0);
  const left = new Uint32Array(size),
    right = new Uint32Array(size);
  const mixing = new Float64Array(size),
    transfer = new Float64Array(size);
  let used = 0;
  function link(a: number, b: number, rate: number, ua = 0) {
    if (!rate && !ua) return;
    left[used] = a;
    right[used] = b;
    mixing[used] = rate;
    transfer[used++] = rate * CP + ua;
  }
  for (const { a, b, areaM2 } of m.faces) link(a, b, areaM2 * m.env.mixingKgPerM2S);
  const equipment = m.equipment.map((u) => ({
    u,
    fraction: 0,
    targetW:
      u.rhSetpoint === undefined ? undefined : humidityRatioFromTRH(u.setpointK, u.rhSetpoint, pressure),
  }));
  const sources = m.sources.map((source) => ({ source, sensible: 0, water: 0 }));
  m.cases.forEach((c, j) => {
    for (const l of c.contacts) {
      const rate = c.leakagePerSecond * c.volumeM3 * RHO * l.weight;
      link(l.cell, n + j, rate, c.uaWK * l.weight);
    }
  });
  const prescribed = Uint8Array.from({ length: count }, (_, i) => (rooms[i]?.prescribed ? 1 : 0));
  const fixed = Array.from(prescribed.keys()).filter((i) => prescribed[i]);
  // Bound decay rates by row sums. Reciprocal exchanges contribute twice
  // (local loss and neighbour coupling), external damping only once. Only
  // the two half steps advance the state, so bound each by 1.9 / rate.
  const heatLoss = new Float64Array(count),
    waterLoss = new Float64Array(count);
  for (let j = 0; j < used; j++) {
    for (const i of [left[j]!, right[j]!]) {
      heatLoss[i]! += 2 * transfer[j]!;
      waterLoss[i]! += 2 * mixing[j]!;
    }
  }
  for (const { i, ua } of walls) heatLoss[i]! += ua;
  for (const { u } of equipment) {
    heatLoss[u.cell]! += u.dryAirKgS * CP;
    if (u.rhSetpoint !== undefined && u.moistureKgS) waterLoss[u.cell]! += u.dryAirKgS;
  }
  for (const l of linings) heatLoss[l.air]! += l.conductanceWK;
  const losses = Float64Array.from(heatLoss, (v, i) =>
    prescribed[i] ? 0 : Math.max(v / heat[i]!, waterLoss[i]! / mass[i]!),
  );
  const dynamic = losses.slice();
  const flowLoss = Float64Array.from(heat, (h, i) => (prescribed[i] ? 0 : Math.max(CP / h, 1 / mass[i]!)));
  function stableStep(y: Float64Array, { flows, faces }: Transport) {
    dynamic.set(losses);
    for (let j = 0; j < flows.length; j++) {
      const { from, to, kgS } = flows[j]!;
      if (to >= 0) dynamic[to]! += (from >= 0 ? 2 : 1) * kgS * flowLoss[to]!;
    }
    for (let j = 0; j < faces.count; j++) {
      const to = faces.to[j]!;
      dynamic[to]! += 2 * faces.kgS[j]! * flowLoss[to]!;
    }
    let fastest = 0;
    for (let i = 0; i < count; i++) fastest = Math.max(fastest, dynamic[i]!);
    for (const l of linings) {
      let rate = l.conductanceWK / l.capacityJK;
      if (l.buffer) {
        // Bound the coupled uptake derivative in water, temperature and storage.
        const T = y[l.state]!,
          slope = (17.625 * 243.04) / (T - 273.15 + 243.04) ** 2;
        const capacity = l.buffer.kgPerRh;
        rate +=
          (1 +
            capacity *
              (pressure / (0.621945 * saturationVaporPressurePa(T) * mass[l.air]!) +
                (vaporEnergy * slope) / l.capacityJK)) /
          l.buffer.responseS;
      }
      fastest = Math.max(fastest, rate + dynamic[l.air]!);
    }
    return fastest ? 3.8 / fastest : Infinity;
  }
  // The forcing stays fixed across midpoint stages and rejected attempts at the same time.
  let weather: Weather | undefined,
    outdoorW = 0;
  function prepare(t: number, current: Weather | undefined) {
    if (current !== weather) {
      weather = current;
      outdoorW = weather ? humidityRatioFromTRH(weather.dewPointK, 1, pressure) : 0;
    }
    if (!weather && walls.length) throw new Unsupported('Wall transfer requires outdoor conditions');
    for (const item of sources) {
      const f = level(item.source.schedule, t);
      item.sensible = f * item.source.sensibleW;
      item.water = f * item.source.moistureKgS;
    }
    for (const item of equipment) item.fraction = level(item.u.schedule, t);
  }
  function rates(
    y: Float64Array,
    out: Float64Array,
    { flows, faces }: Transport,
    lightHeat: Float64Array,
    lightPower: number,
  ) {
    out.set(lightHeat);
    let power = lightPower;
    for (let j = 0; j < walls.length; j++) {
      const { i, ua } = walls[j]!;
      out[i]! += ua * (weather!.outdoorTempK - y[i]!);
    }
    for (let j = 0; j < used; j++) {
      const a = left[j]!,
        b = right[j]!;
      const q = transfer[j]! * (y[b]! - y[a]!),
        water = mixing[j]! * (y[b + count]! - y[a + count]!);
      out[a]! += q;
      out[b]! -= q;
      out[a + count]! += water;
      out[b + count]! -= water;
    }
    // Net transport uses upstream conditions. Outflows already balance each cell.
    for (let j = 0; j < flows.length; j++) {
      const flow = flows[j]!;
      const { from, to, kgS } = flow;
      if (to < 0 || !kgS) continue;
      const incomingT = from >= 0 ? y[from]! : (flow.tempK ?? weather!.outdoorTempK);
      const incomingW = from >= 0 ? y[from + count]! : (flow.w ?? outdoorW);
      out[to]! += kgS * CP * (incomingT - y[to]!);
      out[to + count]! += kgS * (incomingW - y[to + count]!);
    }
    const { from: upstream, to: downstream, kgS: flux, count: faceCount } = faces;
    for (let j = 0; j < faceCount; j++) {
      const from = upstream[j]!,
        to = downstream[j]!,
        kgS = flux[j]!;
      if (!kgS) continue;
      out[to]! += kgS * CP * (y[from]! - y[to]!);
      out[to + count]! += kgS * (y[from + count]! - y[to + count]!);
    }
    for (let j = 0; j < sources.length; j++) {
      const { source, sensible, water } = sources[j]!;
      out[source.cell]! += sensible;
      out[source.cell + count]! += water;
    }
    for (let j = 0; j < equipment.length; j++) {
      const { u, fraction: f, targetW } = equipment[j]!;
      if (!f) continue;
      const a = u.cell,
        temp = y[a]!,
        w = y[a + count]!;
      const delta = Math.max(-u.maxDeltaK, Math.min(u.maxDeltaK, u.setpointK - temp));
      const sensible = Math.max(-u.coolingW, Math.min(u.heatingW, u.dryAirKgS * CP * delta));
      const target =
        u.rhControl === 'local' && u.rhSetpoint !== undefined
          ? humidityRatioFromTRH(temp, u.rhSetpoint, pressure)
          : (targetW ?? w);
      const limit = Math.min(u.moistureKgS, Math.max(0, u.coolingW + Math.min(0, sensible)) / vaporEnergy);
      const water = Math.min(u.moistureKgS, Math.max(-limit, u.dryAirKgS * (target - w)));
      out[a]! += f * (sensible + u.fanW);
      out[a + count]! += f * water;
      power += f * (u.fanW + (Math.abs(sensible) + Math.abs(water) * vaporEnergy) / (u.cop ?? 1));
    }
    for (let j = 0; j < linings.length; j++) {
      const { air, state, capacityJK, conductanceWK, buffer } = linings[j]!;
      const surfaceK = y[state]!;
      const q = conductanceWK * (y[air]! - surfaceK);
      // Vapor and stored water change by opposite amounts. Adsorption
      // releases latent heat to the lining, desorption consumes it.
      let uptake = 0;
      if (buffer) {
        const rh = relativeHumidityFromTW(surfaceK, y[air + count]!, pressure);
        const equilibrium = buffer.kgPerRh * Math.max(0, Math.min(1, rh));
        uptake = (equilibrium - y[state + 1]!) / buffer.responseS;
      }
      out[air]! -= q;
      out[air + count]! -= uptake;
      out[state] = (q + vaporEnergy * uptake) / capacityJK;
      out[state + 1] = uptake;
    }
    for (let i = 0; i < count; i++) {
      out[i]! /= heat[i]!;
      out[count + i]! /= mass[i]!;
    }
    for (let j = 0; j < fixed.length; j++) {
      const i = fixed[j]!;
      out[i] = 0;
      out[count + i] = 0;
    }
    out[out.length - 1] = power;
  }
  return { prepare, rates, stableStep };
}
