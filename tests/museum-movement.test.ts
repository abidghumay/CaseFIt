import { expect, it } from 'vitest';
import { constrain, limits, pathTo } from '../app/ui/src/museum/movement.js';

const site = limits([
  { x: -3.6, z: -0.25 },
  { x: 0, z: -0.82 },
  { x: 3.6, z: -0.25 },
]);
it('keeps the viewer in front of the exhibits in the rotunda', () => {
  expect(constrain({ x: -19, z: -4 }, limits([]))).toEqual({ x: -4.96, z: 1.34 });
});
it('walks around a stand when the selected floor point lies behind it', () => {
  const start = { x: 0, z: 4 },
    end = { x: 0, z: -3 };
  const route = pathTo(start, end, site);
  expect(route.length).toBeGreaterThan(1);
  expect(route.at(-1)).toEqual(end);
  let from = start;
  for (const to of route) {
    for (let i = 0; i <= 30; i++) {
      const x = from.x + ((to.x - from.x) * i) / 30,
        z = from.z + ((to.z - from.z) * i) / 30;
      expect(constrain({ x, z }, site)).toEqual({ x, z });
    }
    from = to;
  }
});
it('projects a target inside a pedestal to its nearest edge', () => {
  const p = pathTo({ x: 0, z: 5 }, { x: 0.01, z: -0.6 }, site).at(-1)!;
  expect(p.z).toBeCloseTo(0.2);
  expect(constrain(p, site)).toEqual(p);
});
