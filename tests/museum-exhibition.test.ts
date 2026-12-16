import { expect, it } from 'vitest';
import { assess, localAccess, parseDraft, saveRevision, starter } from '@casefit/studio';
import { objects } from '../app/ui/src/museum/catalog.js';
import { addCollection, museumIndex } from '../app/ui/src/museum/exhibition.js';

it('saves a full collection as an editor and checks the gallery without manufacturing evidence', () => {
  const access = { ...localAccess, verify: false };
  const original = starter(access);
  const draft = structuredClone(original);
  addCollection(
    draft,
    objects.map((_, i) => i),
  );
  const parsed = parseDraft(JSON.parse(JSON.stringify(draft)), access);
  const { cases, environment, objects: inventory } = parsed.plan.layout;
  expect(cases).toHaveLength(12);
  expect(environment.placements).toHaveLength(12);
  expect(environment.placements.filter((p) => p.yM === 6.8)).toHaveLength(4);
  expect(inventory).toHaveLength(10);
  expect(inventory[0]).toEqual(original.plan.layout.objects[0]);
  expect(cases.slice(0, 3)).toEqual(original.plan.layout.cases);
  expect(inventory.slice(1).map((o) => o.label)).toEqual(objects.map((o) => o.title));
  expect(new Set(inventory.map((o) => o.assignedCaseId)).size).toBe(10);
  expect(new Set(cases.map((c) => c.configurationId)).size).toBe(12);
  expect(cases.slice(3).every((c) => !c.evidenceIds.length)).toBe(true);
  expect(parsed.evidence).toEqual(original.evidence);
  expect(parsed.clauses).toEqual(original.clauses);
  const saved = saveRevision(undefined, parsed, 0, access, 'now');
  const { validation, optimization } = assess(saved.draft);
  expect(validation.overallStatus).toBe('conflicts_with_checked_conditions');
  expect(validation.unknowns).toContain('Add a requirement for each object.');
  expect(validation.scenarios).toHaveLength(1);
  expect(Object.keys(validation.scenarios[0]!.ranges)).toHaveLength(12);
  expect(optimization.candidates).toEqual([]);
  expect(() => saveRevision(undefined, parsed, 0, { ...access, edit: false }, 'now')).toThrow(/permission/);
});

it('preserves customized contents, moves and assignments when adding the same selections again', () => {
  const draft = starter(localAccess);
  addCollection(draft, [2, 2, 8]);
  const layout = draft.plan.layout;
  expect(layout.objects).toHaveLength(3);
  layout.objects[1]!.label = 'Custom title';
  layout.objects[1]!.assignedCaseId = 'case-a';
  layout.environment.placements[3]!.rotationDeg = 90;
  const before = structuredClone(draft);
  addCollection(draft, [8, 2, 2]);
  expect(draft).toEqual(before);
  addCollection(draft, [2, 4]);
  expect(draft.plan.layout.objects.slice(0, 3)).toEqual(before.plan.layout.objects);
  expect(draft.plan.layout.objects.map((o) => museumIndex(o.objectId))).toEqual([undefined, 2, 8, 4]);
  expect(() => parseDraft(draft, localAccess)).not.toThrow();
  for (const id of ['museum-', 'museum-01', 'museum-9', 'museum-1x', 'prefix-museum-1'])
    expect(museumIndex(id)).toBeUndefined();
});

it('rejects real plans, invalid selections and crowded rooms without partial changes', () => {
  const real = starter(localAccess, false);
  expect(() => addCollection(real, [1])).toThrow(/synthetic/);
  expect(real).toEqual(starter(localAccess, false));
  const draft = starter(localAccess);
  expect(() => addCollection(draft, [1, 99])).toThrow(/Unknown/);
  expect(draft).toEqual(starter(localAccess));
  draft.plan.layout.zones[0]!.ceilingHeightM = 1.7;
  const before = structuredClone(draft);
  expect(() => addCollection(draft, [1])).toThrow(/No room/);
  expect(draft).toEqual(before);
});
