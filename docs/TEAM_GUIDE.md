# CaseFit Team Playbook & Development Instructions

Welcome to the **CaseFit** repository for **Codegeist 2026 (Apps for Specialized Industries)**.
Submission deadline: **22 December 2026, 12:00 PST (23 December 2026, 02:00 Bangladesh time)**. Team target: submit on the **evening of 22 December** with a buffer.

---

## 1. Non-Negotiable Product & Architecture Rules

1. **Jira Cloud is required; Confluence is optional.**
   - Keep Confluence optional in `app/forge/manifest.yml` and at runtime.
   - When deploying for the primary judge distribution link, select **Jira only** (selecting both Jira and Confluence restricts installation to dual-product sites).
2. **Link the existing Jira installation task — never create a duplicate.**
   - All review publications target `plan.linkedIssueId` (e.g. `EXH-101`).
3. **Collections and loan records stay authoritative** in the existing museum system.
   - CaseFit stores linked design revisions, verified constraint snapshots, and evidence.
4. **No simulator or AI grants conservation approval or physically moves artifacts.**
   - Every relevant edit marks any existing `sent`/`pending` Jira review as `stale`, even if a candidate still passes.
5. **Missing, unverified, stale, or unsupported inputs are never a pass.**
   - Return `needs_evidence_indeterminate`, never `meets_checked_conditions`.
6. **Keep domain packages pure.**
   - `packages/contracts`, `packages/physics`, `packages/optimizer`, and `packages/intelligence` must have **zero** `@forge/*` imports so they run identically in Node, Vitest, Forge backend, and Custom UI.

---

## 2. Three-Track Ownership

| Track | Owner | Owns | Key Interfaces / Entry Points |
| --- | --- | --- | --- |
| **Track 1: Physics & Geometry** | **Member 1** | `packages/physics`, plus chart/heatmap/time-series UI components in `app/ui` | `compile(layout)`, `simulate(model, scenario, options)` |
| **Track 2: Constraints, AI & Optimization** | **Member 2** | `packages/optimizer`, `packages/intelligence`, plus solver/evidence/candidate-diff UI components in `app/ui` | `validate(...)`, `optimize(...)`, `proposeClausesFromText(...)`, `explainValidationReport(...)` |
| **Track 3: Forge & Product Experience** | **Member 3** | `app/forge`, `app/ui` shell/2D-3D editor, storage, permissions, async jobs, Jira/Confluence adapters, deployment | `applyPlanUpdate(...)`, `createReviewPublication(...)`, `manifest.yml` |
| **Shared** | **All** | `packages/contracts`, `tests/`, `docs/` | `PlanRevision`, `ClauseVersion`, `CaseEvidence`, `createSharedIntegrationFixture()` |

> **Load-balancing rule:** Member 3 owns the shell/editor and final Forge integration—not every screen. Members 1 and 2 own their respective result/visualization components inside `app/ui`.

---

## 3. Quick Start & Daily Commands

Prerequisites: **Node 22+** (or Node 24) and **npm 10+**.

```bash
# 1. Install all workspace dependencies
npm install

# 2. Typecheck all TypeScript project references
npm run typecheck

# 3. Run the test suite (includes the mandatory p. 18 shared integration test)
npm test

# 4. Build the React Custom UI bundle (app/ui/dist)
npm run build --workspace=@casefit/ui
```

### SI Unit Conventions (`packages/contracts/src/units.ts`)
- Normalize units once at boundaries: **seconds (`s`)**, **meters (`m`)**, **watts (`W`)**, **joules (`J`)**, **pascals (`Pa`)**, **kelvin (`K`)**, **kg water / kg dry air (`kg/kg`)**.
- Convert ACH (`h⁻¹`) to `s⁻¹` via `achToPerSecond()`.
- Store relative humidity as a fraction (`0.0–1.0`); convert to `%` only in the UI.

---

## 4. Git Workflow & Cross-Review

1. **Protect `main`:** Always keep `main` in a compiling, deployable state. Never commit broken builds or unlabelled mocks.
2. **Branch per feature:** e.g. `feat/m1-rk2-solver`, `feat/m2-temporal-validator`, `feat/m3-forge-storage`.
3. **Shared contract changes:** Any change to `packages/contracts` must be agreed upon by all three members before merging.
4. **Mandatory checks before PR merge:**
   - `npm run typecheck` passes
   - `npm test` passes (including `tests/shared-integration.test.ts`)
   - `npm run build --workspace=@casefit/ui` passes
   - **1 teammate review** following the cross-review split:
     - **Member 1** reviews physics assumptions and optimization variables.
     - **Member 2** reviews solver outputs against independent brute-force/analytic calculations.
     - **Member 3** reviews permissions, Forge events, storage concurrency, and packaging.

---

## 5. Dependency Gates & Schedule (Bangladesh Time)

| Dates | Joint Gate |
| --- | --- |
| **Dec 12–13** | Freeze shared schema & p. 18 fixture (`packages/contracts`); minimal production Forge install; basic psychrometrics & validator. |
| **Dec 14–15** | Single-zone/case physics & exact assignment; editable persisted board in Forge; run first integrated fixture end to end. |
| **Dec 16–19** | Geometry, equipment, lighting, candidate search, simulation views, and revision review. *(Optional Confluence / Rovo agent only after core works.)* |
| **Dec 20–21** | Benchmarks, solver oracle, security/permissions, concurrency, stale jobs, and **second-site clean Jira-only installation**; freeze release. |
| **Dec 22** | Independent install/demo verification; record under-5-minute YouTube demo; finalize install instructions & submit before deadline. |

---

## 6. Mandatory Shared Integration Test (`tests/shared-integration.test.ts`)

All three tracks must keep the p. 18 fixture passing end to end (and in Forge once deployed):

- **T1 (Original fixture):** Mounted object `85 × 45 cm` straight-in opening, `48–55%` RH. Only **Case C** passes; **Case A** fails RH; **Case B** fails opening width.
- **T2 (Widen B to 86 cm + renewed evidence):** **Case B** and **Case C** pass; existing linked Jira review is marked `stale`.
- **T3 (Tighten RH upper limit to 51%):** Neither B nor C passes (`infeasible`).
- **T4 (Reset & remove C opening measurement):** Case C returns `needs_evidence_indeterminate` (never a pass); no verified candidate exists.

---

## 7. Release & Demo Gate Checklist

Before submission:
- [ ] **Clean Jira-only install:** A non-contributor site admin installs the exact production distribution link on a clean Jira-only site.
- [ ] **Optional Confluence test:** Tested separately on a dual-product site; core workflow verified without Confluence.
- [ ] **Security & Concurrency:** Server-side project/issue permissions verified; conditional revision writes reject stale revisions; no restricted contract text leaked to Jira comments, logs, or AI.
- [ ] **Under-5-minute demo story:**
  1. Open existing Jira installation task & load labeled synthetic project.
  2. Verify a source clause and check a conflicting layout.
  3. Run actual environmental calculations and display assumptions/limits.
  4. Generate an alternative, manually edit it, and recheck.
  5. Amend the lender limit and show the prior review becoming `stale`.
  6. Publish authorized review information to the existing Jira task.
