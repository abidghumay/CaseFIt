# CaseFit

Conservation-aware generative exhibition design for Jira Cloud (Codegeist 2026 — Apps for Specialized Industries).

## Launch the workspace

From the repository root, run `npm ci` and `npm run dev`. Open the Vite URL for the interactive local simulation. To build the Jira project page, issue panel and server handlers, run `npm run build`. See [installation, account setup and demo walkthrough](docs/INSTALL.md) before deploying.

Start at the [Curator’s Desk](docs/MUSEUM.md). Select a case in the 3D gallery, compare its measurements and preview a suggested move before applying it to the working draft. **Explore Collections** opens the original Torchlit Hall. Use `/#studio` for the designer or `/#physics` for the standalone physics lab.

[Import a floor plan and check the Royal Manuscript](docs/FLOOR_PLANS.md) with the British Library display profile. The local example is available at `/#parchment`.

The designer shares one plan with requirements, environmental previews, full checks, alternative designs and human review. Local practice decisions stay in this browser. The hosted UI uses the Forge bridge and requires a registered app and an existing Jira task.

![The East Gallery at the Curator’s Desk](docs/curator-desk.png)

## Non-Negotiable Boundaries

1. **Jira Cloud is required; Confluence is optional.** The core design, checks, and review flow must work on Jira-only sites.
2. **Collections and loan records stay authoritative** in the existing museum collections system; CaseFit stores linked design revisions, verified constraint snapshots, and evidence.
3. **Link the existing Jira installation task** — never create a duplicate installation issue.
4. **No simulator or AI grants conservation approval or physically moves artifacts.** Every relevant edit marks the existing linked Jira review stale.

## Monorepo Structure

| Path | Owner | Responsibility |
| --- | --- | --- |
| `packages/studio` | Product | Shared plan validation, versioning, assessment and review rules for both runtimes |
| `packages/contracts` | All | Shared types, SI unit conventions, Zod validators, version policy, shared p. 18 fixture |
| `packages/physics` | Member 1 | Geometry compiler, weather/solar, RK2 state solver, metrics, benchmarks (`compile`, `simulate`) |
| `packages/optimizer` | Member 2 | Static/temporal validation, evidence checks, assignment & layout search (`validate`, `optimize`) |
| `packages/intelligence` | Member 2 | Source-linked clause extraction adapter, verification helpers, template explanations |
| `app/ui` | Member 3 (+ M1/M2 views) | React + Vite Forge Custom UI (2D/3D editor, charts, solver/evidence views, review controls) |
| `app/forge` | Member 3 | Forge manifest, resolvers, Jira/Confluence adapters, storage, async jobs, auth |
| `tests/` | All | Golden fixtures and cross-track acceptance tests (including p. 18 shared integration test) |
| `docs/` | All | Install instructions, model limits, architecture notes |

## Quick Start

```bash
npm ci
npm run build
npm test
```

See [docs/TEAM_GUIDE.md](docs/TEAM_GUIDE.md) for teammate instructions, track ownership, Git workflow, and release gates.

## Physics and assignment checks

Use `assessLayout(layout, clauses, evidence, scenarios, revision)` for the current plan. Pass the same inputs to `optimize(layout, clauses, evidence, scenarios, budget, revision)`. Each finalist runs through the same assessment. The product uses `@casefit/studio` for validated inputs and assessment orchestration. It requires at least one scenario.

- Set each scenario's model version to `compile(layout).modelVersion`. Include the normal operating scenario and any required stress scenarios. The simulation starts at the supplied UTC start, first weather sample, or earliest display start, in that order. It runs through the last display end, rounding up to the next sample. Temperature and RH checks use the whole run's extrema.
- Keep accepted evidence separate from predictions. A simulation cannot supply missing measurements. Check `validation.scope`, `overallStatus` and `scenarios` for each candidate. The low-level `optimize(..., [])` supports evidence-only comparisons. Check `verification` before interpreting search results. An incomplete check cannot establish physical infeasibility.
- Candidate margin uses the tightest evidence and simulated temperature or humidity limits. Electricity is the largest modeled total across scenarios, or `null` if unavailable. Assignment changes alone may leave the environment unchanged when the modeled physical inputs are identical.
- The UI uses a 90-day synthetic baseline. The separate gallery experiment uses its own room and controls. Neither supplies real museum measurements.

Run `npm run build` before `npm test` to refresh workspace exports. For the browser checks, run `node tools/offline-twin.mjs` followed by `python tools/check_twin.py` with Playwright Chromium installed.
