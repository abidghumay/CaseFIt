import type { ClauseMetric } from './types.js';

export const canonicalUnits: Readonly<Record<ClauseMetric, string>> = Object.freeze({
  relative_humidity: 'fraction',
  temperature: 'K',
  clear_opening: 'm',
  illuminance_lux: 'lux',
  lux_hours: 'lux-hours',
  temperature_change_24h: 'K',
  rh_change_24h: 'fraction',
  uv_per_lumen: 'µW/lm',
});

/**
 * SI unit normalization helpers.
 *
 * Engineering principle (Blueprint p. 7):
 * Normalize units once: seconds, meters, watts, joules, Pa, kg water/kg dry air.
 * Convert ACH from h^-1 to s^-1; convert RH fraction [0, 1] to percent only at the UI.
 */

export const SECONDS_PER_HOUR = 3600;
export const SECONDS_PER_DAY = 86400;

export function achToPerSecond(ach: number): number {
  return ach / SECONDS_PER_HOUR;
}

export function perSecondToAch(perSecond: number): number {
  return perSecond * SECONDS_PER_HOUR;
}

export function rhPercentToFraction(rhPercent: number): number {
  return rhPercent / 100;
}

export function rhFractionToPercent(rhFraction: number): number {
  return rhFraction * 100;
}

export function cmToMeters(cm: number): number {
  return cm / 100;
}

export function metersToCm(meters: number): number {
  return meters * 100;
}

export function celsiusToKelvin(celsius: number): number {
  return celsius + 273.15;
}

export function kelvinToCelsius(kelvin: number): number {
  return kelvin - 273.15;
}
