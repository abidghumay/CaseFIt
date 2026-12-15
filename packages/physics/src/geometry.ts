import clipping, { type Pair, type Ring } from 'polygon-clipping';
import type { Point2D, RoomLayout } from '@casefit/contracts';
import { invalid, type Pose } from './inputs.js';
import { nowMs } from './budget.js';

const eps = 1e-8;
export type Cell = { id: string; zoneId: string; polygon: Ring; areaM2: number; airVolumeM3: number };
export type Face = { a: number; b: number; areaM2: number };
export function area(r: Ring) {
  let sum = 0;
  for (let i = 1; i < r.length; i++) {
    const [x, y] = r[i - 1]!,
      [u, v] = r[i]!;
    sum += x * v - y * u;
  }
  return Math.abs(sum) / 2;
}
function bounds(r: Ring) {
  const x = r.map((p) => p[0]),
    y = r.map((p) => p[1]);
  return { xmin: Math.min(...x), xmax: Math.max(...x), ymin: Math.min(...y), ymax: Math.max(...y) };
}
function cross(a: Pair, b: Pair, p: Pair) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}
function on(a: Pair, b: Pair, p: Pair) {
  return (
    Math.abs(cross(a, b, p)) < eps && (a[0] - p[0]) * (b[0] - p[0]) + (a[1] - p[1]) * (b[1] - p[1]) <= eps
  );
}
function close(points: Point2D[]) {
  const r = points.map<Pair>((p) => [p.xM, p.yM]);
  if (r.length > 512) invalid('Simplify room to at most 512 corners');
  if (r[0]![0] !== r.at(-1)![0] || r[0]![1] !== r.at(-1)![1]) r.push(r[0]!);
  if (area(r) < eps) invalid('Degenerate room');
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!,
      b = r[i]!;
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < eps) invalid('Duplicate corner');
    for (let j = i + 2; j < r.length; j++) {
      if (i === 1 && j === r.length - 1) continue;
      const c = r[j - 1]!,
        d = r[j]!;
      if (
        on(a, b, c) ||
        on(a, b, d) ||
        on(c, d, a) ||
        on(c, d, b) ||
        (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
      )
        invalid('Room intersects itself');
    }
  }
  return r;
}
export function footprint(p: Pose): Ring {
  const t = (p.rotationDeg * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
  ].map(([u, v]) => {
    const x = (u! * p.widthM) / 2,
      y = (v! * p.depthM) / 2;
    return [p.xM + c * x - s * y, p.yM + s * x + c * y];
  });
}
function overlap(a: Ring, b: Ring) {
  return clipping.intersection([a], [b]).reduce((s, p) => s + area(p[0]!), 0);
}
function commonEdge(a: Ring, b: Ring) {
  let length = 0;
  for (let i = 1; i < a.length; i++)
    for (let j = 1; j < b.length; j++) {
      const p = a[i - 1]!,
        q = a[i]!,
        r = b[j - 1]!,
        s = b[j]!;
      for (const k of [0, 1] as const) {
        if (p[k] !== q[k] || p[k] !== r[k] || p[k] !== s[k]) continue;
        const d = k === 0 ? 1 : 0;
        length += Math.max(
          0,
          Math.min(Math.max(p[d], q[d]), Math.max(r[d], s[d])) -
            Math.max(Math.min(p[d], q[d]), Math.min(r[d], s[d])),
        );
      }
    }
  return length;
}
export function makeGrid(zones: RoomLayout['zones'], size?: number) {
  const deadline = nowMs() + 5000;
  let work = 0;
  const cells: Cell[] = [],
    faces: Face[] = [],
    outlines: Ring[] = [];
  for (const zone of zones) {
    const r = close(zone.polygonM),
      { zoneId, ceilingHeightM: h } = zone;
    if (outlines.some((other) => overlap(r, other) > eps)) invalid('Overlapping rooms');
    outlines.push(r);
    const { xmin, xmax, ymin, ymax } = bounds(r);
    const dx = size ?? Math.max(xmax - xmin, ymax - ymin);
    const nx = Math.ceil((xmax - xmin) / dx),
      ny = Math.ceil((ymax - ymin) / dx);
    if (nx * ny + cells.length > 2048) invalid('Grid too large. Increase cell size.');
    work += nx * ny * r.length + r.length ** 2;
    if (work > 2_000_000) invalid('Geometry work budget exceeded');
    // Integer rectangular grids have exact cell corners. Keep non-integral
    // coordinates on the polygon clipper's original rounding path.
    const rectangle =
      r.length === 5 &&
      Number.isSafeInteger(dx) &&
      r.every(
        ([x, y], i) =>
          Number.isSafeInteger(x) &&
          Number.isSafeInteger(y) &&
          (!i || x === r[i - 1]![0] || y === r[i - 1]![1]),
      );
    const buckets: number[][] = [];
    const first = cells.length;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (nowMs() > deadline) invalid('Geometry deadline exceeded');
        const x = xmin + i * dx,
          y = ymin + j * dx,
          u = xmin + (i + 1) * dx,
          v = ymin + (j + 1) * dx;
        const right = rectangle ? Math.min(u, xmax) : u,
          top = rectangle ? Math.min(v, ymax) : v;
        const box: Ring = [
          [x, y],
          [right, y],
          [right, top],
          [x, top],
          [x, y],
        ];
        const parts = !size ? [[r]] : rectangle ? [[box]] : clipping.intersection([r], [box]);
        const bucket: number[] = [];
        const adjacent = [...(i ? buckets.at(-1)! : []), ...(j ? buckets[buckets.length - nx]! : [])];
        for (const part of parts) {
          if (cells.length >= 2048) invalid('Grid cell budget exceeded');
          const polygon = part[0]!,
            areaM2 = area(polygon),
            b = cells.length;
          if (areaM2 < 1e-5 || part.length !== 1) invalid('Unsupported sliver or hole. Adjust cell size.');
          for (const a of adjacent) {
            const width = commonEdge(cells[a]!.polygon, polygon);
            if (width > eps) faces.push({ a, b, areaM2: width * h });
          }
          cells.push({ zoneId, id: zoneId + '#' + (b - first), polygon, areaM2, airVolumeM3: areaM2 * h });
          bucket.push(b);
        }
        buckets.push(bucket);
      }
    if (Math.abs(cells.slice(first).reduce((s, c) => s + c.areaM2, 0) - area(r)) > eps * area(r))
      invalid('Lost floor area');
  }
  return { cells, faces, outlines, cellBounds: cells.map((c) => bounds(c.polygon)) };
}
export function locate(cells: Cell[], p: Point2D & { zoneId: string }) {
  const i = cells.findIndex((cell) => {
    if (cell.zoneId !== p.zoneId) return false;
    let inside = false;
    for (let k = 1; k < cell.polygon.length; k++) {
      const a = cell.polygon[k - 1]!,
        b = cell.polygon[k]!;
      if (on(a, b, [p.xM, p.yM])) return true;
      if (a[1] > p.yM !== b[1] > p.yM && p.xM < a[0] + ((b[0] - a[0]) * (p.yM - a[1])) / (b[1] - a[1]))
        inside = !inside;
    }
    return inside;
  });
  return i < 0 ? invalid('Location outside ' + p.zoneId) : i;
}
export function wallNormal(r: Ring, p: Point2D) {
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!,
      b = r[i]!;
    if (on(a, b, [p.xM, p.yM])) return (Math.atan2(a[0] - b[0], b[1] - a[1]) * 180) / Math.PI;
  }
  return null;
}

