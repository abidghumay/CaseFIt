/**
 * Psychrometric helpers (SI units: K, Pa, kg water / kg dry air).
 * Temperature and humidity ratio are state variables; RH is derived.
 */

const STANDARD_PRESSURE_PA = 101325;
const MOLAR_MASS_RATIO = 0.621945;

/**
 * Magnus-Tetens saturation vapor pressure over liquid water in Pa.
 */
export function saturationVaporPressurePa(tempK: number): number {
  const tempC = tempK - 273.15;
  return 610.94 * Math.exp((17.625 * tempC) / (tempC + 243.04));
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
  const vaporPressure = (humidityRatio * pressurePa) / (MOLAR_MASS_RATIO + humidityRatio);
  return vaporPressure / pSat;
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
