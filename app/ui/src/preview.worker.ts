import { assess, type Draft } from '@casefit/studio';
import { createSharedIntegrationFixture } from '@casefit/contracts';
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

type AssessmentJob = Draft & { kind: 'assessment' };

function assessment(data: AssessmentJob) {
  if (!data.scenarios.length) throw Error('Missing assessment scenario');
  return assess(data);
}

type ChartJob = {
  kind: 'chart';
  hours?: 24 | 72;
  layout: import('@casefit/physics').PhysicalLayout;
  scenario: import('@casefit/physics').Scenario;
};
function chart({ layout, scenario, hours = 24 }: ChartJob) {
  const model = compile(layout);
  const r = simulate(
    model,
    { ...scenario, timestepSeconds: 900, modelVersion: model.modelVersion },
    { mode: 'interactive_preview', steps: hours * 4 + 1 },
  );
  return {
    version: r.modelVersion,
    hash: r.inputHash,
    status: r.status,
    assumptions: r.assumptions,
    indeterminate: r.validityFlags.indeterminate,
    reasons: r.validityFlags.reasons,
    cells: model.cells.map((c) => ({
      zoneId: c.zoneId,
      points: c.polygon.map(([x, y]) => x + ',' + -y).join(' '),
      rh: Array.from(r.cells[c.id]?.rhFraction ?? [], (x) => 100 * x),
      temp: Array.from(r.cells[c.id]?.tempK ?? [], (x) => x - 273.15),
    })),
    series: layout.cases.map(({ caseId }) => {
      const v = r.cases[caseId];
      return {
        dose: v?.luxHours,
        swing: v?.rollingDayRhSwing,
        rh: Array.from(v?.rhFraction ?? [], (x) => x * 100),
        temp: Array.from(v?.tempK ?? [], (x) => x - 273.15),
        lux: Array.from(v?.illuminanceLux ?? []),
      };
    }),
  };
}
export type Job =
  | ChartJob
  | AssessmentJob
  | { kind: 'room'; position: 'A' | 'B'; open: boolean; outage: boolean }
  | { kind: 'experiment'; ambient: number; leak: number };
export type Answers = {
  chart: ReturnType<typeof chart>;
  assessment: ReturnType<typeof assessment>;
  room: ReturnType<typeof room>;
  experiment: ReturnType<typeof experiment>;
};

self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    const result =
      data.kind === 'chart'
        ? chart(data)
        : data.kind === 'assessment'
          ? assessment(data)
          : data.kind === 'room'
            ? room(data.position, data.open, data.outage)
            : experiment(data.ambient, data.leak);
    self.postMessage({ result });
  } catch {
    self.postMessage({ error: 'Calculation failed. Adjust the inputs and try again.' });
  }
};
