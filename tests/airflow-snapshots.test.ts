import { describe, it, expect } from 'vitest';
import aOpen from '../app/ui/public/airflow/A-open.json';
import bOpen from '../app/ui/public/airflow/B-open.json';
import aClosed from '../app/ui/public/airflow/A-closed.json';
import bClosed from '../app/ui/public/airflow/B-closed.json';
import { gallery, checkAirflow } from '@casefit/physics';

describe('CFD handoff', () => {
  for (const pos of ['A', 'B'] as const)
    for (const open of [false, true]) {
      const name = pos + (open ? '-open' : '-closed');
      it('matches generated field ' + name + ' only to its own run', () => {
        const { snapshot } = gallery(pos, open);
        const match = pos === 'A' ? (open ? aOpen : aClosed) : (open ? bOpen : bClosed);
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
    }
});
