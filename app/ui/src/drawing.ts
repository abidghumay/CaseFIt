import type { Point2D } from '@casefit/contracts';
import type { Draft } from '@casefit/studio';
import { compile, prepareVenue } from '@casefit/physics';

export type Outline = { label: string; points: Point2D[] };
export type Drawing = { outlines: Outline[]; factor?: number; notice: string };
export const cadUnits = [
  [4, 'Millimetres', 0.001],
  [5, 'Centimetres', 0.01],
  [6, 'Metres', 1],
  [1, 'Inches', 0.0254],
  [2, 'Feet', 0.3048],
  [14, 'Decimetres', 0.1],
  [21, 'US survey feet', 1200 / 3937],
] as const;

type Pair = [number, string];
const key = (p: Point2D) => p.xM + ',' + p.yM;
export function extent(points: Point2D[]) {
  const xs = points.map((p) => p.xM),
    ys = points.map((p) => p.yM);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function signed(points: Point2D[]) {
  const o = points[0]!;
  return (
    points.reduce((a, p, i) => {
      const q = points[(i + 1) % points.length]!;
      return a + (p.xM - o.xM) * (q.yM - o.yM) - (q.xM - o.xM) * (p.yM - o.yM);
    }, 0) / 2
  );
}

// Walk bounded faces of a noded LINE network. Only identical endpoints connect.
// Never close a door gap, round a coordinate or replace a curve with a chord.
function lineLoops(lines: [Point2D, Point2D][]) {
  const nodes = new Map<string, Point2D>();
  const edges = new Map<string, Set<string>>();
  for (const [p, q] of lines) {
    for (const [a, b] of [
      [p, q],
      [q, p],
    ] as const) {
      const id = key(a);
      nodes.set(id, a);
      if (!edges.has(id)) edges.set(id, new Set());
      if (id !== key(b)) edges.get(id)!.add(key(b));
    }
  }
  const next = new Map<string, string>();
  for (const [id, links] of edges) {
    const p = nodes.get(id)!;
    function angle(k: string) {
      const q = nodes.get(k)!;
      return Math.atan2(q.yM - p.yM, q.xM - p.xM);
    }
    const order = [...links].sort((a, b) => angle(a) - angle(b));
    order.forEach((src, i) => next.set(src + '|' + id, order[(i + order.length - 1) % order.length]!));
  }
  const loops: Point2D[][] = [];
  let skipped = 0;
  for (const first of next.keys()) {
    let [a, b] = first.split('|') as [string, string];
    const path: Point2D[] = [];
    while (next.has(a + '|' + b)) {
      path.push(nodes.get(a)!);
      const c = next.get(a + '|' + b)!;
      next.delete(a + '|' + b);
      a = b;
      b = c;
    }
    if (signed(path) <= 0) {
      if (new Set(path).size !== path.length) skipped++;
      continue;
    }
    if (path.length <= 512 && new Set(path).size === path.length) loops.push(path);
    else skipped++;
  }
  return { loops, skipped };
}

export function readDxf(text: string): Drawing {
  if (text.length > 8_000_000 || text.includes('\0')) throw Error('Use a model-space ASCII DXF under 8 MB.');
  const raw = text.trimEnd().split(/\r\n?|\n/);
  if (raw.length % 2 || raw.length > 900000) throw Error('Invalid or oversized DXF group list.');
  let section = '',
    entity = '',
    fields: Pair[] = [],
    units = 0,
    ignored = 0,
    lineCount = 0;
  const outlines: Outline[] = [];
  const networks = new Map<string, [Point2D, Point2D][]>();
  let legacy: Outline | undefined;
  let closed = false,
    valid = true;
  function add(room: Outline, flag: boolean) {
    const pts = room.points;
    const repeated = pts.length > 1 && key(pts[0]!) === key(pts.at(-1)!);
    if (repeated) pts.pop();
    if ((!flag && !repeated) || pts.length < 3 || pts.length > 512 || !signed(pts)) {
      ignored++;
      return;
    }
    if (signed(pts) < 0) pts.reverse();
    outlines.push(room);
  }
  function flush() {
    const get = (code: number) => fields.find((f) => f[0] === code)?.[1];
    const num = (code: number, fallback = NaN) => {
      const v = get(code);
      return v === undefined ? fallback : v === '' ? NaN : Number(v);
    };
    if (entity === 'SECTION') {
      section = get(2) ?? '';
      return;
    }
    if (entity === 'ENDSEC') {
      if (legacy) throw Error('Incomplete DXF polyline.');
      section = '';
      return;
    }
    if (section !== 'ENTITIES' || num(67, 0) !== 0) return;
    if (legacy && entity !== 'VERTEX' && entity !== 'SEQEND') throw Error('Missing DXF polyline terminator.');
    const label = get(8) || 'Room';
    if (label.length > 255) throw Error('DXF layer names must be 255 characters or shorter.');
    const planar =
      num(210, 0) === 0 &&
      num(220, 0) === 0 &&
      num(230, 1) === 1 &&
      !fields.some(([k, v]) => k === 42 && Number(v) !== 0);
    const point = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Invalid DXF coordinates.');
      return { xM: x, yM: y };
    };
    if (entity === 'POLYLINE') {
      legacy = { label, points: [] };
      closed = !!(num(70, 0) & 1);
      valid = planar && !(num(70, 0) & 126);
      return;
    }
    if (entity === 'VERTEX' && legacy) {
      valid &&= planar && num(30, 0) === 0 && !(num(70, 0) & 224);
      legacy.points.push(point(num(10), num(20)));
      return;
    }
    if (entity === 'SEQEND' && legacy) {
      if (valid) add(legacy, closed);
      else ignored++;
      legacy = undefined;
      return;
    }
    if (!planar) {
      ignored++;
      return;
    }
    if (entity === 'LINE' && num(30, 0) === num(31, 0)) {
      if (++lineCount > 20000) throw Error('Export the room boundary layers only (20,000 lines maximum).');
      const group = label + ' @' + num(30, 0);
      if (!networks.has(group)) networks.set(group, []);
      networks.get(group)!.push([point(num(10), num(20)), point(num(11), num(21))]);
    } else if (entity === 'LWPOLYLINE') {
      const xs = fields.filter((f) => f[0] === 10),
        ys = fields.filter((f) => f[0] === 20);
      if (xs.length !== ys.length || xs.length !== num(90)) throw Error('Incomplete DXF polyline.');
      const points = xs.map(([, x], i) => point(Number(x || NaN), Number(ys[i]![1] || NaN)));
      add({ label, points }, !!(num(70, 0) & 1));
    } else ignored++;
  }
  for (let i = 0; i < raw.length; i += 2) {
    const code = Number(raw[i]!.trim()),
      value = raw[i + 1]!.trim();
    if (!Number.isInteger(code)) throw Error('Invalid DXF group code.');
    if (code === 0) {
      flush();
      entity = value.toUpperCase();
      fields = [];
    } else if (code !== 999) fields.push([code, value]);
    if (entity === 'SECTION' && code === 9 && value === '$INSUNITS' && Number(raw[i + 2]) === 70)
      units = Number(raw[i + 3]);
  }
  if (entity !== 'EOF' || section || legacy) throw Error('Incomplete DXF. Export the complete model space.');
  for (const [group, lines] of networks) {
    const { loops, skipped } = lineLoops(lines);
    ignored += skipped;
    for (const points of loops) add({ label: group.slice(0, group.lastIndexOf(' @')), points }, true);
  }
  if (!outlines.length)
    throw Error(
      'No closed, straight room outlines. Export closed 2D polylines or connected LINE loops. Curves, blocks and open paths are unsupported.',
    );
  if (outlines.length > 160 || outlines.reduce((n, o) => n + o.points.length, 0) > 20000)
    throw Error('Too many outlines. Export the floor boundary layers only.');
  return {
    outlines,
    factor: cadUnits.find(([code]) => code === units)?.[2],
    notice:
      'Model space · straight outlines only. ' +
      (ignored ? ignored + ' unsupported entities or open networks skipped. ' : '') +
      'Confirm room boundaries and units.',
  };
}

