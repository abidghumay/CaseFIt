import { canonicalStringify, computeCanonicalHash } from '@casefit/contracts';
import { z } from 'zod';
import { createAirflow, RHO, Unsupported } from './airflow.js';
import { balances } from './balances.js';
import { requireCompiled, type PhysicsModel } from './compiler.js';
import { nowMs, scenarioBudget } from './budget.js';
import { ScenarioSchema, invalid, parse, type PhysicalScenario } from './inputs.js';
import { createLighting } from './lighting.js';
import { rollingSwing, series } from './metrics.js';
import {
  dewPointFromW,
  isSupersaturated,
  relativeHumidityFromTW,
  SUPERSATURATION_LIMIT,
  validAirState,
} from './psychrometrics.js';
export type { CaseTimeSeries } from './metrics.js';

const Options = z.object({
  mode: z.enum(['interactive_preview', 'full_assessment', 'stress_test']),
  steps: z.number().int().min(2).max(1000000).default(24),
  maxStepSeconds: z.number().finite().positive().max(3600).default(60),
  toleranceK: z.number().finite().positive().default(0.0005),
  toleranceW: z.number().finite().positive().default(2e-7),
  timeoutMs: z.number().positive().max(60000).optional(),
});
export type SimulationOptions = z.input<typeof Options>;
// Absolute UTC milliseconds, with an exclusive end. These are reporting
// windows only, so they must not change solver steps or thermal results.
type LightWindow = { objectId: string; from: number; to: number };
type LightPeriod = {
  window: LightWindow;
  from: number;
  to: number;
  cell: number;
  transmission: number;
  min: number;
  max: number;
  luxHours: number;
};

// Clip accepted integration steps, including schedule changes between samples.
// Solar quadrature has a distinct incident level for each half of the step.
function integrateLight(
  periods: LightPeriod[],
  from: number,
  to: number,
  incident: ArrayLike<number | null>,
) {
  for (const p of periods) {
    if (from >= p.to || to <= p.from) continue;
    const atCase = incident[p.cell];
    if (atCase == null) continue;
    const lux = atCase * p.transmission;
    p.min = Math.min(p.min, lux);
    p.max = Math.max(p.max, lux);
    p.luxHours += (lux * (Math.min(to, p.to) - Math.max(from, p.from))) / 3600;
  }
}

function simulationHash(model: PhysicsModel, scenario: PhysicalScenario, options: SimulationOptions) {
  return computeCanonicalHash({
    modelHash: model.inputHash,
    scenario,
    options: { ...options, timeoutMs: undefined },
  });
}

export function simulate(model: PhysicsModel, scenario: PhysicalScenario, options: SimulationOptions) {
  return runSimulation(model, scenario, options, true);
}

// A study retains case histories only. Room air is still integrated, checked
// at every accepted state and included in step control and work limits.
export function simulateStudy(model: PhysicsModel, scenario: PhysicalScenario, steps: number) {
  return runSimulation(model, scenario, { mode: 'stress_test', steps }, false);
}

