import { useMemo, useState } from 'react';
import {
  createSharedIntegrationFixture,
  rhPercentToFraction,
  type ClauseMetric,
  type ClauseVersion,
  type RoomLayout,
} from '@casefit/contracts';
import {
  amendClause,
  explainCandidateDiff,
  explainValidationReport,
  proposeClausesFromText,
  verifyClause,
} from '@casefit/intelligence';
import { optimize, validate, type CuratorWeights } from '@casefit/optimizer';

export function ConstraintsAndCandidatesView() {
  const initial = useMemo(() => createSharedIntegrationFixture(), []);
  const [layout, setLayout] = useState<RoomLayout>(initial.plan.layout);
  const [clauses, setClauses] = useState<ClauseVersion[]>(initial.clauses);
  const [rawLoanText, setRawLoanText] = useState(
    'Maintain 48-55% RH and 18-22 C. Access: 85 x 45 cm clear opening.',
  );

  // Manual clause entry state (works without AI credits)
  const [manualMetric, setManualMetric] = useState<ClauseMetric>('illuminance_lux');
  const [manualMin, setManualMin] = useState('0');
  const [manualMax, setManualMax] = useState('150');
  const [manualSource, setManualSource] = useState('LOAN-MANUAL-1');

  // Curator weights
  const [weights, setWeights] = useState<CuratorWeights>({
    installationCost: 1.0,
    operatingEnergy: 0.2,
    layoutDeviation: 1.0,
    conservationMargin: 0.5,
  });

  const validation = useMemo(
    () => validate(null, clauses, layout, initial.evidence, initial.plan.revision),
    [clauses, layout, initial.evidence, initial.plan.revision],
  );

  const optimization = useMemo(
    () =>
      optimize(layout, clauses, initial.evidence, [], {
        maxStates: 5000,
        maxTimeMs: 2000,
        maxCandidates: 10,
        weights,
      }),
    [layout, clauses, initial.evidence, weights],
  );

  const paretoIds = useMemo(
    () => new Set(optimization.paretoCandidates.map((c) => c.candidateId)),
    [optimization.paretoCandidates],
  );

  const explanationLines = useMemo(() => explainValidationReport(validation), [validation]);

  function handleExtract() {
    const firstObj = layout.objects[0];
    if (!firstObj) return;
    const proposed = proposeClausesFromText({
      sourceDocumentId: 'LOAN-UPLOAD-1',
      sourceRevision: 'r1',
      objectId: firstObj.objectId,
      effectiveDates: firstObj.displayInterval,
      rawText: rawLoanText,
      page: 1,
    });
    if (proposed.length > 0) {
      setClauses((prev) => [...prev, ...proposed]);
    }
  }

  function handleAddManualClause() {
    const firstObj = layout.objects[0];
    if (!firstObj) return;
    const minVal = Number(manualMin);
    const maxVal = Number(manualMax);
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal > maxVal) return;

    const bounds =
      manualMetric === 'relative_humidity'
        ? { min: rhPercentToFraction(minVal), max: rhPercentToFraction(maxVal) }
        : { min: minVal, max: maxVal };

    const next: ClauseVersion = {
      clauseId: `manual-${manualMetric}-${clauses.length + 1}`,
      version: 1,
      objectId: firstObj.objectId,
      metric: manualMetric,
      bounds,
      units: manualMetric === 'relative_humidity' ? 'fraction' : manualMetric,
      effectiveDates: firstObj.displayInterval,
      source: {
        sourceDocumentId: manualSource.trim() || 'MANUAL-ENTRY',
        sourceRevision: 'r1',
        locator: 'Manual entry',
      },
      state: 'proposed',
    };
    setClauses((prev) => [...prev, next]);
  }

  function handleVerify(clauseId: string, decision: 'verified' | 'rejected') {
    setClauses((prev) =>
      prev.map((c) => (c.clauseId === clauseId ? verifyClause(c, 'registrar.ui', decision) : c)),
    );
  }

  function handleAmendRhUpper(clause: ClauseVersion, newUpperPct: number) {
    const { superseded, amended } = amendClause(
      clause,
      { min: clause.bounds.min, max: rhPercentToFraction(newUpperPct) },
      'registrar.ui',
      `r${clause.version + 1}`,
    );
    setClauses((prev) =>
      prev.map((c) => (c.clauseId === clause.clauseId && c.version === clause.version ? superseded : c)).concat(amended),
    );
  }

  function handleAssignCase(objectId: string, caseId: string) {
    setLayout((prev) => ({
      ...prev,
      objects: prev.objects.map((o) =>
        o.objectId === objectId ? { ...o, assignedCaseId: caseId || undefined } : o,
      ),
    }));
  }

  function handleReset() {
    const fresh = createSharedIntegrationFixture();
    setLayout(fresh.plan.layout);
    setClauses(fresh.clauses);
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ color: '#57606a', fontSize: '0.9rem' }}>
          Synthetic fixture loaded · Manual entry &amp; deterministic checks work without AI credits
        </span>
        <button type="button" onClick={handleReset}>
          Reset Fixture
        </button>
      </div>

      <section style={{ padding: '1rem', border: '1px solid #d0d7de', borderRadius: 8 }}>
        <h2 style={{ marginTop: 0 }}>1. Document Intelligence &amp; Manual Clause Entry</h2>
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <input
            type="text"
            value={rawLoanText}
            onChange={(e) => setRawLoanText(e.target.value)}
            style={{ flex: 1, padding: '0.4rem 0.6rem', border: '1px solid #d0d7de', borderRadius: 4 }}
          />
          <button type="button" onClick={handleExtract}>
            Extract Proposed Clauses
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <select value={manualMetric} onChange={(e) => setManualMetric(e.target.value as ClauseMetric)}>
            <option value="relative_humidity">relative_humidity (%)</option>
            <option value="temperature">temperature (K)</option>
            <option value="illuminance_lux">illuminance_lux</option>
            <option value="lux_hours">lux_hours</option>
            <option value="clear_opening">clear_opening (m)</option>
          </select>
          <input
            type="number"
            value={manualMin}
            onChange={(e) => setManualMin(e.target.value)}
            placeholder="Min"
            style={{ width: 80 }}
          />
          <input
            type="number"
            value={manualMax}
            onChange={(e) => setManualMax(e.target.value)}
            placeholder="Max"
            style={{ width: 80 }}
          />
          <input
            type="text"
            value={manualSource}
            onChange={(e) => setManualSource(e.target.value)}
            placeholder="Source Doc ID"
            style={{ width: 140 }}
          />
          <button type="button" onClick={handleAddManualClause}>
            Add Manual Clause
          </button>
        </div>

        <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
          {clauses
            .filter((c) => c.state !== 'superseded')
            .map((c) => (
              <li key={`${c.clauseId}-${c.version}`} style={{ marginBottom: '0.4rem' }}>
                <strong>{c.clauseId}</strong> ({c.metric}, v{c.version}) —{' '}
                <code>{c.state}</code> [{c.source.sourceDocumentId}@{c.source.sourceRevision}]
                {c.state === 'proposed' && (
                  <span style={{ marginLeft: '0.5rem' }}>
                    <button type="button" onClick={() => handleVerify(c.clauseId, 'verified')}>
                      Verify
                    </button>{' '}
                    <button type="button" onClick={() => handleVerify(c.clauseId, 'rejected')}>
                      Reject
                    </button>
                  </span>
                )}
                {c.state === 'verified' && c.metric === 'relative_humidity' && (
                  <span style={{ marginLeft: '0.5rem' }}>
                    <button type="button" onClick={() => handleAmendRhUpper(c, 51)}>
                      Amend Upper RH to 51% (T3)
                    </button>
                  </span>
                )}
              </li>
            ))}
        </ul>
      </section>

      <section style={{ padding: '1rem', border: '1px solid #d0d7de', borderRadius: 8 }}>
        <h2 style={{ marginTop: 0 }}>2. Evidence Freshness &amp; Deterministic Validation</h2>
        <div style={{ marginBottom: '0.75rem', fontSize: '0.9rem', color: '#57606a' }}>
          <strong>Case Evidence Revisions:</strong>{' '}
          {initial.evidence.map((ev) => `${ev.caseId}:${ev.metric}=${ev.revisionId}`).join(' | ')}
        </div>
        {layout.objects.map((obj) => (
          <div key={obj.objectId} style={{ marginBottom: '0.5rem' }}>
            <label>
              <strong>{obj.label}</strong> assigned case:{' '}
              <select
                value={obj.assignedCaseId ?? ''}
                onChange={(e) => handleAssignCase(obj.objectId, e.target.value)}
              >
                <option value="">-- Unassigned --</option>
                {layout.cases.map((c) => (
                  <option key={c.caseId} value={c.caseId}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ))}
        <p>
          <strong>Validation Status:</strong> <code>{validation.overallStatus}</code>
        </p>
        <pre style={{ background: '#f6f8fa', padding: '0.75rem', borderRadius: 6, overflowX: 'auto' }}>
          {explanationLines.join('\n')}
        </pre>
      </section>

      <section style={{ padding: '1rem', border: '1px solid #d0d7de', borderRadius: 8 }}>
        <h2 style={{ marginTop: 0 }}>
          3. Ranked Feasible Candidates ({optimization.searchStatus})
        </h2>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.9rem' }}>
          <label>
            Cost weight:{' '}
            <input
              type="number"
              step="0.1"
              value={weights.installationCost}
              onChange={(e) => setWeights((w) => ({ ...w, installationCost: Number(e.target.value) || 0 }))}
              style={{ width: 60 }}
            />
          </label>
          <label>
            Deviation weight:{' '}
            <input
              type="number"
              step="0.1"
              value={weights.layoutDeviation}
              onChange={(e) => setWeights((w) => ({ ...w, layoutDeviation: Number(e.target.value) || 0 }))}
              style={{ width: 60 }}
            />
          </label>
          <label>
            Margin weight:{' '}
            <input
              type="number"
              step="0.1"
              value={weights.conservationMargin}
              onChange={(e) => setWeights((w) => ({ ...w, conservationMargin: Number(e.target.value) || 0 }))}
              style={{ width: 60 }}
            />
          </label>
        </div>
        <p style={{ marginTop: 0, color: '#57606a' }}>
          Explored: {optimization.diagnostics.exploredStates} | Pruned:{' '}
          {optimization.diagnostics.prunedStates} | Proved minimum moves:{' '}
          {String(optimization.provedOptimalMoves)}
        </p>
        {optimization.candidates.length === 0 ? (
          <p>No verified feasible candidate found.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
            {optimization.candidates.map((cand) => (
              <li key={cand.candidateId} style={{ marginBottom: '0.5rem' }}>
                <strong>{cand.candidateId}</strong>
                {paretoIds.has(cand.candidateId) && (
                  <span style={{ marginLeft: '0.4rem', color: '#0969da', fontWeight: 600 }}>[Pareto]</span>
                )}{' '}
                (moves: {cand.movesFromBase}, margin:{' '}
                {cand.objectiveScores.conservationMargin.toFixed(3)}) —{' '}
                {explainCandidateDiff(layout, cand).join('; ')}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
