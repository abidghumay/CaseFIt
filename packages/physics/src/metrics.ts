import type { NumericRange } from '@casefit/contracts';

export interface CaseTimeSeries {
  surface: {
    tempK: Float64Array;
    storedKg: Float64Array | null;
    dewPointK: (number | null)[];
    minMarginK: number | null;
    firstRiskS: number | null;
  } | null;
  caseId: string;
  tempK: Float64Array;
  humidityRatio: Float64Array;
  rhFraction: Float64Array;
  rhRange: NumericRange;
  tempRangeK: NumericRange;
  supersaturationDetected: boolean;
  rollingDayRhSwing: number | null;
  illuminanceLux: Float64Array | null;
  luxHours: number | null;
}

export function series(id: string, steps: number, hasLight: boolean): CaseTimeSeries {
  return {
    caseId: id,
    surface: null,
    tempK: new Float64Array(steps),
    humidityRatio: new Float64Array(steps),
    rhFraction: new Float64Array(steps),
    rhRange: { min: Infinity, max: -Infinity },
    tempRangeK: { min: Infinity, max: -Infinity },
    supersaturationDetected: false,
    rollingDayRhSwing: null,
    illuminanceLux: hasLight ? new Float64Array(steps) : null,
    luxHours: hasLight ? 0 : null,
  };
}

// Maximum range across reported samples separated by at most 24 hours.
export function rollingSwing(a: Float64Array, dt: number) {
  const duration = (a.length - 1) * dt;
  if (duration < 86400 || dt > 86400) return null;
  return sampledDayRange(a, dt, 0, a.length);
}

// The validator also checks shorter display intervals and partial loan dates.
// start is inclusive and end is exclusive, as in TypedArray.subarray.
export function sampledDayRange(a: ArrayLike<number>, dt: number, start: number, end: number) {
  // A single reporting day has one window and needs no sliding queues.
  if ((end - start - 1) * dt <= 86400) {
    let min = Infinity,
      max = -Infinity;
    for (let i = start; i < end; i++) {
      min = Math.min(min, a[i]!);
      max = Math.max(max, a[i]!);
    }
    return max - min;
  }
  const low: number[] = [],
    high: number[] = [];
  let lo = 0,
    hi = 0,
    swing = 0;
  for (let i = start; i < end; i++) {
    while (lo < low.length && (i - low[lo]!) * dt > 86400) lo++;
    while (hi < high.length && (i - high[hi]!) * dt > 86400) hi++;
    while (low.length > lo && a[low.at(-1)!]! >= a[i]!) low.pop();
    while (high.length > hi && a[high.at(-1)!]! <= a[i]!) high.pop();
    low.push(i);
    high.push(i);
    swing = Math.max(swing, a[high[hi]!]! - a[low[lo]!]!);
  }
  return swing;
}
