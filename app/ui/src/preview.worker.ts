import { assessLayout, optimize, type CuratorWeights } from '@casefit/optimizer';
import {
  createSharedIntegrationFixture,
  type SharedFixtureBundle,
  type RunScenario,
} from '@casefit/contracts';
import { compile, gallery, humidityRatioFromTRH, simulate } from '@casefit/physics';

function room(
  position: 'A' | 'B',
  open: boolean,
  outage: boolean,
): Pick<ReturnType<typeof gallery>, 'model' | 'snapshot'> & { r: ReturnType<typeof simulate> } {
  const { model, snapshot, scenario } = gallery(position, open, outage);
  const r = simulate(model, scenario, { mode: 'interactive_preview', steps: 97 });
  return { model, snapshot, r };
}

function experiment(ambient: number, leak: number) {
  const { layout } = createSharedIntegrationFixture().plan;
  const first = layout.cases[0]!;
  const T = 293.15;
  const model = compile({
    ...layout,
    objects: [],
    cases: [{ ...first, leakageAch: leak / 24 }],
    zones: layout.zones.map((z) => ({
      ...z,
      baselineTempK: T,
      baselineHumidityRatio: humidityRatioFromTRH(T, ambient / 100),
    })),
    environment: { rooms: [{ zoneId: first.zoneId, prescribed: true }] },
  });
  const result = simulate(
    model,
    {
      scenarioId: 'constant-room',
      provenance: 'representative_synthetic',
      weather: [],
      modelVersion: model.modelVersion,
      timestepSeconds: 60,
      seed: 0,
      unsupportedConditions: [],
      initialCases: [{ caseId: first.caseId, tempK: T, humidityRatio: humidityRatioFromTRH(T, 0.5) }],
    },
    { mode: 'stress_test', steps: 96 * 60 + 1 },
  );
  if (result.status !== 'completed') throw Error('Incomplete experiment');
  const rh = result.cases[first.caseId]!.rhFraction;
  return { rh, minute: rh.findIndex((v) => v > 0.55) };
}

type AssessmentJob = SharedFixtureBundle & {
  kind: 'assessment';
  scenarios: RunScenario[];
  weights: CuratorWeights;
};

function assessment({ plan, clauses, evidence, scenarios, weights }: AssessmentJob) {
  if (!scenarios.length) throw Error('Missing assessment scenario');
  const { layout, revision } = plan;
  return {
    validation: assessLayout(layout, clauses, evidence, scenarios, revision),
    optimization: optimize(
      layout,
      clauses,
      evidence,
      scenarios,
      {
        maxStates: 5000,
        maxTimeMs: 2000,
        maxCandidates: 10,
        weights,
      },
      revision,
    ),
  };
}

export type Job =
  | AssessmentJob
  | { kind: 'room'; position: 'A' | 'B'; open: boolean; outage: boolean }
  | { kind: 'experiment'; ambient: number; leak: number };
export type Answers = {
  assessment: ReturnType<typeof assessment>;
  room: ReturnType<typeof room>;
  experiment: ReturnType<typeof experiment>;
};

self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    const result =
      data.kind === 'assessment'
        ? assessment(data)
        : data.kind === 'room'
          ? room(data.position, data.open, data.outage)
          : experiment(data.ambient, data.leak);
    self.postMessage({ result });
  } catch {
    self.postMessage({ error: 'Calculation failed. Adjust the inputs and try again.' });
  }
};
