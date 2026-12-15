import { Twin } from './Twin.js';
import { usePreview } from './usePreview.js';
import { ENGINE_VERSION } from '@casefit/physics';
import { useState } from 'react';
import { createSharedIntegrationFixture } from '@casefit/contracts';
import { ConstraintsAndCandidatesView } from './components/ConstraintsAndCandidatesView.js';

type TabKey = 'designer' | 'physics' | 'constraints' | 'review';

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>(
    window.location.hash === '#physics' ? 'physics' : 'constraints',
  );
  const [fixture, setFixture] = useState(createSharedIntegrationFixture);
  const [weights, setWeights] = useState({
    installationCost: 1,
    operatingEnergy: 0.2,
    layoutDeviation: 1,
    conservationMargin: 0.5,
  });
  const { plan } = fixture;
  const assessment = usePreview({
    kind: 'assessment',
    ...fixture,
    weights,
    scenarios: [
      {
        scenarioId: 'synthetic-room',
        provenance: 'representative_synthetic',
        startUtc: plan.interval.start,
        weather: [],
        modelVersion: ENGINE_VERSION,
        timestepSeconds: 900,
        seed: 0,
        unsupportedConditions: [],
      },
    ],
  });
  const check = assessment?.value?.validation.scenarios[0];

  return (
    <main
      style={{ fontFamily: 'system-ui, sans-serif', padding: '1.5rem', maxWidth: 1040, margin: '0 auto' }}
    >
      <header style={{ borderBottom: '1px solid #d0d7de', paddingBottom: '1rem', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>CaseFit Exhibition Designer</h1>
        <p style={{ margin: '0.25rem 0 0', color: '#57606a' }}>
          Project: <strong>{fixture.plan.projectId}</strong> · Linked Jira Task:{' '}
          <strong>{fixture.plan.linkedIssueId}</strong> · Revision: <strong>r{fixture.plan.revision}</strong>
        </p>
      </header>

      <nav style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.5rem' }}>
        {(
          [
            ['designer', '2D/3D Designer (M3)'],
            ['physics', 'Environmental Twin (M1)'],
            ['constraints', 'Constraints & Candidates (M2)'],
            ['review', 'Review & Jira Handoff (M3)'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: 6,
              border: '1px solid #d0d7de',
              background: activeTab === key ? '#0969da' : '#f6f8fa',
              color: activeTab === key ? '#ffffff' : '#24292f',
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {activeTab === 'designer' && (
        <section>
          <h2>2D/3D Visual Designer</h2>
          <p>Owner: Member 3. React Konva 2D plan + Three.js 3D preview will mount here.</p>
          <p>
            Venue: {fixture.plan.layout.venueName} ({fixture.plan.layout.cases.length} cases)
          </p>
        </section>
      )}

      {(activeTab === 'physics' || activeTab === 'constraints') && (
        <section aria-label="Current plan simulation" aria-live="polite">
          <h2>Current plan · r{plan.revision}</h2>
          {assessment?.error ??
            (!assessment ? (
              'Checking the layout…'
            ) : (
              <>
                <p>Simulated room · Synthetic conditions · {check ? check.completedS / 86400 : 0} days</p>
                {plan.layout.objects.map((obj) => {
                  const id = obj.assignedCaseId;
                  const range = id && check?.ranges[id];
                  return (
                    <p key={obj.objectId}>
                      {obj.label} · {plan.layout.cases.find((c) => c.caseId === id)?.label ?? 'Unassigned'}
                      {range &&
                        ` · Predicted RH ${(100 * range.rh.min).toFixed(1)}–${(100 * range.rh.max).toFixed(1)}%`}
                    </p>
                  );
                })}
              </>
            ))}
        </section>
      )}

      {activeTab === 'physics' && (
        <>
          <h2>Separate gallery experiment</h2>
          <p>These controls affect the example gallery only.</p>
          <Twin />
        </>
      )}

      {activeTab === 'constraints' && (
        <section>
          <ConstraintsAndCandidatesView
            fixture={fixture}
            setFixture={setFixture}
            weights={weights}
            setWeights={setWeights}
            result={assessment?.value}
          />
        </section>
      )}

      {activeTab === 'review' && (
        <section>
          <h2>Human Review & Jira Handoff</h2>
          <p>
            Owner: Member 3. Publishes authorized review status to existing Jira issue{' '}
            <strong>{fixture.plan.linkedIssueId}</strong>. Never auto-approves or moves objects.
          </p>
        </section>
      )}
    </main>
  );
}
