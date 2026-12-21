import { useState, type ReactNode } from 'react';
import { Landmark, CheckCircle2, CircleAlert, TriangleAlert } from 'lucide-react';
import type { CheckStatus, ClauseMetric } from '@casefit/contracts';
import type { Draft } from '@casefit/studio';
export type Change = (mutate: (draft: Draft) => void) => void;
export type Props = { draft: Draft; change: Change };
export const names: Record<ClauseMetric, string> = {
  relative_humidity: 'Relative humidity',
  temperature: 'Temperature',
  clear_opening: 'Clear opening',
  illuminance_lux: 'Illuminance',
  lux_hours: 'Exposure',
  temperature_change_24h: 'Temperature swing · 24 h',
  rh_change_24h: 'Humidity swing · 24 h',
  uv_per_lumen: 'Ultraviolet light',
};
export const units: Record<ClauseMetric, string> = {
  relative_humidity: '%',
  temperature: '°C',
  clear_opening: 'cm',
  illuminance_lux: 'lx',
  lux_hours: 'lx·h',
  temperature_change_24h: '°C',
  rh_change_24h: 'pp',
  uv_per_lumen: 'µW/lm',
};
export const display = (metric: ClauseMetric, x: number) =>
  metric === 'temperature'
    ? x - 273.15
    : metric === 'relative_humidity' || metric === 'rh_change_24h' || metric === 'clear_opening'
      ? x * 100
      : x;
export const internal = (metric: ClauseMetric, x: number) =>
  metric === 'temperature'
    ? x + 273.15
    : metric === 'relative_humidity' || metric === 'rh_change_24h' || metric === 'clear_opening'
      ? x / 100
      : x;
export const round = (x: number, d = 2) => Number(x.toFixed(d));
export const uid = (type: string) => type + '-' + crypto.randomUUID().slice(0, 8);
export function Num({
  label,
  value,
  set,
  unit = '',
  step = 'any',
  min,
  max,
}: {
  label: string;
  value: number;
  set: (v: number) => void;
  unit?: string;
  step?: string;
  min?: number;
  max?: number;
}) {
  const [typed, type] = useState<string>();
  return (
    <label>
      {label}
      <span className="number">
        <input
          type="number"
          value={typed ?? round(value, 6)}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            type(e.target.value);
            if (Number.isFinite(e.target.valueAsNumber)) set(e.target.valueAsNumber);
          }}
          onBlur={() => type(undefined)}
        />
        <em>{unit}</em>
      </span>
    </label>
  );
}
export function Text({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
  return (
    <label>
      {label}
      <input value={value} onChange={(e) => set(e.target.value)} maxLength={140} />
    </label>
  );
}
export function Dates({
  value,
  set,
}: {
  value: { start: string; end: string };
  set: (v: { start: string; end: string }) => void;
}) {
  return (
    <div className="pair dates">
      {(['start', 'end'] as const).map((k) => (
        <label key={k}>
          {k === 'start' ? 'Start' : 'End'} · UTC
          <input
            type="date"
            value={value[k].slice(0, 10)}
            onChange={(e) => {
              if (e.target.value) set({ ...value, [k]: e.target.value + 'T00:00:00.000Z' });
            }}
          />
        </label>
      ))}
    </div>
  );
}
const badges = {
  meets_checked_conditions: ['Checks passed', CheckCircle2, 'pass'],
  conflicts_with_checked_conditions: ['Conflict', TriangleAlert, 'fail'],
  needs_evidence_indeterminate: ['Needs evidence', CircleAlert, 'warn'],
} as const;
export function Status({ status, children }: { status?: CheckStatus; children?: ReactNode }) {
  if (!status) return <span className="badge">{children ?? 'Not checked'}</span>;
  const [label, Icon, tone] = badges[status];
  return (
    <span className={'badge ' + tone}>
      <Icon size={14} />
      {children ?? label}
    </span>
  );
}
export function download(filename: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ErrorLine({ message }: { message: string }) {
  return (
    <div role="alert" className="error">
      <CircleAlert size={16} />
      {message}
    </div>
  );
}

export const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete the request.');
export function Brand() {
  return (
    <div className="brand">
      <Landmark aria-hidden />
      CaseFit
    </div>
  );
}
