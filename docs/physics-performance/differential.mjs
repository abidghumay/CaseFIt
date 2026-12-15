// Run from the Codegeist_hackathon root with the saved corrected build.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const load = path => import(pathToFileURL(resolve('packages/physics/dist', path)).href);
const old = await load('corrected/index.js');
const current = await load('index.js');
let tests = 0;
const statuses = {};
function compare(layout, scenario) {
  const a = old.compile(layout), b = current.compile(layout);
  assert.deepStrictEqual(a, b);
  const options = { mode: 'stress_test', steps: 11, maxStepSeconds: 45 };
  const before = old.simulate(a, scenario, options);
  const after = current.simulate(b, scenario, options);
  assert.deepStrictEqual(after, before);
  assert.notEqual(after.status, 'numerical_failure');
  statuses[after.status] = (statuses[after.status] || 0) + 1;
  tests++;
}
for (const size of [1, 1.6, 2, 3, 5, 13]) {
  for (const kind of ['two rooms', 'wind', 'sealed', 'solar', 'no network', 'event']) {
    const {layout, scenario} = current.galleryInputs('A', true);
    const env = layout.environment;
    env.cellSizeM = size;
    env.placements[0].rotationDeg = 27;
    scenario.timestepSeconds = 60;
    if (size === 5) layout.zones[0].polygonM.reverse();
    const [east, north] = env.openings;
    for (const [i,w] of scenario.weather.entries()) {
      w.timestamp = new Date(Date.parse(scenario.startUtc) + i * 180000).toISOString();
      w.outdoorTempK = 295 + i % 5;
    }
    if (kind === 'two rooms') {
      const main = layout.zones[0];
      layout.zones.push({ ...main, zoneId: 'other', polygonM: main.polygonM.map(p => ({xM:p.xM+12,yM:p.yM+1})) });
      env.openings = [{ ...east, widthM: 4, toZoneId: 'other' }, { ...east, id: 'exit', xM:24, zoneId:'other'}];
    }
    if (kind === 'wind') {
      for (const [i,w] of scenario.weather.entries()) Object.assign(w,{windSpeedMs:0.3,windFromDeg:i*90});
      for(const port of env.openings) port.windCoefficient=0.5;
    }
    if (kind === 'sealed') {
      env.openings = [east];
      east.schedule = [{startS:0,endS:157,fraction:1}];
    }
    if (kind === 'solar') {
      Object.assign(env.site, {latitude:0,longitude:90});
      Object.assign(east,{widthM:7,sillM:0,heightM:4,openFraction:0,visibleTransmittance:1});
      for (const w of scenario.weather) Object.assign(w,{dniWm2:500,dhiWm2:0});
    }
    if (kind === 'no network') {
      env.vents = [];
      env.openings = [];
    }
    if (kind === 'event') {
      north.schedule = [{startS:0,endS:85,fraction:1},{startS:181,endS:510,fraction:0.4}];
      env.vents[0].schedule = [{startS:0,endS:45,fraction:0.1},{startS:95,endS:400,fraction:0.9}];
    }
    compare(layout, scenario);
  }
}
assert.equal(statuses.completed, 30);
assert.equal(statuses.unsupported, 6);
console.log({exactMatches:tests,statuses});