function runSimulation(
  model: PhysicsModel,
  scenario: PhysicalScenario,
  options: SimulationOptions,
  reportCells: boolean,
  windows?: LightWindow[],
) {
  const started = nowMs();
  requireCompiled(model);
  scenarioBudget(scenario);
  const m = model,
    s = parse(ScenarioSchema, scenario),
    o = parse(Options, options);
  const { steps, mode } = o,
    dt = s.timestepSeconds,
    end = (steps - 1) * dt;
  const deadline = started + (o.timeoutMs ?? 30000);
  const n = m.cells.length,
    N = n + m.cases.length;
  if (steps * (N + m.linings.length) > 3000000 || end / o.maxStepSeconds > 2000000)
    invalid('Run too large. Split horizon or reduce output frequency.');
  const start = Date.parse(s.startUtc ?? s.weather[0]?.timestamp ?? '2000-01-01T00:00:00Z');
  const weatherTimes = s.weather.map((w) => (Date.parse(w.timestamp) - start) / 1000);
  if (weatherTimes.some((time, i) => i > 0 && time <= weatherTimes[i - 1]!))
    invalid('Weather must be strictly ordered');
  const events = new Set<number>([...weatherTimes, end]);
  for (const item of [...m.sources, ...m.equipment, ...m.lights, ...m.openings, ...m.vents]) {
    for (const range of item.schedule ?? []) {
      events.add(range.startS);
      events.add(range.endS);
    }
  }
  const changes = [...events].filter((x) => x > 0).sort((a, b) => a - b);
  const links = m.cases.reduce((sum, c) => sum + c.contacts.length, 0) + m.faces.length;
  const work =
    N +
    links +
    m.objects.length +
    (windows?.length ?? 0) +
    m.equipment.length +
    m.sources.length +
    m.vents.length +
    m.openings.reduce((s, a) => s + a.paths.length, 0) +
    (m.lights.length + m.openings.length) * m.cases.length;
  if (
    work * Math.max(steps - 1, Math.ceil(end / o.maxStepSeconds), changes.filter((t) => t <= end).length) >
    200_000_000
  )
    invalid('Simulation work budget exceeded');
  const receivers = m.objects.map((obj) => {
    const transmission = m.env.objectLight?.find((x) => x.objectId === obj.objectId)?.transmission;
    const cell = m.cases.findIndex((c) => c.caseId === obj.assignedCaseId);
    const from = (Date.parse(obj.displayInterval.start) - start) / 1000;
    const to = (Date.parse(obj.displayInterval.end) - start) / 1000;
    const covered = !!(s.startUtc || s.weather.length) && from >= 0 && to <= end;
    return { objectId: obj.objectId, cell, from, to, covered, transmission, exposure: 0 };
  });
  const illuminated = receivers.filter((r) => r.transmission !== undefined && r.cell >= 0);
  const periods = windows?.flatMap((window) => {
    const receiver = receivers.find((r) => r.objectId === window.objectId);
    const from = (window.from - start) / 1000,
      to = (window.to - start) / 1000;
    if (
      !receiver?.covered ||
      receiver.transmission === undefined ||
      receiver.cell < 0 ||
      !(receiver.from <= from && from < to && to <= receiver.to)
    )
      return [];
    return [
      {
        window,
        from,
        to,
        cell: receiver.cell,
        transmission: receiver.transmission,
        min: Infinity,
        max: -Infinity,
        luxHours: 0,
      },
    ];
  });
  const initial = new Map(s.initialCases.map((c) => [c.caseId, c]));
  if (
    initial.size !== s.initialCases.length ||
    s.initialCases.some((i) => !m.cases.some((c) => c.caseId === i.caseId))
  )
    invalid('Invalid case initialization');
  const reasons = new Set(s.unsupportedConditions);
  const assumptions = new Set(m.env.assumptions);
  assumptions.add('Fixed reference air density. Room cells are well mixed.');
  if (s.weather.length && (weatherTimes[0]! > 0 || weatherTimes.at(-1)! < end))
    reasons.add('Incomplete weather coverage');
  if (s.modelVersion !== m.modelVersion) reasons.add('Scenario model version mismatch');
  if (m.cases.some((c) => !c.pose))
    assumptions.add('Unplaced case uses room area weights. Local light unavailable.');
  if (m.openings.some((a) => !a.toZoneId && a.solarGainFraction === undefined))
    assumptions.add('Unspecified solar gain omitted.');
  if (
    (!m.env.site || !s.weather.length) &&
    m.openings.some((a) => !a.toZoneId && (a.solarGainFraction ?? 0) > 0)
  )
    reasons.add('Solar gain requires site and weather data');
  if (m.lights.length || m.env.site)
    assumptions.add('Horizontal case-top light estimate. No interreflection or interior shadowing.');
  if (m.vents.length) assumptions.add('Prescribed vent flows exclude external plant power.');
  if (m.equipment.some((u) => u.cop === undefined))
    assumptions.add('Unknown equipment efficiency. Total electrical energy unavailable.');
  if (s.weather.length) assumptions.add('Weather held until next timestamp.');
  const rooms = new Map(m.zones.map((z) => [z.zoneId, z]));
  // Air temperatures and humidity ratios, optional (lining K, water kg) pairs, then J.
  const energy = 2 * (N + m.linings.length);
  let y = new Float64Array(energy + 1);
  [...m.cells, ...m.cases].forEach((c, i) => {
    const room = rooms.get(c.zoneId)!;
    const init = 'caseId' in c ? initial.get(c.caseId) : undefined;
    if (i >= n && !init) assumptions.add('Unspecified cases start at room conditions.');
    y[i] = init?.tempK ?? room.baselineTempK;
    y[i + N] = init?.humidityRatio ?? room.baselineHumidityRatio;
  });
  const cells = reportCells ? m.cells.map((c) => series(c.id, steps, false)) : [];
  const cases = m.cases.map((c) =>
    series(
      c.caseId,
      steps,
      !!c.pose &&
        (m.lights.length > 0 || !!m.env.site) &&
        !m.openings.some(
          (a) =>
            !a.toZoneId &&
            a.zoneId === c.zoneId &&
            (!m.env.site ||
              !s.weather.length ||
              a.visibleTransmittance === undefined ||
              a.diffuseFactor === undefined),
        ),
    ),
  );
  const all = cells.concat(cases);
  const firstReported = reportCells ? 0 : n;
  const tolerances = new Float64Array(energy);
  tolerances.fill(3 * o.toleranceK, 0, N);
  tolerances.fill(3 * o.toleranceW, N);
  if (m.linings.length)
    assumptions.add('Lumped lining temperature. Surface dew point screen excludes liquid water and frost.');
  if (m.equipment.some((u) => u.rhControl === 'local'))
    assumptions.add('Humidity control uses current local dry-bulb temperature.');
  for (const l of m.linings) {
    y[l.state] = l.initialTempK ?? y[l.air]!;
    tolerances[l.state] = 3 * o.toleranceK;
    tolerances[l.state + 1] = 3 * o.toleranceW * RHO * m.cases[l.index]!.volumeM3;
    if (l.buffer) {
      y[l.state + 1] = l.buffer.kgPerRh * l.buffer.initialRh;
      assumptions.add('Finite-rate linear moisture storage and constant latent heat.');
    }
    cases[l.index]!.surface = {
      tempK: new Float64Array(steps),
      storedKg: l.buffer ? new Float64Array(steps) : null,
      dewPointK: Array<number | null>(steps).fill(null),
      minMarginK: null,
      firstRiskS: null,
    };
  }
  const { prepare, rates, stableStep } = balances(m, s.pressurePa);
  const timestampsS = Float64Array.from({ length: steps }, (_, i) => i * dt);
  let t = 0,
    accepted = 0,
    rejected = 0,
    wIndex = -1,
    eventIndex = 0,
    h = o.maxStepSeconds,
    maxResidual = 0;
  // The zero tail clears case and moisture rates in the same copy as lighting.
  const heat = new Float64Array(2 * N),
    firstRate = new Float64Array(y.length),
    tmp = new Float64Array(y.length),
    k = new Float64Array(y.length);
  const full = new Float64Array(y.length),
    half = new Float64Array(y.length);
  let next = new Float64Array(y.length);
  const { prepare: prepareFlow, airflow, stats, result: flow } = createAirflow(m);
  let hasBalancedFlow = false;
  const lighting = createLighting(m);
  // Trial stages have separate working buffers. Rejected steps cannot
  // overwrite the last accepted flow diagnostics or its first derivative.
  const trialFlow = m.openings.length ? createAirflow(m) : null;
  const stateDependentLimit = m.openings.length > 0 || m.linings.length > 0;
  const trialHeat = new Float64Array(2 * N);
  const midLux = new Float64Array(m.cases.length),
    firstLux = midLux.slice(),
    secondLux = midLux.slice();
  let movingSun = false,
    stabilityLimit = Infinity;
  const hasSolar = !!m.env.site && m.openings.some((o) => !o.toZoneId);
  let lightingUpdates = 0;
  let light: ReturnType<typeof lighting> = { lux: [], power: 0 };
  function flagSupersaturation(id: string) {
    reasons.add('Supersaturation at ' + id + ' (condensation unsupported)');
  }
  const record = (index?: number) => {
    for (let i = 0; i < firstReported; i++) {
      const T = y[i]!,
        w = y[N + i]!;
      if (!validAirState(T, w)) throw new RangeError('Unphysical state at ' + m.cells[i]!.id);
      if (isSupersaturated(T, w, s.pressurePa)) flagSupersaturation(m.cells[i]!.id);
    }
    for (let i = firstReported; i < N; i++) {
      const T = y[i]!,
        w = y[N + i]!,
        a = all[i - firstReported]!;
      if (!validAirState(T, w)) throw new RangeError('Unphysical state at ' + a.caseId);
      const rh = relativeHumidityFromTW(T, w, s.pressurePa);
      if (rh > SUPERSATURATION_LIMIT) {
        a.supersaturationDetected = true;
        flagSupersaturation(a.caseId);
      }
      a.tempRangeK.min = Math.min(a.tempRangeK.min, T);
      a.tempRangeK.max = Math.max(a.tempRangeK.max, T);
      a.rhRange.min = Math.min(a.rhRange.min, rh);
      a.rhRange.max = Math.max(a.rhRange.max, rh);
      if (index !== undefined) {
        a.tempK[index] = T;
        a.humidityRatio[index] = w;
        a.rhFraction[index] = rh;
        if (a.illuminanceLux) a.illuminanceLux[index] = light.lux[i - n] ?? 0;
      }
    }
    for (const l of m.linings) {
      const surface = cases[l.index]!.surface!;
      const temp = y[l.state]!,
        stored = y[l.state + 1]!;
      if (!(temp >= 173 && temp <= 373 && stored >= 0 && stored <= (l.buffer?.kgPerRh ?? 0) + 1e-12))
        throw new RangeError('Unphysical lining state at ' + l.caseId);
      const dew = dewPointFromW(y[l.air + N]!, s.pressurePa);
      if (dew !== null) {
        surface.minMarginK = Math.min(surface.minMarginK ?? Infinity, temp - dew);
        if (temp <= dew + 1e-9) {
          surface.firstRiskS ??= t;
          reasons.add('Surface condensation possible at ' + l.caseId + ' (liquid water unsupported)');
        }
      }
      if (index !== undefined) {
        surface.tempK[index] = temp;
        surface.dewPointK[index] = dew;
        if (surface.storedKg) surface.storedKg[index] = stored;
      }
    }
  };
  function forcing() {
    while (wIndex + 1 < weatherTimes.length && weatherTimes[wIndex + 1]! <= t) wIndex++;
    const weather = s.weather[wIndex];
    if (!weather && s.weather.length) throw new Unsupported('Weather missing at run start');
    // Steps land exactly on each scheduled change. Only direct sun depends on
    // the moving solar position between changes. Airflow still depends on y.
    const changed = t === 0 || t === changes[eventIndex];
    movingSun = hasSolar && !!weather && weather.dniWm2 > 0;
    if (changed || movingSun) {
      heat.fill(0);
      light = lighting(t, start + t * 1000, weather, heat);
      lightingUpdates++;
      if (!Number.isFinite(light.power) || light.lux.some((v) => v !== null && !Number.isFinite(v)))
        throw new RangeError('Invalid lighting state');
      // Without direct sun this level holds until the next event. Integrate
      // once per event instead of revisiting every clause at each solver step.
      if (periods && !movingSun && t < end) {
        const until = changes[t === 0 ? 0 : eventIndex + 1]!;
        integrateLight(periods, t, until, light.lux);
      }
    }
    if (m.vents.length || m.openings.length) {
      if (changed) {
        prepareFlow(t, weather);
        if (t < end) trialFlow?.prepare(t, weather);
      }
      airflow(y);
      hasBalancedFlow = true;
      maxResidual = Math.max(maxResidual, flow.maxResidual);
    }
    // Both trials start at y. Even a rejected step can reuse this slope.
    if (t < end) {
      if (changed) prepare(t, weather);
      // With only scheduled vents the bound is constant within the event.
      if (changed || stateDependentLimit) stabilityLimit = stableStep(y, flow);
      rates(y, firstRate, flow, heat, light.power);
    }
  }
  function stage(input: Float64Array, out: Float64Array, at: number, lux: Float64Array, reuseLight = false) {
    const weather = s.weather[wIndex];
    // Schedules and weather are piecewise constant on this event interval.
    const f = trialFlow ? trialFlow.airflow(input) : flow;
    maxResidual = Math.max(maxResidual, f.maxResidual);
    if (movingSun && !reuseLight) {
      trialHeat.fill(0);
      const view = lighting(t, start + at * 1000, weather, trialHeat);
      lightingUpdates++;
      for (let i = 0; i < lux.length; i++) lux[i] = view.lux[i] ?? 0;
    }
    rates(input, out, f, movingSun ? trialHeat : heat, light.power);
  }
  function midpoint(
    input: Float64Array,
    out: Float64Array,
    step: number,
    slope: Float64Array,
    at: number,
    lux: Float64Array,
  ) {
    const midpointStep = step * 0.5;
    for (let i = 0; i < input.length; i++) tmp[i] = input[i]! + midpointStep * slope[i]!;
    stage(tmp, k, at, lux);
    for (let i = 0; i < input.length; i++) out[i] = input[i]! + step * k[i]!;
  }
  // Between scheduled changes the right-hand side is autonomous without
  // sunlight. Only skip RK stages at an exact fixed point, including power.
  // Exclude light and flow networks with separate integrals or diagnostics.
  const canHold = !m.openings.length && !m.vents.length && !m.lights.length;
  const zero = (v: number) => v === 0;
  let initialOpeningFlows: typeof flow.exchanges = [];
  let samples = 0,
    status: 'completed' | 'unsupported' | 'numerical_failure' = 'completed';
  try {
    if (nowMs() >= deadline) throw new Unsupported('Simulation deadline exceeded');
    forcing();
    initialOpeningFlows = flow.exchanges.map((e) => ({ ...e }));
    record(0);
    samples = 1;
    for (let j = 1; j < steps; j++) {
      const target = timestampsS[j]!;
      while (t < target) {
        while (changes[eventIndex]! <= t) eventIndex++;
        const stop = Math.min(target, changes[eventIndex]!);
        if (nowMs() >= deadline) throw new Unsupported('Simulation deadline exceeded');
        if ((accepted + rejected + 1) * work > 200_000_000)
          throw new Unsupported('Simulation work budget exceeded');
        if (canHold && firstRate.every(zero)) {
          t = stop;
          if (t === changes[eventIndex]) forcing();
          continue;
        }
        const step = Math.min(h, stop - t, stabilityLimit, movingSun ? 60 : Infinity);
        if (!Number.isFinite(step) || t + step === t || accepted + rejected > 2500000)
          throw new RangeError('Integration limit');
        midpoint(y, half, step / 2, firstRate, t + step / 4, firstLux);
        midpoint(y, full, step, firstRate, t + step / 2, midLux);
        stage(half, k, t + step / 2, midLux, true);
        midpoint(half, next, step / 2, k, t + (3 * step) / 4, secondLux);
        let err = 0;
        // Midpoint quadrature for integrated light. Split unresolved beam
        // transitions even if the thermal error alone would accept the step.
        if (movingSun)
          for (let i = 0; i < midLux.length; i++) {
            const delta = Math.abs(midLux[i]! - (firstLux[i]! + secondLux[i]!) / 2);
            err = Math.max(err, (delta * step) / (3600 * 0.01));
          }
        for (let i = 0; i < energy; i++) err = Math.max(err, Math.abs(full[i]! - next[i]!) / tolerances[i]!);
        h = Math.min(o.maxStepSeconds, step * Math.min(2, Math.max(0.2, 0.9 / Math.cbrt(err))));
        if (!Number.isFinite(err) || (h < 1e-7 && err > 1)) throw new RangeError('Step control failed');
        if (err > 1) {
          rejected++;
          continue;
        }
        for (let i = 0; i < m.cases.length; i++) {
          const a = cases[i]!;
          const incident = movingSun ? (firstLux[i]! + secondLux[i]!) / 2 : (light.lux[i] ?? 0);
          if (a.luxHours !== null) a.luxHours += (incident * step) / 3600;
        }
        for (const receiver of illuminated) {
          const incident = light.lux[receiver.cell];
          if (receiver.transmission === undefined || incident == null) continue;
          const duration = Math.max(0, Math.min(t + step, receiver.to) - Math.max(t, receiver.from));
          const first = Math.max(0, Math.min(t + step / 2, receiver.to) - Math.max(t, receiver.from));
          const dose = movingSun
            ? firstLux[receiver.cell]! * first + secondLux[receiver.cell]! * (duration - first)
            : incident * duration;
          receiver.exposure += (dose * receiver.transmission) / 3600;
        }
        if (movingSun && periods) {
          integrateLight(periods, t, t + step / 2, firstLux);
          integrateLight(periods, t + step / 2, t + step, secondLux);
        }
        if (!Number.isFinite(next[energy])) throw new RangeError('Invalid power integration');
        const previous = y;
        y = next;
        next = previous;
        t = step === stop - t ? stop : t + step;
        accepted++;
        if (t !== target) record();
        forcing();
      }
      record(j);
      samples++;
    }
  } catch (error) {
    if (!(error instanceof Unsupported || error instanceof RangeError)) throw error;
    status = error instanceof Unsupported ? 'unsupported' : 'numerical_failure';
    reasons.add(error.message);
  }
  if (status === 'completed' && reasons.size) status = 'unsupported';
  for (const a of all) {
    if (samples !== steps) {
      a.tempK = a.tempK.slice(0, samples);
      a.humidityRatio = a.humidityRatio.slice(0, samples);
      a.rhFraction = a.rhFraction.slice(0, samples);
      a.illuminanceLux = a.illuminanceLux?.slice(0, samples) ?? null;
      a.luxHours = null;
      if (a.surface) {
        a.surface.tempK = a.surface.tempK.slice(0, samples);
        a.surface.dewPointK.length = samples;
        a.surface.storedKg = a.surface.storedKg?.slice(0, samples) ?? null;
      }
    }
    a.rollingDayRhSwing = rollingSwing(a.rhFraction, dt);
  }
  const joules =
    samples === steps && m.equipment.every((u) => u.cop !== undefined) && !m.vents.length ? y[energy]! : null;
  return {
    // A search deadline limits execution, but does not change the physical inputs.
    inputHash: simulationHash(m, s, o),
    layoutHash: m.layoutHash,
    modelVersion: m.modelVersion,
    scenarioId: s.scenarioId,
    provenance: s.provenance,
    mode,
    units: { temperature: 'K', humidityRatio: 'kg/kg', relativeHumidity: 'fraction', time: 's' } as const,
    timestampsS: samples === steps ? timestampsS : timestampsS.slice(0, samples),
    ...(periods &&
      status === 'completed' && {
        lightWindows: periods.map(({ window, min, max, luxHours }) => ({ ...window, min, max, luxHours })),
      }),
    cases: Object.fromEntries(samples ? cases.map((a) => [a.caseId, a]) : []),
    cells: Object.fromEntries(samples ? cells.map((a) => [a.caseId, a]) : []),
    objects: Object.fromEntries(
      receivers.map((obj) => {
        const reason = !obj.covered
          ? 'Display interval not fully covered'
          : samples !== steps
            ? 'Incomplete run'
            : obj.cell < 0
              ? 'Unassigned object'
              : obj.transmission === undefined
                ? 'Unknown light transmission'
                : cases[obj.cell]!.luxHours === null
                  ? 'Case-top light unavailable'
                  : null;
        return [obj.objectId, { luxHours: reason ? null : obj.exposure, reason }];
      }),
    ),
    electricalJ: joules,
    status,
    assumptions: [...assumptions],
    coverage: {
      startUtc: s.startUtc ?? s.weather[0]?.timestamp ?? null,
      requestedS: end,
      completedS: t,
      samples,
    },
    diagnostics: {
      ...stats,
      stageDistributionSolves: trialFlow?.stats.distributionSolves ?? 0,
      stageDistributionReuses: trialFlow?.stats.distributionReuses ?? 0,
      lightingUpdates,
      accepted,
      rejected,
      maxDryAirResidualKgS: maxResidual,
      initialOpeningFlows,
      finalOpeningFlows: hasBalancedFlow ? flow.exchanges : [],
      finalRoomGaugePa: hasBalancedFlow ? flow.pressurePa : [],
    },
    validityFlags: { indeterminate: reasons.size > 0, reasons: [...reasons] },
  };
}
export type SimulationResult = ReturnType<typeof simulate>;

