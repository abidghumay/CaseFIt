import type { Point2D } from '@casefit/contracts';
import type { Drawing, Outline } from './drawing.js';

// Follow the outer pixel edges of each enclosed bright region. Furniture and
// annotations can leave holes inside the region. These are not room walls.
export function detectRooms(pixels: ImageData): Drawing {
  const { width: w, height: h, data } = pixels;
  const n = w * h;
  if (n > 4_100_000 || n < 16) throw Error('Resize the floor plan first.');
  const labels = new Int32Array(n),
    queue = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = 4 * i;
    if (data[k + 3]! > 100 && data[k]! + data[k + 1]! + data[k + 2]! < 3 * 185) labels[i] = -1;
  }
  const outlines: Outline[] = [];
  let region = 0;
  const dx = [1, 0, -1, 0],
    dy = [0, 1, 0, -1];
  const inside = (x: number, y: number) => x >= 0 && x < w && y >= 0 && y < h && labels[y * w + x] === region;
  let omitted = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] !== 0) continue;
    region++;
    queue[0] = i;
    labels[i] = region;
    let head = 0,
      tail = 1,
      external = false;
    while (head < tail) {
      const at = queue[head++]!,
        x = at % w,
        y = Math.floor(at / w);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) external = true;
      for (let d = 0; d < 4; d++) {
        const a = x + dx[d]!,
          b = y + dy[d]!,
          j = b * w + a;
        if (a < 0 || a >= w || b < 0 || b >= h || labels[j] !== 0) continue;
        labels[j] = region;
        queue[tail++] = j;
      }
    }
    if (external || tail < Math.max(64, n * 0.001)) continue;
    const sx = i % w,
      sy = Math.floor(i / w),
      contour: Point2D[] = [];
    let x = sx,
      y = sy,
      dir = 0,
      steps = 0;
    do {
      // Keep the interior on the right. The two pixels ahead determine the turn.
      const rightX = x - Number(dir === 1 || dir === 2);
      const rightY = y - Number(dir === 2 || dir === 3);
      let next = dir;
      if (!inside(rightX, rightY)) next = (dir + 1) % 4;
      else if (inside(rightX + dy[dir]!, rightY - dx[dir]!)) next = (dir + 3) % 4;
      if (!steps || next !== dir) contour.push({ xM: x, yM: h - y });
      dir = next;
      x += dx[dir]!;
      y += dy[dir]!;
      if (++steps > Math.min(100000, 4 * tail + 4)) break;
    } while (x !== sx || y !== sy);
    if (x !== sx || y !== sy || contour.length > 10000) {
      omitted++;
      continue;
    }
    const points = simplify(contour, 1.5);
    if (points.length < 3 || points.length > 512) {
      omitted++;
      continue;
    }
    outlines.push({ label: 'Room', points: points.reverse() });
    if (outlines.length > 100) throw Error('Too many enclosed regions. Crop to the floor plan first.');
  }
  if (!outlines.length)
    throw Error(
      'No enclosed rooms detected. Use dark continuous walls on white, or trace the room manually in 2D.',
    );
  return {
    outlines,
    notice:
      'Estimated interior edges. Door gaps may join rooms. Check the overlay against the drawing.' +
      (omitted ? ' Skipped ' + omitted + ' complex contours.' : ''),
  };
}

function simplify(points: Point2D[], tol: number) {
  const path = [...points, points[0]!];
  const segments = [[0, points.length]],
    keep = new Set<number>([0]);
  let budget = 600000;
  while (segments.length) {
    const [a, b] = segments.pop() as [number, number];
    const p = path[a]!,
      q = path[b]!,
      dx = q.xM - p.xM,
      dy = q.yM - p.yM;
    let max = tol * tol,
      split = -1;
    for (let i = a + 1; i < b; i++) {
      if (--budget < 0) return [];
      const u = path[i]!.xM - p.xM,
        v = path[i]!.yM - p.yM;
      const k = Math.max(0, Math.min(1, (dx * u + dy * v) / (dx * dx + dy * dy || 1)));
      const dist = (u - k * dx) ** 2 + (v - k * dy) ** 2;
      if (dist > max) {
        max = dist;
        split = i;
      }
    }
    if (split !== -1) {
      keep.add(split);
      segments.push([a, split], [split, b]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}