export function scaledRooms(drawing: Drawing, selected: number[], factor: number) {
  if (!Number.isFinite(factor) || factor <= 0) throw Error('Set the drawing scale.');
  if (!selected.length || selected.length > 12) throw Error('Select 1–12 rooms.');
  const rooms = selected.map((i) => drawing.outlines[i]!);
  const { x, y, w, h } = extent(rooms.flatMap((r) => r.points));
  if (!(w > 0 && h > 0 && Math.max(w, h) * factor <= 500))
    throw Error('Check the scale. The plan must fit within 500 m.');
  return rooms.map(({ points, label }, i) => ({
    label:
      (label === '0' ? 'Room' : label) +
      (rooms.filter((r) => r.label === label).length > 1 ? ' ' + (i + 1) : ''),
    polygonM: points.map((p) => ({ xM: (p.xM - x) * factor, yM: (p.yM - y) * factor })),
  }));
}

// Always stage an independent layout. The caller only commits it after review.
export function importedLayout(
  draft: Draft,
  rooms: ReturnType<typeof scaledRooms>,
  height: number,
  resetDevices: boolean,
  arrange = false,
) {
  if (!Number.isFinite(height) || height <= 0 || height > 100)
    throw Error('Specify a ceiling height between 0 and 100 m.');
  const layout = structuredClone(draft.plan.layout);
  const env = layout.environment;
  const old = layout.zones;
  layout.zones = rooms.map((r, i) => {
    let id = 'drawing-' + (i + 1);
    while (old.some((z) => z.zoneId === id)) id += '-new';
    return { ...(old[i] ?? old[0]!), ...r, zoneId: old[i]?.zoneId ?? id, ceilingHeightM: height };
  });
  env.rooms = layout.zones.map(
    (z) =>
      env.rooms.find((r) => r.zoneId === z.zoneId) ?? {
        ...env.rooms[0],
        zoneId: z.zoneId,
        prescribed: env.rooms[0]?.prescribed ?? true,
        exteriorUA_WK: 0,
        extraHeatCapacityJK: 0,
      },
  );
  if (resetDevices) {
    env.lights = [];
    env.equipment = [];
    env.openings = [];
    env.vents = [];
    env.sources = [];
  }
  if (arrange) arrangeCases(layout);
  for (const c of layout.cases) {
    const pose = env.placements.find((p) => p.caseId === c.caseId);
    if (!pose) throw Error('Place all cases before importing a new floor plan.');
    const zone = layout.zones.find((z) => inside(pose, z.polygonM));
    if (zone) c.zoneId = zone.zoneId;
  }
  compile(layout);
  return layout;
}
export function inside(p: Point2D, points: Point2D[]) {
  let within = false;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    if (a.yM > p.yM !== b.yM > p.yM && p.xM < ((b.xM - a.xM) * (p.yM - a.yM)) / (b.yM - a.yM) + a.xM)
      within = !within;
  });
  return within;
}