/** Cover every display interval, including the final sample. Never shorten a run to fit a budget. */
function displayInputs(model: PhysicsModel, scenario: PhysicalScenario, timeoutMs?: number) {
  requireCompiled(model);
  scenarioBudget(scenario);
  const starts = model.objects.map((o) => Date.parse(o.displayInterval.start));
  const ends = model.objects.map((o) => Date.parse(o.displayInterval.end));
  const first = Math.min(...starts);
  const last = Math.max(...ends);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first)
    invalid('A valid display interval is required');
  const startUtc = scenario.startUtc ?? scenario.weather[0]?.timestamp ?? new Date(first).toISOString();
  const start = Date.parse(startUtc);
  if (start > first) invalid('Scenario starts after display begins');
  const steps = 1 + Math.ceil((last - start) / (1000 * scenario.timestepSeconds));
  return {
    input: { ...scenario, startUtc },
    options: {
      mode: scenario.provenance === 'stress_test' ? ('stress_test' as const) : ('full_assessment' as const),
      steps,
      timeoutMs,
    },
  };
}

export function simulateDisplay(
  model: PhysicsModel,
  scenario: PhysicalScenario,
  timeoutMs?: number,
  windows?: LightWindow[],
) {
  const { input, options } = displayInputs(model, scenario, timeoutMs);
  return runSimulation(model, input, options, true, windows);
}

