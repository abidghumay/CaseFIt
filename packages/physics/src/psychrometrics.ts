/**
 * Psychrometric helpers (SI units: K, Pa, kg water / kg dry air).
 * Temperature and humidity ratio are state variables; RH is derived.
 */

const STANDARD_PRESSURE_PA = 101325;
const MOLAR_MASS_RATIO = 0.621945;
export const SUPERSATURATION_LIMIT = 1 + 1e-9;
const minK = 173;
const maxK = 373;

export function validAirState(tempK: number, w: number) {
  return tempK >= minK && tempK <= maxK && w >= 0 && w <= 1;
}

function vaporPressurePa(w: number, pressurePa: number) {
  return (w * pressurePa) / (MOLAR_MASS_RATIO + w);
}

/** Inverse of the liquid-water law below. Dry air has no finite dew point. */
export function dewPointFromW(w: number, pressurePa = STANDARD_PRESSURE_PA): number | null {
  if (!(w > 0 && pressurePa > 0 && Number.isFinite(w + pressurePa))) return null;
  const log = Math.log((w * pressurePa) / (MOLAR_MASS_RATIO + w) / 610.94);
  return Number.isFinite(log) && log < 17.625 ? 273.15 + (243.04 * log) / (17.625 - log) : null;
}

/**
 * Magnus-Tetens saturation vapor pressure over liquid water in Pa.
 */
export function saturationVaporPressurePa(tempK: number): number {
  const tempC = tempK - 273.15;
  return 610.94 * Math.exp((17.625 * tempC) / (tempC + 243.04));
}

// Saturation pressure increases with temperature. Below the pressure at the
// lower edge of this 1 K interval the air is certainly unsaturated. Otherwise
// use the full report's exact expression and tolerance at the actual temperature.
const lowerPressure = Float64Array.from({ length: maxK - minK + 1 }, (_, i) =>
  saturationVaporPressurePa(minK + i),
);
export function isSupersaturated(tempK: number, w: number, pressurePa: number): boolean {
  const vaporPressure = vaporPressurePa(w, pressurePa);
  if (vaporPressure <= lowerPressure[Math.floor(tempK) - minK]!) return false;
  return vaporPressure / saturationVaporPressurePa(tempK) > SUPERSATURATION_LIMIT;
}

/**
 * Derive relative humidity fraction [0..1+] from temperature (K) and humidity ratio (kg/kg).
 * Never silently clips supersaturation (> 1.0) so callers can flag condensation risk.
 */
export function relativeHumidityFromTW(
  tempK: number,
  humidityRatio: number,
  pressurePa = STANDARD_PRESSURE_PA,
): number {
  const pSat = saturationVaporPressurePa(tempK);
  return vaporPressurePa(humidityRatio, pressurePa) / pSat;
}

/**
 * Derive humidity ratio (kg/kg) from temperature (K) and relative humidity fraction [0..1].
 */
export function humidityRatioFromTRH(
  tempK: number,
  rhFraction: number,
  pressurePa = STANDARD_PRESSURE_PA,
): number {
  const pSat = saturationVaporPressurePa(tempK);
  const vaporPressure = rhFraction * pSat;
  return (MOLAR_MASS_RATIO * vaporPressure) / Math.max(1, pressurePa - vaporPressure);
}
