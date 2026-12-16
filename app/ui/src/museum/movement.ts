export type Point = { x: number; z: number };
export type Bounds = { width: number; near: number; far: number; blocks: Point[] };
export const limits = (stands: Point[]): Bounds =>
  stands.length
    ? { width: 6.6, near: -3.4, far: 7.6, blocks: stands }
    : { width: 4.96, near: 1.34, far: 8.7, blocks: [] };
export function constrain(p: Point, b: Bounds) {
  const next = { x: Math.max(-b.width, Math.min(b.width, p.x)), z: Math.max(b.near, Math.min(b.far, p.z)) };
  for (const c of b.blocks) {
    const dx = next.x - c.x,
      dz = next.z - c.z;
    if (Math.abs(dx) < 1.02 && Math.abs(dz) < 1.02) {
      if (Math.abs(dx) > Math.abs(dz)) next.x = c.x + Math.sign(dx) * 1.02;
      else next.z = c.z + (Math.sign(dz) || 1) * 1.02;
    }
  }
  return next;
}
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
function clear(a: Point, b: Point, bounds: Bounds) {
  const n = Math.ceil(gap(a, b) / 0.075);
  for (let j = 1; j < n; j++) {
    const p = { x: a.x + ((b.x - a.x) * j) / n, z: a.z + ((b.z - a.z) * j) / n };
    if (gap(p, constrain(p, bounds)) > 1e-5) return false;
  }
  return true;
}
// Shortest visible chain through a small set of stand corners.
export function pathTo(start: Point, end: Point, b: Bounds): Point[] {
  const dest = constrain(end, b);
  if (clear(start, dest, b)) return [dest];
  const nodes = [
    start,
    dest,
    ...b.blocks.flatMap((c) =>
      [-1.1, 1.1].flatMap((dx) => [-1.1, 1.1].map((dz) => ({ x: c.x + dx, z: c.z + dz }))),
    ),
  ];
  const costs = nodes.map(() => Infinity),
    via: number[] = [],
    seen = new Set<number>();
  costs[0] = 0;
  for (let pass = 0; pass < nodes.length; pass++) {
    let at = -1;
    for (let i = 0; i < nodes.length; i++) if (!seen.has(i) && costs[i]! < (costs[at] ?? Infinity)) at = i;
    if (at < 0) return [];
    if (at === 1) break;
    seen.add(at);
    nodes.forEach((pt, j) => {
      const cost = costs[at]! + gap(nodes[at]!, pt);
      if (!seen.has(j) && cost < costs[j]! && clear(nodes[at]!, pt, b)) {
        costs[j] = cost;
        via[j] = at;
      }
    });
  }
  const path: Point[] = [];
  for (let i = 1; i > 0; i = via[i]!) path.unshift(nodes[i]!);
  return path;
}
