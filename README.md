# CaseFit

Conservation-aware generative exhibition design for Jira Cloud (Codegeist 2026 — Apps for Specialized Industries).

## Non-Negotiable Boundaries

1. **Jira Cloud is required; Confluence is optional.** The core design, checks, and review flow must work on Jira-only sites.
2. **Collections and loan records stay authoritative** in the existing museum collections system; CaseFit stores linked design revisions, verified constraint snapshots, and evidence.
3. **Link the existing Jira installation task** — never create a duplicate installation issue.
4. **No simulator or AI grants conservation approval or physically moves artifacts.** Every relevant edit marks the existing linked Jira review stale.

## Monorepo Structure

| Path | Owner | Responsibility |
| --- | --- | --- |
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
npm install
npm run typecheck
npm test
```

See [docs/TEAM_GUIDE.md](docs/TEAM_GUIDE.md) for teammate instructions, track ownership, Git workflow, and release gates.
