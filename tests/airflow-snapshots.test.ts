import { describe, it, expect } from 'vitest';
import aOpen from '../app/ui/public/airflow/A-open.json';
import bOpen from '../app/ui/public/airflow/B-open.json';
import aClosed from '../app/ui/public/airflow/A-closed.json';
import bClosed from '../app/ui/public/airflow/B-closed.json';
import { compile, galleryInputs, gallery, checkAirflow, airflowSnapshot } from '@casefit/physics';

describe('CFD consistency', () => {
  const opts = { revision: 1, candidateId: 'A', planeM: 1, effectiveViscosityM2S: 0.02 };
  const { snapshot } = gallery('A', true);
  it('preserves the original obstacle when the editor moves the model', () => {
    const g = gallery('A', true);
    const { layout } = galleryInputs('A', true);
    layout.environment!.placements![0]!.yM = 1.5;
    expect(g.snapshot.obstacles[0]!.yM).toBe(4);
    expect(checkAirflow(g.snapshot, aOpen).field).toBeTruthy();
    expect(checkAirflow(airflowSnapshot(compile(layout), g.scenario, opts), aOpen).field).toBeNull();
  });
  it('rejects a changed snapshot body retaining its old ID', () => {
    expect(checkAirflow({ ...snapshot, revision: 2 }, aOpen).field).toBeNull();
  });
  it('declines an inactive supply', () => {
    const { layout, scenario } = galleryInputs('A', true);
    layout.environment!.vents![0]!.schedule = [{ startS: 1, endS: 25, fraction: 1 }];
    expect(() => airflowSnapshot(compile(layout), scenario, opts)).toThrow(/supply/i);
  });
  it('declines a scenario from a different model', () => {
    const g = gallery('A', true);
    expect(() => airflowSnapshot(g.model, { ...g.scenario, modelVersion: 'old' }, opts)).toThrow(/version/i);
  });
  it.each([
    ['no outlet', { eastKgPerSM: 0, northKgPerSM: 0 }],
    ['wrong balance', { relativeFluxError: 0.00499 }],
    ['wrong peak', { peakSpeedMs: 0 }],
    ['wrong mean', { meanSpeedMs: 0 }],
    ['wrong relaxation', { relaxationTime: 1.3 }],
    ['wrong target', { targetInletKgPerSM: 0.2 }],
  ] as const)('rejects %s', (_, changes) => {
    const diagnostics = { ...aOpen.diagnostics, ...changes };
    expect(checkAirflow(snapshot, { ...aOpen, diagnostics }).field === null).toBe(true);
  });
  it('rejects a closed outlet carrying flow even if the totals match', () => {
    const d = aClosed.diagnostics;
    const diagnostics = { ...d, northKgPerSM: 0.01, eastKgPerSM: d.eastKgPerSM - 0.01 };
    expect(checkAirflow(gallery('A', false).snapshot, { ...aClosed, diagnostics }).field === null).toBe(true);
  });
  it('rejects a stationary field with positive throughput', () => {
    const stopped = { ...aOpen, uMs: aOpen.uMs.map(() => 0), vMs: aOpen.vMs.map(() => 0) };
    expect(checkAirflow(snapshot, stopped).field === null).toBe(true);
  });
  it('rejects a mask from another position', () => {
    expect(checkAirflow(snapshot, { ...aOpen, solid: bOpen.solid }).field === null).toBe(true);
  });
  it('rejects stale metadata before reading any cells', () => {
    const stale = {
      ...bOpen,
      get uMs(): number[] {
        throw Error('read stale data');
      },
    };
    expect(checkAirflow(snapshot, stale).field).toBeNull();
  });
  it('rejects oversized grids before reading any cells', () => {
    const huge = {
      ...aOpen,
      nx: 300,
      ny: 200,
      dxM: 0.04,
      get uMs(): number[] {
        throw Error('oversized');
      },
    };
    expect(checkAirflow(snapshot, huge).field).toBeNull();
  });
});

describe('CFD handoff', () => {
  for (const pos of ['A', 'B'] as const)
    for (const open of [false, true]) {
      const name = pos + (open ? '-open' : '-closed');
      it('matches generated field ' + name + ' only to its own run', () => {
        const { snapshot } = gallery(pos, open);
        const match = pos === 'A' ? (open ? aOpen : aClosed) : open ? bOpen : bClosed;
        const result = checkAirflow(snapshot, match);
        expect(result.field?.diagnostics.relativeFluxError).toBeLessThan(0.005);
        expect(result.field?.solid.some(Boolean)).toBe(true);
        expect(result.field!.diagnostics.northKgPerSM > 0).toBe(open);
        expect(checkAirflow(gallery(pos, !open).snapshot, match).field).toBeNull();
        expect(checkAirflow(gallery(pos, open, true).snapshot, match).field).toBeNull();
        expect(checkAirflow(snapshot, { ...match, status: 'not_converged' }).field).toBeNull();
        expect(checkAirflow(snapshot, { ...match, uMs: [] }).field).toBeNull();
        expect(checkAirflow(snapshot, undefined).field).toBeNull();
      });
      it('represents the complete 1.4 m² gallery footprint in ' + name, () => {
        const saved = pos === 'A' ? (open ? aOpen : aClosed) : open ? bOpen : bClosed;
        expect(saved.solid.filter(Boolean).length * saved.dxM ** 2).toBeCloseTo(1.4, 10);
        const { snapshot } = gallery(pos, open);
        expect(checkAirflow(snapshot, saved, saved.dxM * 2).field === null).toBe(true);
      });
    }
});
