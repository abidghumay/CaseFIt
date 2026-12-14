import { ENHANCED_VERSION, prepareVenue, type PhysicsModel } from './compiler.js';
import { galleryInputs } from './gallery.js';
import { invalid, type PhysicalScenario } from './inputs.js';
import { simulate } from './simulator.js';

export const stresses = ['normal', 'heat', 'humidity', 'visitors', 'outage', 'cold'] as const;
const variants = ['reference', 'leakageLow', 'leakageHigh', 'mixingLow', 'mixingHigh'] as const;
const positions = ['A', 'B'] as const;
type TrialKey = {
  open: boolean;
  position: (typeof positions)[number];
  stress: (typeof stresses)[number];
  variant: (typeof variants)[number];
};

// One factor at a time. Low/high are synthetic perturbations, not percentiles.
export function galleryTrials(open: boolean, enhanced = true) {
  return positions
    .flatMap((position) =>
      stresses.flatMap((stress) =>
        variants.map((variant) => {
          const { layout, scenario } = galleryInputs(position, open, stress === 'outage');
          const env = layout.environment!;
          const c = layout.cases[0]!;
          scenario.scenarioId = 'day-' + stress;
          scenario.provenance = 'stress_test';
          if (enhanced) {
            scenario.modelVersion = ENHANCED_VERSION;
            env.linings = [
              {
                caseId: c.caseId,
                capacityJK: 8000,
                conductanceWK: 3,
                initialTempK: stress === 'cold' ? 279.15 : 293.15,
                buffer: { kgPerRh: 0.02, responseS: 7200, initialRh: 0.48 },
              },
            ];
            env.equipment![0]!.rhControl = 'local';
          }
          if (variant === 'leakageLow') c.leakageAch *= 0.5;
          if (variant === 'leakageHigh') c.leakageAch *= 1.5;
          if (variant === 'mixingLow') env.mixingKgPerM2S! *= 0.5;
          if (variant === 'mixingHigh') env.mixingKgPerM2S! *= 1.5;
          if (stress === 'visitors') {
            const visitors = env.sources![0]!;
            visitors.sensibleW *= 3;
            visitors.moistureKgS *= 3;
          }
          scenario.weather.forEach((w, hour) => {
            if (stress === 'heat' && hour >= 3 && hour < 15) w.outdoorTempK += 8;
            if (stress === 'humidity' && hour >= 4 && hour < 10) w.dewPointK += 4;
          });
          return { position, stress, variant, open, layout, scenario };
        }),
      ),
    )
    .filter((t) => enhanced || t.stress !== 'cold');
}

// Keep the screening evidence even when the dry model reaches its limit.
export function assessTrial(model: PhysicsModel, scenario: PhysicalScenario, caseId: string, steps: number) {
  if (!model.cases.some((c) => c.caseId === caseId)) invalid('Unknown study case');
  const r = simulate(model, scenario, { mode: 'stress_test', steps });
  const a = r.cases[caseId];
  const ok = a && r.status === 'completed' && r.coverage.samples === steps;
  return {
    caseId,
    runId: r.inputHash,
    status: r.status,
    completedS: r.coverage.completedS,
    reasons: r.validityFlags.reasons,
    peakRh: ok ? a.rhRange.max : null,
    peakTempK: ok ? a.tempRangeK.max : null,
    marginK: r.coverage.samples === steps ? (a?.surface?.minMarginK ?? null) : null,
    surfaceRiskS: a?.surface?.firstRiskS ?? null,
    rh: ok ? Array.from(a.rhFraction) : null,
    dtS: scenario.timestepSeconds,
  };
}

export type StudyRow = TrialKey & ReturnType<typeof assessTrial>;

export function runGalleryStudy(open: boolean, onProgress?: (completed: number, total: number) => void) {
  const trials = galleryTrials(open);
  const first = trials[0]!.layout;
  const configure = prepareVenue(first.zones, first.environment!.cellSizeM);
  return trials.map(({ layout, scenario, ...key }, i) => {
    const summary = assessTrial(configure(layout), scenario, 'case-a', 97);
    onProgress?.(i + 1, trials.length);
    return { ...key, ...summary };
  });
}

export function summarizeStudy(rows: StudyRow[], upperRh: number) {
  if (!(upperRh >= 0 && upperRh <= 1)) invalid('Use a fractional RH limit');
  if (rows.some((row) => typeof row.open !== 'boolean' || row.open !== rows[0]?.open))
    invalid('Expected a single window setting');
  const ids = new Set(rows.map((r) => [r.position, r.stress, r.variant].join('/')));
  if (ids.size !== rows.length) invalid('Duplicate study member');
  return positions.flatMap((position) =>
    stresses.map((stress) => {
      const group = rows.filter((r) => r.position === position && r.stress === stress);
      const usable = group.filter(
        (r) =>
          r.status === 'completed' &&
          r.peakRh !== null &&
          Number.isFinite(r.peakRh) &&
          r.completedS === 86400 &&
          r.dtS === 900 &&
          r.rh?.length === 97 &&
          r.surfaceRiskS === null,
      );
      const peaks = usable.map((r) => r.peakRh!);
      const delta = (low: TrialKey['variant'], high: TrialKey['variant']) => {
        const lo = usable.find((r) => r.variant === low)?.peakRh;
        const hi = usable.find((r) => r.variant === high)?.peakRh;
        return lo == null || hi == null ? null : hi - lo;
      };
      const reference = group.find((r) => r.variant === 'reference');
      const outage = stress === 'outage' ? usable.find((r) => r.variant === 'reference') : undefined;
      // The gallery outage lasts 05:00–09:00 UTC. Include the recovery boundary sample.
      const first = outage?.rh?.findIndex(
        (v, i) => i * outage.dtS >= 18000 && i * outage.dtS <= 32400 && v > upperRh,
      );
      return {
        position,
        stress,
        reference,
        tested: peaks.length,
        expected: variants.length,
        above: peaks.filter((x) => x > upperRh).length,
        riskCount: group.filter((r) => r.surfaceRiskS !== null).length,
        range: peaks.length === variants.length ? { min: Math.min(...peaks), max: Math.max(...peaks) } : null,
        leakageDelta: delta('leakageLow', 'leakageHigh'),
        mixingDelta: delta('mixingLow', 'mixingHigh'),
        outageFirstAboveS: !outage || first === undefined || first < 0 ? null : first * outage.dtS - 18000,
      };
    }),
  );
}
