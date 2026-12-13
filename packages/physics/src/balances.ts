import { CP, RHO, type Flow, type Weather, Unsupported } from './airflow.js';
import type { PhysicsModel } from './compiler.js';
import { level } from './inputs.js';
import { humidityRatioFromTRH } from './psychrometrics.js';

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
  const walls = rooms.flatMap((z, i) =>
    z.exteriorUA_WK ? [{ i, ua: (z.exteriorUA_WK * m.cells[i]!.areaM2) / z.floorAreaM2 }] : [],
  );
  // Both case contacts and face mixing transfer equal and opposite loads.
  const links = m.faces.map(({ a, b, areaM2 }) => {
    const rate = areaM2 * m.env.mixingKgPerM2S;
    return { a, b, rate, conductance: rate * CP };
  });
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
      links.push({ a: l.cell, b: n + j, rate, conductance: rate * CP + c.uaWK * l.weight });
    }
  });
  const prescribed = Uint8Array.from({ length: count }, (_, i) => (rooms[i]?.prescribed ? 1 : 0));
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
    flows: Flow[],
    lightHeat: Float64Array,
    lightPower: number,
  ) {
    out.fill(0, n);
    out.set(lightHeat);
    let power = lightPower;
    for (let j = 0; j < walls.length; j++) {
      const { i, ua } = walls[j]!;
      out[i]! += ua * (weather!.outdoorTempK - y[i]!);
    }
    for (let j = 0; j < links.length; j++) {
      const { a, b, rate, conductance } = links[j]!;
      const q = conductance * (y[b]! - y[a]!),
        water = rate * (y[b + count]! - y[a + count]!);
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
    for (const { source, sensible, water } of sources) {
      out[source.cell]! += sensible;
      out[source.cell + count]! += water;
    }
    for (const { u, fraction: f, targetW } of equipment) {
      if (!f) continue;
      const a = u.cell,
        temp = y[a]!,
        w = y[a + count]!;
      const delta = Math.max(-u.maxDeltaK, Math.min(u.maxDeltaK, u.setpointK - temp));
      const sensible = Math.max(-u.coolingW, Math.min(u.heatingW, u.dryAirKgS * CP * delta));
      const target = targetW ?? w;
      const limit = Math.min(u.moistureKgS, Math.max(0, u.coolingW + Math.min(0, sensible)) / vaporEnergy);
      const water = Math.min(u.moistureKgS, Math.max(-limit, u.dryAirKgS * (target - w)));
      out[a]! += f * (sensible + u.fanW);
      out[a + count]! += f * water;
      power += f * (u.fanW + (Math.abs(sensible) + Math.abs(water) * vaporEnergy) / (u.cop ?? 1));
    }
    for (let i = 0; i < count; i++) {
      if (prescribed[i]) {
        out[i] = 0;
        out[count + i] = 0;
        continue;
      }
      out[i]! /= heat[i]!;
      out[count + i]! /= mass[i]!;
    }
    out[count * 2] = power;
  }
  return { prepare, rates };
}
