// Run from the repository root after a workspace build.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createSharedIntegrationFixture } from '@casefit/contracts';
import { ENGINE_VERSION } from '@casefit/physics';
import * as current from '@casefit/optimizer';

const baseline = process.argv[2] ? await import(pathToFileURL(resolve(process.argv[2]))) : null;
const config = { maxTimeMs: 30000, maxStates: 5000, maxCandidates: 100 };
const cases = [
  ['shared-90d', 1, 90],
  ['four-objects-7d', 4, 7],
  ['four-objects-90d', 4, 90],
  ['scheduled-7d', 4, 7, true],
];
function workload(n, days, scheduled) {
  const { plan, clauses, evidence } = createSharedIntegrationFixture();
  const layout = plan.layout;
  if (n > 1)
    evidence.find((e) => e.caseId === 'case-b' && e.metric === 'clear_opening').measuredClearOpeningM.widthM =
      0.86;
  if (scheduled)
    layout.environment = {
      sources: [
        {
          id: 'visitors',
          zoneId: 'zone-1',
          xM: 2,
          yM: 3,
          sensibleW: 4,
          moistureKgS: 1e-7,
          schedule: Array.from({ length: days }, (_, i) => ({
            startS: i * 86400 + 28800,
            endS: i * 86400 + 36000,
            fraction: 1,
          })),
        },
      ],
    };
  const interval = {
    start: plan.interval.start,
    end: new Date(Date.parse(plan.interval.start) + days * 86400000).toISOString(),
  };
  const original = layout.objects[0];
  layout.objects = Array.from({ length: n }, (_, i) => ({
    ...original,
    objectId: 'object-' + i,
    displayInterval: interval,
  }));
  const limits = layout.objects.flatMap((o) =>
    clauses.map((c) => ({
      ...c,
      clauseId: c.clauseId + '-' + o.objectId,
      objectId: o.objectId,
      effectiveDates: interval,
    })),
  );
  const scenario = {
    scenarioId: 'synthetic-room',
    provenance: 'representative_synthetic',
    startUtc: interval.start,
    weather: [],
    modelVersion: ENGINE_VERSION,
    timestepSeconds: 900,
    seed: 0,
    unsupportedConditions: [],
  };
  return [layout, limits, evidence, [scenario]];
}
for (const [label, n, days, scheduled] of cases) {
  const inputs = workload(n, days, scheduled);
  const timings = {};
  let expected;
  function measure([name, api], warm) {
    const t = performance.now();
    const { validation: assessment, optimization: r } = api.assessAndOptimize
      ? api.assessAndOptimize(...inputs, config)
      : { validation: api.assessLayout(...inputs), optimization: api.optimize(...inputs, config) };
    const ms = performance.now() - t;
    assert.equal(r.verification, 'complete');
    assert.equal(r.candidates.length, n === 1 ? 1 : 16);
    if (scheduled) assert.ok(assessment.scenarios[0].ranges['case-c'].temperatureK.max > 293.3);
    const result = {
      current: assessment.overallStatus,
      ranges: assessment.scenarios[0].ranges,
      plans: r.candidates.map((c) => [
        c.assignments,
        c.validation.overallStatus,
        c.validation.scenarios.map((s) => [s.inputHash, s.completedS, s.ranges, s.electricalJ]),
        c.objectiveScores,
      ]),
    };
    expected ??= result;
    assert.deepEqual(result, expected);
    const record = (timings[name] ??= {
      ms: [],
      candidates: r.candidates.length,
      simulations: r.diagnostics.simulations,
      reuses: r.diagnostics.simulationReuses,
    });
    if (!warm) record.ms.push(+ms.toFixed(2));
  }
  const versions = baseline
    ? [
        ['before', baseline],
        ['after', current],
      ]
    : [['current', current]];
  for (let i = 0; i <= 5; i++) {
    for (const pair of versions) measure(pair, i === 0);
    versions.reverse();
  }
  for (const record of Object.values(timings)) record.medianMs = record.ms.slice().sort((a, b) => a - b)[2];
  console.log(JSON.stringify({ label, ...timings }));
}
