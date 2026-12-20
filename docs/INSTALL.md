# Running CaseFit

## Try it locally

From the repository root with Node 24 and npm installed, run

```powershell
npm ci
npm run dev
```

Open the Vite address shown in the terminal. The local workspace opens the [Curator’s Desk](MUSEUM.md). Use **Explore Collections** to enter the Torchlit Hall. Choose **Studio** or open `/#studio` to follow the steps below in the synthetic East Gallery on EXH-101. It saves to this browser's local storage. Use sample data on a trusted machine. The local mode never contacts Jira, Confluence or an AI provider. Opening `/#physics` goes directly to the separate gallery experiment.

1. Select Case B in the 3D view. The mounted textile needs 85 cm of opening width. B has 75 cm. Switch to **2D plan**, drag a case, and use **Undo**.
2. Select **Run checks**. Inspect the evidence, the modeled 90-day range and the suggested assignment to Case C. Apply the suggestion, then **Save & run checks**.
3. On **Review**, confirm you reviewed the findings and record a local decision. Synthetic exercises cannot record design acceptance.
4. Under **Requirements**, change the humidity maximum from 55% to 51%. Verify the edited limit, save and run again. The old decision is stale. Compare or restore the previous inputs from **Review**.
5. Open the exhibition name to export the draft, import a plan or reset the synthetic inputs. Imported clauses require verification. Resetting prepares another draft and preserves saved history.

## Build and verify

```powershell
npm run build
npm test
npm run forge:check
npm audit
```

The build typechecks every workspace, emits the local site to `app/ui/dist`, and builds the separate hosted app in `app/forge/static`. The Forge build bundles the workspace code into `app/forge/src/backend.js`, leaving Forge runtime packages external. Both generated directories and the generated backend file are ignored by Git. Rebuild before every deployment. The hosted build requires an Atlassian bridge and has no fallback to the local demo.

The local manifest check also imports the generated handler, tests the missing-context guard, and checks resource paths. It uses the installed Atlassian manifest library. Run the authenticated CLI lint separately.

For browser coverage with Python Playwright and Chromium installed, run

```powershell
node tools/offline-twin.mjs build/twin.html
python tools/check_twin.py build/twin.html
python tools/check_museum.py
python tools/check_forge_ui.py
```

Create the `build` directory first if absent. The first test covers the local product and the separate offline physics lab. The museum check covers case comparisons, preview, apply, undo, reload, desktop and touch exploration, the collection handoff and the illustrated fallback. The last check uses a simulated bridge for the packaged Jira panel, project page and museum save. The Forge tests in Vitest use controlled storage, API and queue doubles. These tests do not install an app or post a Jira comment.

## Connect a development site

Use the Forge CLI installed on your PATH. The root `npm run forge --` helper runs it from `app/forge` with a compatible Node 24 release, including on Windows machines whose default Node is too old for the CLI. Use an account authorized to deploy the specific app and a development Jira site.

```powershell
npm run forge -- login
npm run forge -- whoami
```

The app identifier in `app/forge/manifest.yml` belongs to the registered CaseFit app. Confirm contributor access before deploying updates. For a new app only, run `npm run forge -- register` and choose a name. Keep credentials out of files and chat. Then run

```powershell
npm run build
npm run forge -- lint
npm run forge -- deploy -e development
npm run forge -- install -e development --site YOUR-SITE.atlassian.net --product jira
```

For an existing development installation, use `install --upgrade` if the CLI requests it. Verify the site and product before changing an installation. Jira is required. Confluence is optional. Test the core flow on a Jira-only site before connecting Confluence separately.

### Access and records

