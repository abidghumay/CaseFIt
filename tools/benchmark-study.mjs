// Measure the complete synchronous workload of the study worker, including
// venue preparation and every placement. No UI, result cache or CFD solver.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import * as current from '@casefit/physics';

if (!process.argv[2]) throw Error('Pass the baseline physics entry point as the first argument');
const baseline = await import(pathToFileURL(resolve(process.argv[2])).href);
assert.equal(baseline.ENHANCED_VERSION, current.ENHANCED_VERSION);
assert.equal(baseline.ENGINE_VERSION, current.ENGINE_VERSION);
// An even number of measured pairs gives each engine the same number of first runs.
const warmups = 1,
  runs = Number(process.argv[3] ?? 4);
if (!Number.isSafeInteger(runs) || runs < 2 || runs % 2 !== 0)
  throw Error('Pass an even number of timed pairs (at least 2)');
const engines = [
  { label: 'before', engine: baseline, trials: [] },
  { label: 'after', engine: current, trials: [] },
];
for (let i = 0; i < warmups + runs; i++) {
  const results = [];
  for (const { engine, trials } of engines) {
    const start = performance.now();
    const open = engine.runGalleryStudy(true);
    const middle = performance.now();
    const closed = engine.runGalleryStudy(false);
    const end = performance.now();
    trials.push({ openMs: middle - start, closedMs: end - middle, totalMs: end - start });
    assert.equal(open.length, 60);
    assert.equal(closed.length, 60);
    results.push({ open, closed });
  }
  assert.deepStrictEqual(results[0], results[1]);
  engines.reverse();
}
function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[middle - 1] + sorted[middle]) / 2;
}
function summarize(trials) {
  const medianMs = median(trials.slice(warmups).map((t) => t.totalMs));
  return { medianMs, warmup: trials[0], runs: trials.slice(warmups) };
}
const timings = Object.fromEntries(engines.map(({ label, trials }) => [label, summarize(trials)]));
// Retain each pair so changes in machine load across the run are visible.
const changes = timings.after.runs.map((t, i) => 100 * (t.totalMs / timings.before.runs[i].totalMs - 1));
const paired = {
  medianChangePct: median(changes),
  fasterPairs: changes.filter((change) => change < 0).length,
  changesPct: changes,
};
console.log(
  JSON.stringify(
    { node: process.version, version: current.ENHANCED_VERSION, warmups, runs, timings, paired },
    null,
    2,
  ),
);
