import { useState } from 'react';
import { createSharedIntegrationFixture } from '@casefit/contracts';

type TabKey = 'designer' | 'physics' | 'constraints' | 'review';

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('constraints');
  const fixture = createSharedIntegrationFixture();

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '1.5rem', maxWidth: 1040, margin: '0 auto' }}>
      <header style={{ borderBottom: '1px solid #d0d7de', paddingBottom: '1rem', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>CaseFit Exhibition Designer</h1>
        <p style={{ margin: '0.25rem 0 0', color: '#57606a' }}>
          Project: <strong>{fixture.plan.projectId}</strong> · Linked Jira Task:{' '}
          <strong>{fixture.plan.linkedIssueId}</strong> · Revision: <strong>r{fixture.plan.revision}</strong>
        </p>
      </header>

      <nav style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem' }}>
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
          <p>Venue: {fixture.plan.layout.venueName} ({fixture.plan.layout.cases.length} cases)</p>
        </section>
      )}

      {activeTab === 'physics' && (
        <section>
          <h2>Environmental Digital Twin</h2>
          <p>Owner: Member 1. Zone-level heatmaps, time-series charts, and uncertainty flags will mount here.</p>
        </section>
      )}

      {activeTab === 'constraints' && (
        <section>
          <h2>Constraints, Evidence & Candidates</h2>
          <p>Owner: Member 2. Source-linked clauses, evidence freshness, and ranked candidate diffs will mount here.</p>
          <ul>
            {fixture.clauses.map((c) => (
              <li key={c.clauseId}>
                <strong>{c.clauseId}</strong> ({c.metric}) — state: <code>{c.state}</code>
              </li>
            ))}
          </ul>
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