export function wallSpans(cells: Cell[], p: Point2D & { zoneId: string; widthM: number }, normal: number) {
  const dx = Math.cos((normal * Math.PI) / 180),
    dy = Math.sin((normal * Math.PI) / 180);
  const spans: { cell: number; lo: number; hi: number }[] = [];
  let total = 0;
  cells.forEach(({ zoneId, polygon }, cell) => {
    if (zoneId !== p.zoneId) return;
    let prev: number | undefined;
    for (const [x, y] of polygon) {
      const u = x - p.xM,
        v = y - p.yM;
      if (Math.abs(u * dx + v * dy) > 1e-7) {
        prev = undefined;
        continue;
      }
      const at = v * dx - u * dy;
      if (prev !== undefined) {
        const lo = Math.max(-p.widthM / 2, Math.min(at, prev)),
          hi = Math.min(p.widthM / 2, Math.max(at, prev));
        if (hi - lo > 1e-10) {
          spans.push({ cell, lo, hi });
          total += hi - lo;
        }
      }
      prev = at;
    }
  });
  if (!spans.length || Math.abs(total - p.widthM) > 1e-7 * p.widthM) invalid('Port must fit the wall');
  return spans;
}

export function contacts(
  cells: Cell[],
  cellBounds: ReturnType<typeof bounds>[],
  zoneId: string,
  pose: Pose | undefined,
  placed: Ring[],
) {
  const links: { cell: number; weight: number }[] = [];
  const ring = pose ? footprint(pose) : undefined;
  const box = ring && bounds(ring);
  if (ring && placed.some((other) => overlap(ring, other) > eps)) invalid('Case footprints overlap');
  if (ring) placed.push(ring);
  let total = 0;
  cells.forEach((cell, i) => {
    if (cell.zoneId !== zoneId) return;
    if (box) {
      const b = cellBounds[i]!;
      if (b.xmax < box.xmin || b.xmin > box.xmax || b.ymax < box.ymin || b.ymin > box.ymax) return;
    }
    const a = ring ? overlap(cell.polygon, ring) : cell.areaM2;
    if (a <= eps) return;
    if (pose) {
      cell.airVolumeM3 -= a * pose.heightM;
      if (cell.airVolumeM3 <= eps) invalid('Case fills an air cell');
    }
    total += a;
    links.push({ cell: i, weight: a });
  });
  if (!total || (ring && Math.abs(total - area(ring)) > eps)) invalid('Case crosses a room boundary');
  return links.map((l) => ({ ...l, weight: l.weight / total }));
}