// Optional initial staging only. Use the physics compiler's exact rotated
// footprint test instead of accepting cases from a bounding-box check.
function arrangeCases(layout: Draft['plan']['layout']) {
  const test = prepareVenue(layout.zones);
  const placed: typeof layout.environment.placements = [];
  const assigned: typeof layout.cases = [];
  let budget = 400;
  for (const item of layout.cases) {
    const pose = layout.environment.placements.find((p) => p.caseId === item.caseId)!;
    let fits = false;
    const a = (pose.rotationDeg * Math.PI) / 180;
    const w = Math.abs(Math.cos(a)) * pose.widthM + Math.abs(Math.sin(a)) * pose.depthM;
    const h = Math.abs(Math.sin(a)) * pose.widthM + Math.abs(Math.cos(a)) * pose.depthM;
    search: for (const zone of layout.zones) {
      const b = extent(zone.polygonM);
      const nx = Math.floor(b.w / w),
        ny = Math.floor(b.h / h);
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          if (--budget < 0) break search;
          const xM = b.x + ((i + 0.5) * b.w) / nx,
            yM = b.y + ((j + 0.5) * b.h) / ny;
          if (placed.some((p) => Math.abs(p.xM - xM) < 1e-8 && Math.abs(p.yM - yM) < 1e-8)) continue;
          item.zoneId = zone.zoneId;
          pose.xM = xM;
          pose.yM = yM;
          try {
            test({
              ...layout,
              cases: [...assigned, item],
              objects: [],
              environment: { placements: [...placed, pose] },
            });
            placed.push(pose);
            assigned.push(item);
            fits = true;
            break search;
          } catch {
            /* try the next position */
          }
        }
    }
    if (!fits)
      throw Error(
        'Could not stage ' +
          item.label +
          '. Check the ceiling, scale and case dimensions or import into a blank plan.',
      );
  }
}
