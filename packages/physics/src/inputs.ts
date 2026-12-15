import { CaseFitError, type RoomLayout, type RunScenario } from '@casefit/contracts';
import { z } from 'zod';

const real = z.number().finite();
const positive = real.positive();
const nonnegative = real.nonnegative();
const fraction = real.min(0).max(1);
const id = z.string().min(1);
const point = z.object({ xM: real, yM: real });
const location = point.extend({ zoneId: id });
const temperature = real.min(223.15).max(353.15);
const schedule = z
  .array(z.object({ startS: nonnegative, endS: positive, fraction }).refine((s) => s.startS < s.endS))
  .refine(
    (a) => a.every((s, i) => !i || s.startS >= a[i - 1]!.endS),
    'Schedules must be ordered without overlap',
  )
  .optional();
export type Schedule = z.infer<typeof schedule>;

// A missing schedule means always on. Intervals are half open and relative to run start.
export function level(s: Schedule, seconds: number) {
  if (!s) return 1;
  // A rejected midpoint trial can move backwards. Search the sorted ends
  // without mutable cursors shared between simulations.
  let lo = 0,
    hi = s.length;
  while (lo < hi) {
    const j = (lo + hi) >>> 1;
    if (s[j]!.endS <= seconds) lo = j + 1;
    else hi = j;
  }
  const interval = s[lo];
  return interval && interval.startS <= seconds ? interval.fraction : 0;
}

const pose = point.extend({
  caseId: id,
  widthM: positive,
  depthM: positive,
  heightM: positive,
  rotationDeg: real.default(0),
  baseM: nonnegative.default(0),
});
export type Pose = z.infer<typeof pose>;

const room = z.object({
  zoneId: id,
  exteriorUA_WK: nonnegative.default(0),
  extraHeatCapacityJK: nonnegative.default(0),
  prescribed: z.boolean().default(false),
});
const opening = location.extend({
  id,
  toZoneId: id.optional(),
  widthM: positive,
  heightM: positive,
  sillM: nonnegative,
  // Facade normal in local mathematical degrees. Positive flow is INTO zoneId.
  normalDeg: real,
  discharge: positive.max(1),
  openFraction: fraction,
  leakageAreaM2: nonnegative,
  windCoefficient: real.optional(),
  schedule,
  visibleTransmittance: fraction.optional(),
  solarGainFraction: fraction.optional(),
  diffuseFactor: fraction.optional(),
});
const vent = location.extend({
  id,
  direction: z.enum(['supply', 'extract']),
  kgDryPerS: positive,
  widthM: positive,
  heightM: positive,
  baseM: nonnegative,
  schedule,
  supplyTempK: temperature.optional(),
  supplyHumidityRatio: nonnegative.optional(),
});
const hvac = location.extend({
  id,
  setpointK: temperature,
  rhSetpoint: fraction.optional(),
  rhControl: z.enum(['local', 'setpoint']).optional(),
  coolingW: nonnegative,
  heatingW: nonnegative,
  moistureKgS: nonnegative.default(0),
  dryAirKgS: positive,
  maxDeltaK: positive,
  cop: positive.optional(),
  fanW: nonnegative,
  schedule,
});
const source = location.extend({ id, sensibleW: real, moistureKgS: nonnegative, schedule });
const light = location
  .extend({
    id,
    heightM: positive,
    powerW: nonnegative,
    intensityCd: nonnegative,
    aimX: real.default(0),
    aimY: real.default(0),
    aimZ: real.default(-1),
    schedule,
  })
  .refine((l) => Math.hypot(l.aimX, l.aimY, l.aimZ) > 0, 'Light needs a direction');

// Additional material inside the case, separate from the original lumped capacity.
const lining = z
  .object({
    caseId: id,
    capacityJK: positive,
    conductanceWK: positive,
    initialTempK: temperature.optional(),
    buffer: z.object({ kgPerRh: positive, responseS: positive, initialRh: fraction }).strict().optional(),
  })
  .strict();

export const EnvironmentSchema = z
  .object({
    cellSizeM: positive.optional(),
    mixingKgPerM2S: nonnegative.default(0),
    rooms: z.array(room).default([]),
    placements: z.array(pose).default([]),
    linings: z.array(lining).optional(),
    openings: z.array(opening).default([]),
    vents: z.array(vent).default([]),
    equipment: z.array(hvac).default([]),
    sources: z.array(source).default([]),
    lights: z.array(light).default([]),
    // Horizontal case-top to object exposure fraction.
    objectLight: z.array(z.object({ objectId: id, transmission: fraction })).optional(),
    assumptions: z.array(id).default([]),
    site: z
      .object({
        latitude: real.min(-90).max(90),
        longitude: real.min(-180).max(180),
        northDeg: real,
        beamLmW: positive,
        diffuseLmW: positive,
      })
      .optional(),
  })
  .strict();
export type Environment = z.output<typeof EnvironmentSchema>;
export type PhysicalLayout = RoomLayout & { environment?: z.input<typeof EnvironmentSchema> };

export const ScenarioSchema = z.object({
  scenarioId: id,
  modelVersion: id,
  timestepSeconds: positive,
  provenance: z.enum(['measured_logger', 'representative_synthetic', 'stress_test']),
  seed: real,
  unsupportedConditions: z.array(z.string()),
  pressurePa: real.min(50000).max(120000).default(101325),
  startUtc: z.string().datetime().optional(),
  initialCases: z.array(z.object({ caseId: id, tempK: temperature, humidityRatio: nonnegative })).default([]),
  weather: z.array(
    z
      .object({
        timestamp: z.string().datetime(),
        outdoorTempK: temperature,
        dewPointK: temperature,
        dniWm2: nonnegative,
        dhiWm2: nonnegative,
        windSpeedMs: nonnegative,
        windFromDeg: real.optional(),
      })
      .refine((w) => w.dewPointK <= w.outdoorTempK, 'Dew point exceeds dry bulb'),
  ),
});
export type Scenario = z.output<typeof ScenarioSchema>;
export type PhysicalScenario = RunScenario & z.input<typeof ScenarioSchema>;
export function invalid(message: string): never {
  throw new CaseFitError('INVALID_INPUT', message);
}
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) invalid(result.error.message);
  return result.data;
}
