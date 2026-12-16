import type { Point2D } from '@casefit/contracts';
import type { Draft } from '@casefit/studio';
import { objects } from './catalog.js';

// Illustrative mounted sizes (metres) and masses (kg). These are part of the
// synthetic exercise only and confer no measurements or verified requirements.
const mounts = [
  [0.54, 0.68, 0.42, 8],
  [0.82, 0.32, 0.58, 3],
  [0.58, 0.84, 0.52, 7],
  [0.38, 0.62, 0.38, 2],
  [0.74, 0.6, 0.25, 4],
  [0.56, 0.46, 0.56, 3],
  [0.78, 0.64, 0.22, 9],
  [0.86, 0.25, 0.42, 2],
  [0.56, 0.82, 0.56, 11],
] as const;
const vitrine = { widthM: 1.28, heightM: 1.16, depthM: 1.04, baseM: 0.82, rotationDeg: 0 };

export function museumIndex(id: string): number | undefined {
  const match = /^museum-(0|[1-9]\d*)$/.exec(id);
  if (!match) return undefined;
  const i = Number(match[1]);
  return objects[i] && mounts[i] ? i : undefined;
}

// Check the entire circumscribed circle, so even an indented wall cannot
// intersect a corner. The crossing count handles either polygon winding.
function inside({ xM: x, yM: y }: Point2D, polygon: Point2D[]) {
  let inRoom = false;
  const clearance = Math.hypot(vitrine.widthM, vitrine.depthM) / 2 + 0.1;
  for (const [i, a] of polygon.entries()) {
    const b = polygon[(i + 1) % polygon.length]!;
    const dx = b.xM - a.xM,
      dy = b.yM - a.yM;
    const u = x - a.xM,
      v = y - a.yM;
    if (a.yM > y !== b.yM > y && u < (v * dx) / dy) inRoom = !inRoom;
    const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(u - t * dx, v - t * dy) < clearance) return false;
  }
  return inRoom;
}

type Layout = Draft['plan']['layout'];
function* positions({ zones, environment }: Layout) {
  for (const { zoneId, polygonM, ceilingHeightM } of zones) {
    if (ceilingHeightM < vitrine.baseM + vitrine.heightM) continue;
    const xs = polygonM.map((p) => p.xM),
      ys = polygonM.map((p) => p.yM);
    const left = Math.min(...xs),
      bottom = Math.min(...ys);
    const width = Math.max(...xs) - left,
      depth = Math.max(...ys) - bottom;
    // Try balanced rows first, then a staggered grid for edited floor plans.
    const slots: [number, number][] = [
      [0.375, 0.15],
      [0.625, 0.15],
      [0.5, 0.625],
      [0.125, 0.15],
      [0.875, 0.15],
    ];
    for (const x of [0.125, 0.375, 0.625, 0.875]) slots.push([x, 0.85]);
    for (let row = 0; row < 9; row++)
      for (let col = 0; col < 12; col++) slots.push([(col + (row % 2) / 2 + 0.5) / 12, (row + 0.5) / 9]);
    for (const [x, y] of slots) {
      const xM = Number((left + width * x).toFixed(2)),
        yM = Number((bottom + depth * y).toFixed(2));
      if (!inside({ xM, yM }, polygonM)) continue;
      if (environment.equipment.some((p) => Math.hypot(p.xM - xM, p.yM - yM) < 1.6)) continue;
      // Reserve a gap around existing cases, including rotated ones.
      const occupied = environment.placements.some((p) => {
        const angle = (p.rotationDeg * Math.PI) / 180;
        const c = Math.abs(Math.cos(angle)),
          s = Math.abs(Math.sin(angle));
        return (
          Math.abs(xM - p.xM) < (vitrine.widthM + c * p.widthM + s * p.depthM) / 2 + 0.6 &&
          Math.abs(yM - p.yM) < (vitrine.depthM + s * p.widthM + c * p.depthM) / 2 + 0.6
        );
      });
      if (!occupied) yield { zoneId, xM, yM };
    }
  }
}

/** Call inside the studio change callback on its cloned draft. */
export function addCollection(draft: Draft, indices: number[]): void {
  if (!draft.synthetic) throw Error('Illustrative objects are available only in synthetic exhibitions.');
  const source = draft.plan.layout;
  const fresh = [...new Set(indices)].filter((i) => {
    if (!Number.isInteger(i) || !objects[i] || !mounts[i]) throw Error('Unknown museum object.');
    return !source.objects.some((o) => o.objectId === 'museum-' + i);
  });
  if (!fresh.length) return;
  if (source.cases.length + fresh.length > 32 || source.objects.length + fresh.length > 40)
    throw Error('This selection exceeds the plan limit of 32 cases or 40 objects.');

  // Stage the changed arrays together so lack of floor space never leaves
  // partially imported cases or detached objects behind.
  const layout = {
    ...source,
    cases: [...source.cases],
    objects: [...source.objects],
    environment: { ...source.environment, placements: [...source.environment.placements] },
  };
  const slots = positions(layout);
  for (const i of fresh) {
    const slot = slots.next();
    if (slot.done) throw Error('No room for this selection. Free up floor space or choose fewer objects.');
    const { zoneId, xM, yM } = slot.value;
    let n = layout.cases.length + 1;
    while (layout.cases.some((c) => c.caseId === 'vitrine-' + n || c.configurationId === 'cfg-vitrine-' + n))
      n++;
    const caseId = 'vitrine-' + n;
    layout.cases.push({
      caseId,
      zoneId,
      label: 'Vitrine ' + String(n).padStart(2, '0'),
      configurationId: 'cfg-vitrine-' + n,
      interiorDimensionsM: { widthM: 1.1, heightM: 1.04, depthM: 0.9 },
      volumeM3: 1.0296,
      uaWK: 1.5,
      leakageAch: 0.2,
      thermalMassJK: 15000,
      maxLoadKg: 80,
      evidenceIds: [],
    });
    layout.environment.placements.push({ caseId, xM, yM, ...vitrine });
    const [widthM, heightM, depthM, weightKg] = mounts[i]!;
    layout.objects.push({
      objectId: 'museum-' + i,
      label: objects[i]!.title,
      collectionsRecordId: 'DEMO-' + String(i + 1).padStart(2, '0'),
      mountedDimensionsM: { widthM, heightM, depthM },
      requiredClearOpeningM: { widthM, heightM },
      allowedOrientation: 'straight_in_fixed',
      weightKg,
      displayInterval: { ...draft.plan.interval },
      assignedCaseId: caseId,
      pinned: true,
    });
  }
  draft.plan.layout = layout;
}
