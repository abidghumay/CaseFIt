import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { localAccess, starter, saveRevision, libraryProposals } from '@casefit/studio';
import { compile } from '@casefit/physics';
import { readDxf, scaledRooms, importedLayout, extent } from '../app/ui/src/drawing';
import { detectRooms } from '../app/ui/src/detectRooms';
import { dailySwing } from '../packages/optimizer/src/validator';

const file = readFileSync('app/ui/src/east-gallery.dxf', 'utf8');
it('rebuilds adjacent nonrectangular gallery rooms with their true metric area and stable IDs', () => {
  const d = starter(localAccess);
  const drawing = readDxf(file);
  expect(drawing.factor).toBe(0.001);
  const rooms = scaledRooms(drawing, [0, 1], drawing.factor!);
  expect(rooms[1]!.polygonM[4]).toEqual({ xM: 8, yM: 14 });
  const layout = importedLayout(d, rooms, 3.75, false);
  expect(d.plan.layout.zones.length).toBe(1);
  expect(compile(layout).zones.map((z) => z.floorAreaM2)).toEqual([96, 64]);
  expect(layout.zones[0]!.ceilingHeightM).toBe(3.75);
  expect(layout.environment.placements).toEqual(d.plan.layout.environment.placements);
  d.plan.layout = layout;
  expect(saveRevision(undefined, d, 0, localAccess, 'now').draft.plan.layout.zones).toEqual(layout.zones);
  expect(() => importedLayout(d, [rooms[0]!, rooms[0]!], 4, false)).toThrow(/overlap/i);
  expect(() => scaledRooms(drawing, [0], 0)).toThrow(/scale/);
  expect(() => importedLayout(d, rooms, 1, false)).toThrow(/ceiling/);
});
function dxf(...body: (string | number)[]) {
  return [0, 'SECTION', 2, 'ENTITIES', ...body, 0, 'ENDSEC', 0, 'EOF'].join('\n');
}
it('walks shared LINE segments, removes the survey offset and requires units if missing', () => {
  const segments = [
    [0, 0, 1, 0],
    [1, 0, 2, 0],
    [2, 0, 2, 1],
    [2, 1, 1, 1],
    [1, 1, 0, 1],
    [0, 1, 0, 0],
    [1, 1, 1, 0],
  ];
  const drawing = readDxf(
    dxf(...segments.flatMap(([a, b, c, d]) => [0, 'LINE', 10, 1000 + a!, 20, b!, 11, 1000 + c!, 21, d!])),
  );
  expect(drawing.outlines.length).toBe(2);
  expect(drawing.factor).toBeUndefined();
  const rooms = scaledRooms(drawing, [0, 1], 0.3048);
  expect(extent(rooms.flatMap((r) => r.polygonM)).w).toBe(0.6096);
});
it('never approximates curved, open or nonplanar polylines as closed CAD rooms', () => {
  const vertices = [10, 0, 20, 0, 10, 5, 20, 0, 10, 5, 20, 5];
  for (const tags of [
    [70, 1, 42, 1],
    [70, 0],
    [70, 1, 230, -1],
    [70, 1, 67, 1],
  ]) {
    expect(() => readDxf(dxf(0, 'LWPOLYLINE', 90, 3, ...tags, ...vertices))).toThrow();
  }
  expect(() => readDxf('bad drawing')).toThrow();
  const old = readDxf(
    dxf(
      0,
      'POLYLINE',
      70,
      1,
      0,
      'VERTEX',
      10,
      0,
      20,
      0,
      0,
      'VERTEX',
      10,
      5,
      20,
      0,
      0,
      'VERTEX',
      10,
      5,
      20,
      5,
      0,
      'SEQEND',
    ),
  );
  expect(old.outlines[0]!.points.length).toBe(3);
});
it('offers an explicit re-stage when old positions cannot fit the new outline', () => {
  const d = starter(localAccess);
  const rooms = scaledRooms(readDxf(file), [0], 0.0005);
  expect(() => importedLayout(d, rooms, 4, false)).toThrow();
  expect(importedLayout(d, rooms, 4, false, true).environment.placements.length).toBe(3);
});
it('traces the interiors of two enclosed regions and rejects open walls', () => {
  const width = 120,
    height = 80,
    data = new Uint8ClampedArray(width * height * 4).fill(255);
  function ink(x: number, y: number) {
    data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  for (let y = 10; y <= 70; y++)
    for (let x = 10; x <= 110; x++) if (y === 10 || y === 70 || x === 10 || x === 60 || x === 110) ink(x, y);
  ink(30, 35);
  const pixels = { width, height, data } as ImageData;
  const r = detectRooms(pixels);
  expect(r.outlines).toHaveLength(2);
  expect(extent(r.outlines[0]!.points)).toEqual({ x: 11, y: 10, w: 49, h: 59 });
  expect(r.outlines[0]!.points).toHaveLength(4);
  data.fill(255, 10 * width * 4, 11 * width * 4);
  expect(() => detectRooms(pixels)).toThrow(/enclosed/);
});
it('offers separate proposals without changing existing lender terms or approving them', () => {
  const d = starter(localAccess);
  const obj = d.plan.layout.objects[0]!;
  let n = 0;
  const clauses = libraryProposals(obj, d.clauses, () => String(n++));
  expect(clauses).toHaveLength(6);
  expect(clauses.every((c) => c.state === 'proposed')).toBe(true);
  expect(libraryProposals(obj, clauses, () => String(n++))).toEqual([]);
  expect(d.clauses[0]!.bounds.min).toBe(0.48);
});
it('uses rolling windows including endpoints, drops older data and rejects corrupt coverage', () => {
  const times = Array.from({ length: 50 }, (_, i) => 3600 * i);
  const data = times.map(() => 1);
  data[23] = 0;
  data[47] = 3;
  expect(dailySwing(times, data, 0, 49 * 3600)).toBe(3);
  data[47] = 1;
  data[48] = 3;
  expect(dailySwing(times, data, 0, 49 * 3600)).toBe(2);
  expect(dailySwing(times, data, 0, 45 * 3600)).toBe(1);
  expect(dailySwing(times, data, 0, 55 * 3600)).toBeUndefined();
  const incomplete = [...times];
  incomplete[20]! += 900;
  expect(dailySwing(incomplete, data, 0, 49 * 3600)).toBeUndefined();
  data[20] = NaN;
  expect(dailySwing(times, data, 0, 49 * 3600)).toBeUndefined();
});

it('preserves measured geometry through a scaled imperial outline with survey coordinates', () => {
  const v = [10, 10000, 20, 600, 10, 10040, 20, 600, 10, 10040, 20, 620, 10, 10000, 20, 620];
  const source = readDxf(dxf(0, 'LWPOLYLINE', 90, 4, 70, 1, ...v));
  expect(scaledRooms(source, [0], 0.3048)[0]!.polygonM[2]).toEqual({ xM: 12.192, yM: 6.096 });
});

it('retains concave walls and ignores furniture inside a scanned room', () => {
  const width = 140,
    height = 120,
    data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (x >= 10 && x < 130 && y >= 10 && y < 110 && (x < 70 || y < 60) && !(x === 32 && y === 42)) continue;
      data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  const r = detectRooms({ data, width, height } as ImageData);
  const layout = importedLayout(starter(localAccess, false), scaledRooms(r, [0], 0.1), 4, false);
  expect(compile(layout).zones[0]!.floorAreaM2).toBeCloseTo(90);
  expect(layout.zones[0]!.polygonM).toHaveLength(6);
});
