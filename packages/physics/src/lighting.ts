import { getPosition } from 'suncalc';
import type { PhysicsModel } from './compiler.js';
import { level } from './inputs.js';
import type { Weather } from './airflow.js';

// SunCalc 2.1.4, over the modern dates covered by its time correction.
// In 10 minutes the sky rotates <0.044 rad and the solar coordinates move
// <0.001 rad. Even allowing 0.01 rad of refraction at EACH endpoint, the
// change of a unit direction projected on any fixed normal is below 0.125.
const shadeWindowMs = 10 * 60 * 1000;
const shadeMargin = 0.125;
const screenStartMs = Date.UTC(1900, 0, 1);
const screenEndMs = Date.UTC(2150, 0, 1);

// Horizontal receiver at the case top. Direct sun must cross a defined aperture.
export function createLighting(m: PhysicsModel) {
  const initial = m.cases.map<number | null>((c) => (c.pose ? 0 : null));
  const lux = initial.slice();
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
  const rad = Math.PI / 180;
  // Project fixed case positions into each window's local coordinates once.
  // Direction, aperture intersection and solar heating still use the stage time.
  const windows = m.openings
    .filter((o) => !o.toZoneId)
    .map((o) => {
      const n = o.normalDeg * rad,
        c = Math.cos(n),
        s = Math.sin(n);
      const receivers: { i: number; depth: number; along: number; top: number }[] = [];
      m.cases.forEach(({ pose: p, zoneId }, i) => {
        if (!p || zoneId !== o.zoneId) return;
        const dx = o.xM - p.xM,
          dy = o.yM - p.yM;
        receivers.push({ i, depth: dx * c + dy * s, along: -dx * s + dy * c, top: p.heightM + p.baseM });
      });
      return {
        o,
        n,
        admitsBeam: !!(o.solarGainFraction || o.visibleTransmittance),
        receivers,
        paths: o.paths.slice(),
        gainArea: (o.solarGainFraction ?? 0) * o.widthM * o.heightM,
      };
    });
  // Keep the exact calculation for unnormalized angles. The bound is local
  // to this immutable geometry and anchored only at an actual sun position.
  const boundedAngles =
    !!site && Math.abs(site.northDeg) <= 360 && windows.every(({ o }) => Math.abs(o.normalDeg) <= 360);
  let shadedAt = NaN;
  return function lighting(t: number, utcMs: number, weather: Weather | undefined, heat: Float64Array) {
    for (let i = 0; i < lux.length; i++) lux[i] = initial[i]!;
    let power = 0;
    for (const { l, receivers } of lamps) {
      const fraction = level(l.schedule, t);
      const watts = l.powerW * fraction;
      heat[l.cell]! += watts;
      power += watts;
      for (const { i, fullLux } of receivers) lux[i]! += fullLux * fraction;
    }
    // A rejected step can move time backward. Skip only the direct beam.
    // Schedules, diffuse light and unknown transmission still apply below.
    const canScreen = boundedAngles && utcMs >= screenStartMs && utcMs < screenEndMs;
    const shaded =
      canScreen &&
      Math.abs(utcMs - shadedAt) <= shadeWindowMs &&
      site &&
      weather &&
      // Keep overflow observable even on a window with zero transmission.
      Number.isFinite(weather.dniWm2 + weather.dhiWm2) &&
      Number.isFinite(weather.dniWm2 * site.beamLmW + weather.dhiWm2 * site.diffuseLmW);
    const sun =
      windows.length && site && weather && weather.dniWm2 > 0 && !shaded
        ? getPosition(new Date(utcMs), site.latitude, site.longitude)
        : undefined;
    const az = sun ? (site!.northDeg - sun.azimuth) * rad : 0;
    const alt = sun ? sun.altitude * rad : 0;
    const cosAlt = sun ? Math.cos(alt) : 0,
      sinAlt = sun ? Math.sin(alt) : 0;
    let behind = !!sun && canScreen;
    for (let j = 0; j < windows.length; j++) {
      const { o, n, receivers, paths, gainArea, admitsBeam } = windows[j]!;
      if (!site || !weather) {
        for (const r of receivers) lux[r.i] = null;
        continue;
      }
      const normal = sun ? Math.cos(az - n) * cosAlt : 0;
      if (admitsBeam && !(normal < -shadeMargin)) behind = false;
      const beam = alt > 0 && normal > 0 ? weather.dniWm2 : 0;
      const watts = gainArea * (beam * normal + weather.dhiWm2 * 0.5);
      for (let h = 0; h < paths.length; h++) {
        const path = paths[h]!;
        heat[path.cell]! += watts * path.weight;
      }
      if (o.visibleTransmittance === undefined || o.diffuseFactor === undefined) {
        for (const r of receivers) lux[r.i] = null;
        continue;
      }
      const diffuse = weather.dhiWm2 * site.diffuseLmW * o.diffuseFactor;
      const sinAngle = beam ? Math.sin(az - n) : 0;
      for (let h = 0; h < receivers.length; h++) {
        const { i, depth, along, top } = receivers[h]!;
        if (lux[i] === null) continue;
        let direct = 0;
        if (beam && depth > 0) {
          const distance = depth / normal;
          const offset = along - distance * cosAlt * sinAngle;
          const z = top + distance * sinAlt;
          if (distance > 0 && Math.abs(offset) <= o.widthM / 2 && z >= o.sillM && z <= o.sillM + o.heightM)
            direct = beam * site.beamLmW * sinAlt;
        }
        lux[i]! += o.visibleTransmittance * (diffuse + direct);
      }
    }
    if (behind) shadedAt = utcMs;
    result.power = power;
    return result;
  };
}
