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
const warmups = 1,
  runs = 4;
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
function summarize(trials) {
  const times = trials
    .slice(warmups)
    .map((t) => t.totalMs)
    .sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  const medianMs = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
  return { medianMs, warmup: trials[0], runs: trials.slice(warmups) };
}
const timings = Object.fromEntries(engines.map(({ label, trials }) => [label, summarize(trials)]));
console.log(
  JSON.stringify(
    { node: process.version, version: current.ENHANCED_VERSION, warmups, runs, timings },
    null,
    2,
  ),
);