- Open the CaseFit project page and enter the existing installation issue key, or open CaseFit on that issue. The server fetches the issue as the signed-in user, checks the project and Jira permissions, and binds storage to the numeric project and issue IDs inside the installation. The panel gets its issue from resolver context. There is no create-issue call.
- Browse access is required to view an issue's plan. Editors need Edit Issues. Verification and evidence changes require Edit Issues and a designated verifier. Publication requires Add Comments and a designated reviewer. Verifiers and reviewers default to project administrators. Set `CASEFIT_VERIFIERS` and `CASEFIT_REVIEWERS` as separate comma-separated lists of Atlassian account IDs in each Forge environment to replace these defaults. Redeploy after changing environment variables.
- Enter only shareable structured values and opaque references. Excerpt parsing stays in the browser. The collections system remains authoritative. The optional Confluence action reads a page version as the user and stores a `confluence:<numeric ID>` reference. CaseFit checks each active page once per request on reopening, checking, saving and publishing. Job progress contains only the revision and status. Opening the completed result checks access again. A changed version blocks publication. Refresh the reference, inspect the source and verify the revised limit.
- If a linked page is missing or restricted, restore access and retry. A verifier with edit permission can explicitly retire the affected requirements in a new revision. This discards prior checks and marks earlier decisions stale. Review and replace any applicable limits before running checks again. Rejected and superseded Confluence requirements are hidden. The previous snapshot with active links still requires access to those pages.
- Local checks run in a browser worker. Reopening an interrupted check allows a rerun once its Web Lock is released. Browsers without Web Locks use a five-minute timeout. A validator upgrade invalidates previous check results. Run checks again and save a new revision before replacing any previous decision.
- Each saved plan is immutable. Writes hold a short conditional KVS lease, compare the expected revision, and transact the snapshot and head. The previous job and review record are archived on the next save. The UI lists the 30 most recent revisions and decisions. No automatic retention purge is configured. Export only to authorized locations.
- A Forge queue receives the issue storage key, revision and job ID. The worker computes from a frozen snapshot, then checks the current revision and job ID again. Cancellation suppresses pending work and late results. It cannot interrupt an already executing numerical step. An interrupted browser-local run can be cancelled and restarted.
- A human may publish one decision per revision. Jira receives a short historical ADF comment containing the revision, decision, synthetic label when applicable and a random reconciliation marker. It contains no source text, inventory or scientific report. The panel is authoritative for current status. Edits mark decisions stale there and leave historical comments intact. Retry a rejected publication using **Reconcile publication**. On an ambiguous response the app searches for the original author's marker and will not blindly post again. If no match exists, inspect Jira before creating another revision.
- A positive planning decision requires passing saved checks, a real plan and a measured scenario covering the exhibition. No status grants conservation approval, moves objects or operates equipment.

## Working with a real plan

Create a new exhibition on a separate issue for real data. Initial room dimensions and device values are editable assumptions. Check the venue, object intervals, accepted evidence, case specifications and scenarios before interpreting predictions.

- **2D plan → Trace** loads a PNG, JPG or the first PDF page in the current tab. Click the endpoints of a known length, enter metres and calibrate. Trace corners in order, then replace the selected room or add a room. The reference is temporary. Only the geometry is saved. Use the inspector for exact coordinates. Positive Y points up and rotation is counterclockwise.
- **Inventory** adds cases and collection objects. Configure exterior and interior dimensions independently, then enter measured opening and accepted envelopes in Requirements. Changes to a case's physical specification can retire prior evidence. Record renewed measurements using the new configuration and evidence revision. A different loading is eligible only when covered by the applicable evidence.
- **Environment** supports room baselines, spatial resolution, openings, HVAC, vents, heat sources, lights, weather and multiple scenarios. Turn off constant room conditions for dynamic room behavior. Advanced JSON supports schedules, site coordinates, case initialization and lining inputs. CSV weather requires UTC timestamps, then numeric fields in the order displayed. A measured scenario must cover the full exhibition. No hardware feed is implied.
- **Checks** compares object assignments across the supplied scenarios. When the static assignment fits but there is a modeled conflict and no passing reassignment, the planner can try individual 0.5 m translations, 90° rotations and supported setpoint changes. Search is bounded. No global layout optimum or physical impossibility is claimed. A suggestion changes the draft and must be reassessed. Lighting uses case-top samples and object transmission. Shorter temporal effects and calibration uncertainty require professional interpretation.
- Limits per plan are 12 rooms, 32 cases, 40 objects, 100 clauses, 150 evidence records, four scenarios, eight linked pages and a 160 KB input. Large reports fail closed. Use representative weather intervals for the demonstration. See [model limits](MODEL_LIMITS.md).

## Distribution gate

Before sharing, verify the development installation with viewer, editor and reviewer accounts, concurrent edits, a stale result, and a retry. Verify an authorized release on a clean Jira-only site using a non-contributor administrator and the exact distribution link. Test optional Confluence access and revocation separately. The local checks cannot establish live tenant behavior, throughput or physical accuracy.

See Atlassian's [Forge CLI](https://developer.atlassian.com/platform/forge/cli-reference/), [app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/), [async events](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/) and [Jira issue comments](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/).
