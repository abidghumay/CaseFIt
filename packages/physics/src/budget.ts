import { invalid, type PhysicalLayout, type PhysicalScenario } from './inputs.js';

// Bound work before schema cloning, canonicalization, clipping or allocation.
// Reject cyclic or excessively nested data as well as oversized scalar values.
export function boundInput(value: unknown) {
  let fields = 200_000,
    chars = 2_000_000;
  function visit(v: unknown, depth: number) {
    if (typeof v === 'string') chars -= v.length;
    if (--fields < 0 || chars < 0 || depth > 24) invalid('Input budget exceeded');
    if (v && typeof v === 'object') {
      if (Array.isArray(v) && v.length > fields) invalid('Array budget exceeded');
      for (const key in v) {
        if (!Object.hasOwn(v, key)) continue;
        chars -= key.length;
        visit((v as Record<string, unknown>)[key], depth + 1);
      }
    }
  }
  visit(value, 0);
}

export function layoutBudget(l: Partial<PhysicalLayout>) {
  boundInput(l);
  const c = l?.cases?.length ?? 0,
    o = l?.objects?.length ?? 0,
    e = l?.environment;
  const lights = e?.lights?.length ?? 0,
    ports = e?.openings?.length ?? 0;
  if (
    c > 1024 ||
    o > 4096 ||
    (l?.zones?.length ?? 0) > 128 ||
    c * (lights + ports) + (e?.placements?.length ?? 0) ** 2 + o * (e?.objectLight?.length ?? 0) > 250_000
  )
    invalid('Layout work budget exceeded');
}

export function scenarioBudget(s: PhysicalScenario) {
  boundInput(s);
  if ((s?.weather?.length ?? 0) > 15000) invalid('Weather budget exceeded');
}

export const nowMs = () => (globalThis as unknown as { performance: { now(): number } }).performance.now();
