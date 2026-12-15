import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import * as current from '@casefit/physics';
import { createSharedIntegrationFixture } from '@casefit/contracts';
import { compile, prepareVenue, simulate, gallery, galleryTrials } from '@casefit/physics';

const demo = gallery('A', true);
const base = createSharedIntegrationFixture().plan.layout;
const positions = [
  [1, 1],
  [1, 5],
  [9, 1],
  [9, 5],
];
const cases = positions.map((_, i) => ({ ...base.cases[0], caseId: 'bench-' + i }));
const layout = {
  ...base,
  objects: [],
  cases,
  environment: {
    cellSizeM: 2,
    mixingKgPerM2S: 0.009,
    placements: positions.map(([xM, yM], i) => ({
      xM,
      yM,
      caseId: cases[i].caseId,
      widthM: 1.4,
      depthM: 1,
      heightM: 1.2,
    })),
    equipment: demo.model.env.equipment,
    lights: positions.map(([xM, yM], i) => ({ ...demo.model.env.lights[0], xM, yM, id: 'light-' + i })),
    sources: demo.model.env.sources,
    rooms: demo.model.env.rooms,
  },
};
const configure = prepareVenue(layout.zones, 2);
const benchmark = compile(layout);
const options = { steps: 97, mode: 'interactive_preview' };
const four = { model: benchmark, scenario: { ...demo.scenario, initialCases: [] } };
const previous = process.argv[2] ? await import(pathToFileURL(resolve(process.argv[2])).href) : null;
const baseline = previous?.simulate;
const priorDemo = previous?.gallery('A', true);
const priorFour = previous && {
  model: previous.compile(layout),
  scenario: { ...priorDemo.scenario, initialCases: [] },
};
const priorConfigure = previous?.prepareVenue(layout.zones, 2);
const runs = Number(process.argv[4] ?? 30);
if (!Number.isSafeInteger(runs) || runs < 2 || runs % 2 !== 0)
  throw Error('Pass an even number of timed runs (at least 2)');
const warmups = 6;
const timings = {};
const paired = {};
function median(sorted) {
  const half = sorted.length / 2;
  return (sorted[half - 1] + sorted[half]) / 2;
}
function measure(name, current, previous) {
  const versions = previous
    ? [
        ['before', previous, []],
        ['after', current, []],
      ]
    : [['current', current, []]];
  // Alternate order so neither solver always runs after the other.
  for (let i = 0; i < warmups + runs; i++) {
    for (const [, fn, times] of versions) {
      const start = performance.now();
      const result = fn();
      times.push(performance.now() - start);
      if (result.status && result.status !== 'completed') throw Error(JSON.stringify(result.validityFlags));
    }
    versions.reverse();
  }
  for (const [version, , times] of versions) {
    const sorted = times.slice(warmups).sort((a, b) => a - b);
    timings[name + ' / ' + version] = {
      first: times[0],
      median: median(sorted),
      p95: sorted[Math.ceil(0.95 * runs) - 1],
    };
  }
  if (previous) {
    const samples = Object.fromEntries(versions.map(([label, , times]) => [label, times.slice(warmups)]));
    const changes = samples.after.map((t, i) => 100 * (t / samples.before[i] - 1));
    paired[name] = {
      fasterPairs: changes.filter((v) => v < 0).length,
      medianChangePct: median(changes.sort((a, b) => a - b)),
      ...samples,
    };
  }
}
const run = (solver, fixture) => solver(fixture.model, fixture.scenario, options);
console.log(process.version, 'ms,', warmups, 'warmups followed by', runs, 'measured runs per version');
measure('compile', () => compile(layout), previous && (() => previous.compile(layout)));
measure('place', () => configure(layout), previous && (() => priorConfigure(layout)));
for (const [name, fixture, old] of [
  ['24h four cases', four, priorFour],
  ['24h gallery A open', demo, priorDemo],
]) {
  measure(name, () => run(simulate, fixture), baseline && (() => run(baseline, old)));
}
// Each revision compiles its own layout and uses its own versioned weather.
const study = galleryTrials(true).find(
  (t) => t.position === 'A' && t.stress === 'normal' && t.variant === 'reference',
);
const enhanced = { model: compile(study.layout), scenario: study.scenario };
const priorStudy = previous
  ?.galleryTrials(true)
  .find((t) => t.position === 'A' && t.stress === 'normal' && t.variant === 'reference');