/**
 * Scoped to one assignment search. Assignments affect only object light receivers,
 * never the air balances. Disable reuse whenever a transmission is configured.
 * Compare full canonical inputs, without relying on a short hash for equivalence.
 */
export function createDisplayRunner() {
  const cache = new Map<string, SimulationResult>();
  const stats = { simulations: 0, simulationReuses: 0 };
  const clone = (globalThis as unknown as { structuredClone?: <T>(x: T) => T }).structuredClone;
  let lastModel: PhysicsModel | undefined,
    thermalKey = '';
  function run(model: PhysicsModel, scenario: PhysicalScenario, timeoutMs?: number, windows?: LightWindow[]) {
    const { input, options } = displayInputs(model, scenario, timeoutMs);
    const eligible =
      clone &&
      !windows?.length &&
      !model.env.objectLight?.length &&
      options.steps * (model.cells.length + model.cases.length + model.linings.length) <= 150000;
    let key = '';
    if (eligible) {
      if (model !== lastModel) {
        // All derived geometry is deterministic from these compiled inputs.
        thermalKey = canonicalStringify({
          version: model.modelVersion,
          env: model.env,
          zones: model.zones,
          cases: model.cases,
          objects: model.objects.map(({ assignedCaseId, ...rest }) => rest),
        });
        lastModel = model;
      }
      const parsed = parse(ScenarioSchema, input);
      const opts = parse(Options, options);
      key = thermalKey + canonicalStringify({ scenario: parsed, steps: opts.steps, mode: opts.mode });
      const saved = cache.get(key);
      if (saved) {
        stats.simulationReuses++;
        const result = clone(saved);
        result.layoutHash = model.layoutHash;
        result.inputHash = simulationHash(model, parsed, opts);
        for (const obj of model.objects) {
          result.objects[obj.objectId] = {
            luxHours: null,
            reason: obj.assignedCaseId ? 'Unknown light transmission' : 'Unassigned object',
          };
        }
        return result;
      }
    }
    stats.simulations++;
    const result = runSimulation(model, input, options, true, windows);
    if (eligible && result.status === 'completed' && cache.size < 4) cache.set(key, clone(result));
    return result;
  }
  return { run, stats };
}
