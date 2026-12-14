import {
  PHYSICS_ENGINE_VERSION,
  RoomLayoutSchema,
  achToPerSecond,
  computeCanonicalHash,
  type RoomLayout,
} from '@casefit/contracts';
import type { Ring } from 'polygon-clipping';
import { area, contacts, locate, makeGrid } from './geometry.js';
import { EnvironmentSchema, invalid, parse, type PhysicalLayout } from './inputs.js';

export const ENGINE_VERSION = PHYSICS_ENGINE_VERSION + '-multizone.1';
export const ENHANCED_VERSION = PHYSICS_ENGINE_VERSION + '-multizone.2';

// Scope this factory to one search job. No global cache or shared mutable state.
export function prepareVenue(input: RoomLayout['zones'], cellSizeM?: number) {
  const zones = parse(RoomLayoutSchema, {
    layoutId: 'geometry',
    venueName: 'geometry',
    zones: input,
    objects: [],
    cases: [],
  }).zones;
  const key = computeCanonicalHash({ zones, cellSizeM });
  const grid = makeGrid(zones, cellSizeM);
  return (layout: PhysicalLayout) => {
    const data = parse(RoomLayoutSchema, layout);
    const env = parse(EnvironmentSchema, layout.environment ?? {});
    if (computeCanonicalHash({ zones: data.zones, cellSizeM: env.cellSizeM }) !== key)
      invalid('Venue changed. Prepare it again.');
    const { cells, faces, outlines } = JSON.parse(JSON.stringify(grid)) as typeof grid;
    const zone = (id: string) => zones.find((z) => z.zoneId === id) ?? invalid('Unknown room ' + id);
    const unique = (a: string[]) => {
      if (new Set(a).size !== a.length) invalid('Duplicate environment ID');
    };
    unique((env.objectLight ?? []).map((x) => x.objectId));
    for (const item of env.objectLight ?? [])
      if (!data.objects.some((obj) => obj.objectId === item.objectId && obj.assignedCaseId))
        invalid('Unknown or unassigned light receiver ' + item.objectId);
    unique(env.rooms.map((x) => x.zoneId));
    unique(env.placements.map((x) => x.caseId));
    unique((env.linings ?? []).map((x) => x.caseId));
    unique([...env.lights, ...env.sources, ...env.equipment, ...env.openings, ...env.vents].map((x) => x.id));
    for (const r of env.rooms) zone(r.zoneId);
    for (const p of env.placements)
      if (!data.cases.some((c) => c.caseId === p.caseId)) invalid('Unknown case ' + p.caseId);
    const rooms = zones.map((z, i) => {
      const config = env.rooms.find((r) => r.zoneId === z.zoneId);
      const floorAreaM2 = area(outlines[i]!);
      return {
        ...z,
        polygonM: data.zones[i]!.polygonM,
        floorAreaM2,
        volumeM3: floorAreaM2 * z.ceilingHeightM,
        prescribed: config?.prescribed ?? false,
        exteriorUA_WK: config?.exteriorUA_WK ?? 0,
        extraHeatCapacityJK: config?.extraHeatCapacityJK ?? 0,
      };
    });
    const placed: Ring[] = [];
    const cases = data.cases.map((c) => {
      const pose = env.placements.find((p) => p.caseId === c.caseId);
      if (
        pose &&
        (pose.widthM < c.interiorDimensionsM.widthM ||
          pose.heightM < c.interiorDimensionsM.heightM ||
          pose.depthM < c.interiorDimensionsM.depthM)
      )
        invalid('Exterior smaller than case interior');
      if (pose && pose.heightM + pose.baseM > zone(c.zoneId).ceilingHeightM) invalid('Case above ceiling');
      return {
        ...c,
        pose,
        contacts: contacts(cells, c.zoneId, pose, placed),
        leakagePerSecond: achToPerSecond(c.leakageAch),
        sorbentBufferFactor: c.sorbentBufferFactor ?? 0,
      };
    });
    const linings = (env.linings ?? []).map((l, j) => {
      const index = cases.findIndex((c) => c.caseId === l.caseId);
      if (index < 0) invalid('Unknown lining case ' + l.caseId);
      if (l.buffer && cases[index]!.sorbentBufferFactor)
        invalid('Choose dynamic or instantaneous moisture buffering, never both');
      return { ...l, index, air: cells.length + index, state: 2 * (cells.length + cases.length + j) };
    });
    const attach = <T extends { zoneId: string; xM: number; yM: number }>(v: T) => ({
      ...v,
      cell: locate(cells, v),
    });
    for (const v of env.vents) {
      if (v.baseM + v.heightM > zone(v.zoneId).ceilingHeightM) invalid('Vent above ceiling');
      if (v.direction === 'supply' && (v.supplyTempK === undefined || v.supplyHumidityRatio === undefined))
        invalid('Supply conditions missing');
    }
    for (const l of env.lights) if (l.heightM > zone(l.zoneId).ceilingHeightM) invalid('Light above ceiling');
    const openings = env.openings.map((o) => {
      // Require the full aperture to lie on a straight wall.
      const angle = (o.normalDeg * Math.PI) / 180;
      const dx = Math.cos(angle),
        dy = Math.sin(angle);
      const width = o.widthM;
      const wall = (zoneId: string) => {
        const p = outlines[zones.findIndex((z) => z.zoneId === zoneId)] ?? invalid('Unknown room ' + zoneId);
        return p.slice(1).some(([x, y], i) => {
          const [u, v] = p[i]!;
          const side = (x - o.xM) * dy - (y - o.yM) * dx;
          const other = (u - o.xM) * dy - (v - o.yM) * dx;
          return (
            Math.abs((x - o.xM) * dx + (y - o.yM) * dy) < 1e-7 &&
            Math.abs((u - o.xM) * dx + (v - o.yM) * dy) < 1e-7 &&
            Math.min(side, other) <= -width / 2 + 1e-7 &&
            Math.max(side, other) >= width / 2 - 1e-7
          );
        });
      };
      if (!wall(o.zoneId) || (o.toZoneId && !wall(o.toZoneId))) invalid('Opening off wall: ' + o.id);
      if (o.toZoneId === o.zoneId) invalid('Opening connects room to itself');
      if (
        o.sillM + o.heightM > zone(o.zoneId).ceilingHeightM ||
        (o.toZoneId && o.sillM + o.heightM > zone(o.toZoneId).ceilingHeightM)
      )
        invalid('Opening above ceiling');
      return { ...attach(o), other: o.toZoneId ? locate(cells, { ...o, zoneId: o.toZoneId }) : -1 };
    });
    const modelVersion =
      linings.length || env.equipment.some((u) => u.rhControl === 'local')
        ? ENHANCED_VERSION
        : ENGINE_VERSION;
    return {
      modelVersion,
      inputHash: computeCanonicalHash({ layout: data, env, version: modelVersion }),
      linings,
      geometryHash: key,
      zones: rooms,
      cells,
      faces,
      cases,
      objects: data.objects,
      env,
      openings,
      sources: env.sources.map(attach),
      lights: env.lights.map(attach),
      vents: env.vents.map(attach),
      equipment: env.equipment.map(attach),
    };
  };
}

export function compile(layout: PhysicalLayout) {
  const parsed = parse(RoomLayoutSchema, layout);
  const env = parse(EnvironmentSchema, layout.environment ?? {});
  return prepareVenue(parsed.zones, env.cellSizeM)(layout);
}

export type PhysicsModel = ReturnType<typeof compile>;
export type CompiledZone = PhysicsModel['zones'][number];
export type CompiledCase = PhysicsModel['cases'][number];
