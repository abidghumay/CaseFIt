// Emit JSON on stdout. An optional baseline entry uses its own compiler and solver.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as current from '@casefit/physics';

const previous = process.argv[2] ? await import(pathToFileURL(resolve(process.argv[2])).href) : null;
const options = { mode: 'stress_test', steps: 97 };
const rows = [];
// Within one scientific version a performance edit must preserve the entire
// result, including all typed arrays, rejected steps, hashes and risk flags.
const exact =
  previous?.ENHANCED_VERSION === current.ENHANCED_VERSION &&
  previous?.ENGINE_VERSION === current.ENGINE_VERSION;
const identical = { enhanced: 0, original: 0, isolated: 0, fine: 0 };
function check(group, actual, expected) {
  assert.deepStrictEqual(actual, expected);
  identical[group]++;
}
let maxChangeRh = 0,
  maxChangeK = 0,
  maxMarginChangeK = 0,
  maxResidualKgS = 0;
for (const open of [true, false]) {
  const prior = previous?.galleryTrials(open);
  const original = current.galleryTrials(open, false);
  const enhanced = current.galleryTrials(open);
  for (const t of enhanced) {
    const { position, stress, variant, scenario, layout } = t;
    const m = current.compile(layout);
    const r = current.simulate(m, scenario, options);
    const a = r.cases['case-a'];
    assert.equal(r.coverage.completedS, 86400);
    assert.equal(r.coverage.samples, 97);
    assert.equal(r.status, stress === 'cold' ? 'unsupported' : 'completed');
    maxResidualKgS = Math.max(maxResidualKgS, r.diagnostics.maxDryAirResidualKgS);
    const row = {
      open,
      position,
      stress,
      variant,
      runId: r.inputHash,
      status: r.status,
      peakRh: r.status === 'completed' ? a.rhRange.max : null,
      peakK: r.status === 'completed' ? a.tempRangeK.max : null,
      marginK: a.surface.minMarginK,
      riskS: a.surface.firstRiskS,
      luxHours: a.luxHours,
      accepted: r.diagnostics.accepted,
      rejected: r.diagnostics.rejected,
    };
    if (previous) {
      const trial = prior.find(
        (q) => q.position === position && q.variant === variant && q.stress === stress,
      );
      const priorModel = previous.compile(trial.layout);
      const old = previous.simulate(priorModel, trial.scenario, options);
      if (exact) {
        assert.deepStrictEqual(m, priorModel);
        check('enhanced', r, old);
      }
      assert.equal(old.coverage.samples, 97);
      assert.equal(old.coverage.completedS, 86400);
      const series = old.cases['case-a'];
      row.previous = {
        runId: old.inputHash,
        status: old.status,
        peakRh: old.status === 'completed' ? series.rhRange.max : null,
        peakK: old.status === 'completed' ? series.tempRangeK.max : null,
        marginK: series.surface.minMarginK,
        riskS: series.surface.firstRiskS,
        luxHours: series.luxHours,
        accepted: old.diagnostics.accepted,
        rejected: old.diagnostics.rejected,
      };
    }
    if (stress === 'cold') {
      assert.equal(row.riskS, 0);
      assert.ok(row.marginK < 0);
    } else {
      const before = original.find(
        (o) => o.position === position && o.stress === stress && o.variant === variant,
      );
      // Isolate lining/control effects with today's solver and weather. The
      // separate previous column compares both complete, versioned pipelines.
      const old = current.simulate(current.compile(before.layout), before.scenario, options);
      if (exact)
        check('original', old, previous.simulate(previous.compile(before.layout), before.scenario, options));
      assert.equal(old.status, 'completed');
      row.withoutLiningOrLocalControl = {
        runId: old.inputHash,
        peakRh: old.cases['case-a'].rhRange.max,
        peakK: old.cases['case-a'].tempRangeK.max,
      };
      if (variant === 'reference') {
        // Isolate each new assumption under the same weather and schedule.
        row.isolated = {};
        for (const change of ['localControl', 'thermalLining', 'bufferedLining']) {
          const candidate = structuredClone(before.layout);
          if (change === 'localControl') candidate.environment.equipment[0].rhControl = 'local';
          else {
            candidate.environment.linings = structuredClone(layout.environment.linings);
            if (change === 'thermalLining') delete candidate.environment.linings[0].buffer;
          }
          const component = current.simulate(current.compile(candidate), scenario, options);
          if (exact)
            check('isolated', component, previous.simulate(previous.compile(candidate), scenario, options));
          assert.equal(component.status, 'completed');
          const series = component.cases['case-a'];
          row.isolated[change] = {
            runId: component.inputHash,
            peakRh: series.rhRange.max,
            peakK: series.tempRangeK.max,
          };
        }
        const fine = current.simulate(m, scenario, { ...options, maxStepSeconds: 15 });
        if (exact)
          check(
            'fine',
            fine,
            previous.simulate(previous.compile(layout), scenario, { ...options, maxStepSeconds: 15 }),
          );
        assert.equal(fine.status, 'completed');
        const b = fine.cases['case-a'];
        maxChangeRh = Math.max(maxChangeRh, Math.abs(a.rhRange.max - b.rhRange.max));
        maxChangeK = Math.max(maxChangeK, Math.abs(a.tempRangeK.max - b.tempRangeK.max));
        maxMarginChangeK = Math.max(maxMarginChangeK, Math.abs(a.surface.minMarginK - b.surface.minMarginK));
      }
    }
    rows.push(row);
  }
}
assert.ok(maxResidualKgS < 1e-7);
// Numerical regression bounds for these synthetic fixtures, in RH fraction and K.
assert.ok(maxChangeRh < 0.0001 && maxChangeK < 0.01 && maxMarginChangeK < 0.01);
assert.equal(rows.filter((r) => r.withoutLiningOrLocalControl).length, 100);
if (previous) assert.equal(new Set(rows.map((r) => r.previous.runId)).size, 120);
assert.equal(rows.filter((r) => r.riskS !== null).length, 20);
assert.equal(rows.length, 120);
if (exact) assert.deepStrictEqual(identical, { enhanced: 120, original: 100, isolated: 60, fine: 20 });
assert.equal(new Set(rows.map((r) => r.runId)).size, rows.length);
console.log(
  JSON.stringify(
    {
      previous: previous?.ENHANCED_VERSION ?? null,
      current: current.ENHANCED_VERSION,
      paired: rows.filter((r) => r.previous).length,
      identical: exact ? identical : undefined,
      matched: rows.filter((r) => r.withoutLiningOrLocalControl).length,
      risk: rows.filter((r) => r.riskS !== null).length,
      maxResidualKgS,
      referenceStepComparison: { maxChangeRh, maxChangeK, maxMarginChangeK },
      rows,
    },
    null,
    2,
  ),
);
