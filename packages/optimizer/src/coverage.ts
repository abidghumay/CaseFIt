import {
  canonicalUnits,
  CaseEvidenceSchema,
  type CaseEvidence,
  type ClauseMetric,
  type ClauseVersion,
  type DisplayCase,
  type ExhibitionObject,
  type TimeInterval,
} from '@casefit/contracts';

export function overlap(a: TimeInterval, b: TimeInterval) {
  const from = Math.max(Date.parse(a.start), Date.parse(b.start));
  const to = Math.min(Date.parse(a.end), Date.parse(b.end));
  return from < to ? { from, to } : undefined;
}

// Resolve revisions before testing applicability. Never fall back to a superseded record.
export function indexEvidence(cases: DisplayCase[], evidence: CaseEvidence[]) {
  const latest = new Map<string, CaseEvidence>();
  const ambiguous = new Set<string>();
  for (const ev of evidence) {
    const previous = latest.get(ev.evidenceId);
    if (!previous || previous.version < ev.version) {
      latest.set(ev.evidenceId, ev);
      ambiguous.delete(ev.evidenceId);
    } else if (previous.version === ev.version) ambiguous.add(ev.evidenceId);
  }
  const byCase = new Map<string, Map<ClauseMetric, CaseEvidence[]>>();
  for (const c of cases) {
    const byMetric = new Map<ClauseMetric, CaseEvidence[]>();
    byCase.set(c.caseId, byMetric);
    for (const id of new Set(c.evidenceIds)) {
      const ev = latest.get(id);
      if (
        !ev ||
        ambiguous.has(id) ||
        ev.caseId !== c.caseId ||
        ev.configurationId !== c.configurationId ||
        ev.kind !== (ev.metric === 'clear_opening' ? 'opening_measurement' : 'accepted_envelope') ||
        ev.units !== canonicalUnits[ev.metric] ||
        !CaseEvidenceSchema.safeParse(ev).success
      )
        continue;
      const records = byMetric.get(ev.metric) ?? [];
      records.push(ev);
      byMetric.set(ev.metric, records);
    }
  }
  return (caseId: string, obj: ExhibitionObject, clause: ClauseVersion) => {
    const period = overlap(obj.displayInterval, clause.effectiveDates);
    if (!period || clause.units !== canonicalUnits[clause.metric]) return;
    const records = byCase.get(caseId)?.get(clause.metric);
    const applicable = records?.filter(
      (ev) =>
        (!ev.applicableObjectIds || ev.applicableObjectIds.includes(obj.objectId)) &&
        Date.parse(ev.timeCoverage.start) <= period.from &&
        Date.parse(ev.timeCoverage.end) >= period.to,
    );
    return applicable?.length === 1 ? applicable[0] : undefined;
  };
}
export type EvidenceIndex = ReturnType<typeof indexEvidence>;

export function peakLoad(objects: ExhibitionObject[]) {
  const events = new Map<number, number>();
  for (const o of objects) {
    const from = Date.parse(o.displayInterval.start),
      to = Date.parse(o.displayInterval.end);
    events.set(from, (events.get(from) ?? 0) + o.weightKg);
    events.set(to, (events.get(to) ?? 0) - o.weightKg);
  }
  let load = 0,
    peak = 0;
  for (const [, delta] of [...events].sort(([a], [b]) => a - b)) {
    load += delta;
    peak = Math.max(peak, load);
  }
  return peak;
}