const priorEnhanced = previous && {
  model: previous.compile(priorStudy.layout),
  scenario: priorStudy.scenario,
};
measure(
  '24h A with lining + local RH',
  () => run(simulate, enhanced),
  previous && (() => run(baseline, priorEnhanced)),
);
const schedule = Array.from({ length: 2048 }, (_, i) => ({ startS: 2 * i, endS: 2 * i + 1, fraction: 0.5 }));
function sweep(engine) {
  let total = 0;
  for (let i = 0; i < 4096; i++) total += engine.level(schedule, i);
  assert.equal(total, 1024);
}
measure(
  '4096 schedule lookups',
  () => {
    sweep(current);
    return {};
  },
  previous &&
    (() => {
      sweep(previous);
      return {};
    }),
);
console.table(timings);
if (process.argv[3])
  writeFileSync(
    process.argv[3],
    JSON.stringify(
      {
        node: process.version,
        previous: previous?.ENHANCED_VERSION,
        current: current.ENHANCED_VERSION,
        runs,
        warmups,
        timings,
        paired,
      },
      null,
      2,
    ),
  );

if (baseline) {
  const limits = {
    tempK: 1e-6,
    humidityRatio: 1e-9,
    rhFraction: 1e-7,
    illuminanceLux: 1e-8,
    luxHours: 1e-6,
    electricalJ: 0.1,
    openingKgS: 1e-7,
  };
  const maxima = Object.fromEntries(Object.keys(limits).map((k) => [k, 0]));
  function difference(k, a, b) {
    if (a === null || b === null) return assert.equal(a, b);
    maxima[k] = Math.max(maxima[k], Math.abs(a - b));
  }
  const checks = {};
  for (const [name, pos, open, outage] of [
    ['four'],
    ['A', 'A', true],
    ['B', 'B', true],
    ['A_closed', 'A', false],
    ['B_closed', 'B', false],
    ['outage', 'A', true, true],
  ]) {
    const fixture = pos ? gallery(pos, open, outage) : four;
    const before = run(baseline, pos ? previous.gallery(pos, open, outage) : priorFour),
      after = run(simulate, fixture);
    assert.equal(after.status, 'completed');
    if (current.ENGINE_VERSION === previous.ENGINE_VERSION) assert.deepStrictEqual(after, before);
    assert.equal(after.status, before.status);
    assert.deepEqual(after.timestampsS, before.timestampsS);
    assert.deepEqual(after.validityFlags, before.validityFlags);
    for (const group of ['cells', 'cases']) {
      assert.deepEqual(Object.keys(after[group]), Object.keys(before[group]));
      for (const id in before[group]) {
        const a = before[group][id],
          b = after[group][id];
        for (const key of ['tempK', 'humidityRatio', 'rhFraction', 'illuminanceLux']) {
          if (a[key] === null || b[key] === null) assert.equal(a[key], b[key]);
          else {
            assert.equal(a[key].length, b[key].length);
            for (let i = 0; i < a[key].length; i++) difference(key, a[key][i], b[key][i]);
          }
        }
        difference('luxHours', a.luxHours, b.luxHours);
      }
    }
    difference('electricalJ', before.electricalJ, after.electricalJ);
    const d = after.diagnostics;
    for (const key of ['initialOpeningFlows', 'finalOpeningFlows']) {
      assert.equal(d[key].length, before.diagnostics[key].length);
      d[key].forEach((port, i) => {
        const old = before.diagnostics[key][i];
        assert.equal(old.id, port.id);
        for (const direction of ['inKgS', 'outKgS'])
          difference('openingKgS', old[direction], port[direction]);
      });
    }
    assert.ok(d.maxDryAirResidualKgS <= 1e-7);
    checks[name] = {
      accepted: d.accepted,
      rejected: d.rejected,
      lightingUpdates: d.lightingUpdates,
      solves: d.distributionSolves,
      reuses: d.distributionReuses,
      stageSolves: d.stageDistributionSolves,
      stageReuses: d.stageDistributionReuses,
      maxResidualKgS: d.maxDryAirResidualKgS,
    };
  }
  console.table(checks);
  console.log('Maximum absolute changes', maxima);
  // Changed equations and weather intentionally produce different values.
  for (const k in limits) {
    assert.ok(Number.isFinite(maxima[k]));
    if (current.ENGINE_VERSION === previous.ENGINE_VERSION)
      assert.ok(maxima[k] <= limits[k], k + ' changed beyond comparison tolerance');
  }
}
