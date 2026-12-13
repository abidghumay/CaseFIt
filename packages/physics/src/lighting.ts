import { getPosition } from 'suncalc';
import type { PhysicsModel } from './compiler.js';
import { level } from './inputs.js';
import type { Weather } from './airflow.js';

// Horizontal receiver at the case top. Direct sun must cross a defined aperture.
export function createLighting(m: PhysicsModel) {
  const lux = m.cases.map<number | null>((c) => (c.pose ? 0 : null));
  const result = { lux, power: 0 };
  const lamps = m.lights.map((l) => {
    const receivers: { i: number; fullLux: number }[] = [];
    const length = Math.hypot(l.aimX, l.aimY, l.aimZ);
    m.cases.forEach(({ pose: p, zoneId }, i) => {
      if (!p || zoneId !== l.zoneId) return;
      const dx = p.xM - l.xM,
        dy = p.yM - l.yM,
        dz = p.baseM + p.heightM - l.heightM;
      if (dz >= 0) return;
      const r = Math.hypot(dx, dy, dz);
      const aim = (dx * l.aimX + dy * l.aimY + dz * l.aimZ) / (r * length);
      const fullLux = (l.intensityCd * Math.max(0, aim) * (-dz / r)) / (r * r);
      if (fullLux !== 0) receivers.push({ i, fullLux });
    });
    return { l, receivers };
  });
  const site = m.env.site;
  return function lighting(t: number, utcMs: number, weather: Weather | undefined, heat: Float64Array) {
    for (let i = 0; i < lux.length; i++) lux[i] = m.cases[i]!.pose ? 0 : null;
    let power = 0;
    for (const { l, receivers } of lamps) {
      const fraction = level(l.schedule, t);
      const watts = l.powerW * fraction;
      heat[l.cell]! += watts;
      power += watts;
      for (const { i, fullLux } of receivers) lux[i]! += fullLux * fraction;
    }
    const sun = site && weather ? getPosition(new Date(utcMs), site.latitude, site.longitude) : undefined;
    for (const o of m.openings) {
      if (o.toZoneId) continue;
      const knownLight = o.visibleTransmittance !== undefined && o.diffuseFactor !== undefined;
      if (!site || !weather || !sun || !knownLight) {
        m.cases.forEach((c, i) => {
          if (c.zoneId === o.zoneId) lux[i] = null;
        });
        if (!site || !weather || !sun) continue;
      }
      const rad = Math.PI / 180,
        az = (site.northDeg - sun.azimuth) * rad;
      const alt = sun.altitude * rad,
        n = o.normalDeg * rad;
      const normal = Math.cos(az - n) * Math.cos(alt);
      const beam = alt > 0 && normal > 0 ? weather.dniWm2 : 0;
      heat[o.cell]! +=
        (o.solarGainFraction ?? 0) * o.widthM * o.heightM * (beam * normal + weather.dhiWm2 * 0.5);
      m.cases.forEach(({ pose: p, zoneId }, i) => {
        if (!p || zoneId !== o.zoneId || lux[i] === null) return;
        const dx = o.xM - p.xM,
          dy = o.yM - p.yM;
        const distance = normal > 0 ? (dx * Math.cos(n) + dy * Math.sin(n)) / normal : -1;
        const offset = -dx * Math.sin(n) + dy * Math.cos(n) - distance * Math.cos(alt) * Math.sin(az - n);
        const z = p.heightM + p.baseM + distance * Math.sin(alt);
        const direct =
          distance > 0 && Math.abs(offset) <= o.widthM / 2 && z >= o.sillM && z <= o.sillM + o.heightM;
        lux[i]! +=
          o.visibleTransmittance! *
          (weather.dhiWm2 * site.diffuseLmW * o.diffuseFactor! +
            (direct ? beam * site.beamLmW * Math.sin(alt) : 0));
      });
    }
    result.power = power;
    return result;
  };
}
