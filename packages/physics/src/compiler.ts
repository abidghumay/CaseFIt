import {
  PHYSICS_ENGINE_VERSION,
  RoomLayoutSchema,
  achToPerSecond,
  computeCanonicalHash,
  type RoomLayout,
} from '@casefit/contracts';
import type { Ring } from 'polygon-clipping';
import { area, contacts, locate, makeGrid, wallSpans, wallNormal } from './geometry.js';
import { layoutBudget, nowMs } from './budget.js';
import { EnvironmentSchema, invalid, parse, type PhysicalLayout } from './inputs.js';

export const ENGINE_VERSION = PHYSICS_ENGINE_VERSION + '-multizone.3';
export const ENHANCED_VERSION = PHYSICS_ENGINE_VERSION + '-multizone.4';

const compiled = new WeakSet<object>();
function freezeTree(value: unknown) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeTree(child);
  Object.freeze(value);
}
export function requireCompiled(model: object) {
  if (!compiled.has(model)) invalid('Compile the original layout in this process before use');
}

// Scope this factory to one search job. No global cache or shared mutable state.
export function prepareVenue(input: RoomLayout['zones'], cellSizeM?: number) {
  layoutBudget({ zones: input });
  if (cellSizeM !== undefined && !(Number.isFinite(cellSizeM) && cellSizeM > 0)) invalid('Invalid cell size');
  const zones = parse(RoomLayoutSchema, {
    layoutId: 'geometry',
    venueName: 'geometry',
    zones: input,
    objects: [],
    cases: [],
  }).zones;
  const configure = venue(zones, cellSizeM);
  return (layout: PhysicalLayout) => configure(parseLayout(layout));
}

function parseLayout(layout: PhysicalLayout) {
  const deadline = nowMs() + 5000;
  layoutBudget(layout);
  const data = parse(RoomLayoutSchema, layout);
  const env = parse(EnvironmentSchema, layout.environment ?? {});
  return { data, env, deadline, layoutHash: computeCanonicalHash(layout) };
}

function venue(zones: RoomLayout['zones'], cellSizeM?: number) {
  const key = computeCanonicalHash({ zones, cellSizeM });
  const grid = makeGrid(zones, cellSizeM);
  return ({ data, env, deadline, layoutHash }: ReturnType<typeof parseLayout>) => {
    const devices = [...env.sources, ...env.equipment, ...env.lights, ...env.vents, ...env.openings];
    if (
      devices.length > 4096 ||
      devices.reduce((n, d) => n + (d.schedule?.length ?? 0), 0) > 20_000 ||
      grid.cells.length * (data.cases.length + devices.length) > 500_000
    )
      invalid('Contact or device budget exceeded');
    if (data.zones !== zones && computeCanonicalHash({ zones: data.zones, cellSizeM: env.cellSizeM }) !== key)
      invalid('Venue changed. Prepare it again.');
    // Only air volume changes on placement. The shared polygons and faces
    // are recursively frozen before the first model leaves this closure.
    const { faces, outlines } = grid;
    const cells = grid.cells.map((cell) => ({ ...cell }));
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
      if (nowMs() > deadline) invalid('Layout deadline exceeded');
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
        contacts: contacts(cells, grid.cellBounds, c.zoneId, pose, placed),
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
      const spans = wallSpans(cells, o, o.normalDeg);
      const other = o.toZoneId
        ? wallSpans(cells, { ...o, zoneId: o.toZoneId }, o.normalDeg)
        : [{ cell: -1, lo: -width / 2, hi: width / 2 }];
      // Intersect both sides in a common tangential coordinate, including
      // doors where the two rooms have different cell boundaries.
      const paths = spans.flatMap((a) =>
        other.flatMap((b) => {
          const length = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
          return length > 1e-10 ? [{ cell: a.cell, other: b.cell, weight: length / width }] : [];
        }),
      );
      return { ...attach(o), paths, other: o.toZoneId ? locate(cells, { ...o, zoneId: o.toZoneId }) : -1 };
    });
    const modelVersion =
      linings.length || env.equipment.some((u) => u.rhControl === 'local')
        ? ENHANCED_VERSION
        : ENGINE_VERSION;
    const model = {
      modelVersion,
      layoutHash,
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
      vents: env.vents.map((v) => {
        const normal = wallNormal(
          outlines[zones.findIndex((z) => z.zoneId === v.zoneId)] ?? invalid('Unknown vent zone'),
          v,
        );
        const point = attach(v);
        const ports =
          normal === null
            ? [{ cell: point.cell, weight: 1 }]
            : wallSpans(cells, v, normal).map((p) => ({ cell: p.cell, weight: (p.hi - p.lo) / v.widthM }));
        return { ...point, ports };
      }),
      equipment: env.equipment.map(attach),
    };
    if (nowMs() > deadline) invalid('Layout deadline exceeded');
    freezeTree(model);
    compiled.add(model);
    return model;
  };
}

export function compile(layout: PhysicalLayout) {
  const parsed = parseLayout(layout);
  return venue(parsed.data.zones, parsed.env.cellSizeM)(parsed);
}

export type PhysicsModel = ReturnType<typeof compile>;
export type CompiledZone = PhysicsModel['zones'][number];
export type CompiledCase = PhysicsModel['cases'][number];
