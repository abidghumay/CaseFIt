# Curator’s Desk

![East Gallery with the case opening conflict highlighted](curator-desk.png)

Run `npm ci` and `npm run dev` from the repository root. The homepage displays the active exhibition. The bottom row opens the designer, checks and human review. **Studio** also opens the designer.

## Try the East Gallery sample

1. Drag to rotate the gallery. Select Case A to see why its relative humidity range conflicts with the textile’s requirements. Use **Compare cases** for the opening dimensions and relative humidity evidence. Missing measurements show as unknown.
2. Select **Back to Case B**, then **Preview Case C**. The miniature moves the mounted textile into the proposed case. **Back** cancels the preview.
3. Choose **Apply to draft** to change the assignment and open Case C in the designer. Undo the move to keep the original exercise, or save and run checks. The desk distinguishes a live preview from completed checks on a saved revision.
4. Return using **Curator’s Desk** in the studio. **Explore Collections** opens the Torchlit Hall. The back arrow in the hall returns to the desk without discarding the draft.

The preview uses the current exhibition’s case geometry. The architectural finishes and lighting are decorative. Only an editable draft with an eligible single-object optimizer suggestion can apply a move from the desk. Moves between occupied cases and alternatives that change multiple assignments stay in the studio. A preview never saves a revision or publishes a review.

## The Torchlit Hall

![The three portals as shown in the app](torchlit-hall.png)

## From visitor to curator

Select **Explore Collections** or open `/#collections` locally. Use `/#studio` for the current plan or `/#physics` for the separate physics experiment.

1. Touch the figure of Alexander on the left to approach the relief and enter Gaugamela. Open **About this site** for historical context.
2. Select the painted amphora, drag to rotate it and use the zoom buttons or mouse wheel. Choose **Add to collection**.
3. Return to **Grand Hall**. Take a tour of Deir el-Bahri and Paharpur. Add the perfume flask and palm-leaf manuscript to the same collection.
4. Open **Collection** and choose **Design exhibition**. The designer adds a case for each new selection. Try **Move or swap contents**, orbit the gallery and preview the spotlight. Use the 2D plan to adjust placements.
5. Choose **Save revision** to persist the plan. **Save & run checks** runs the existing assessment workflow. The starter textile still has a deliberate opening-width conflict.

**Studio** opens the current plan directly. Only **Design exhibition** imports selections. Removing a selection from the tray leaves previously imported objects in the plan. Remove those in the designer or undo the import. Reloading restores the saved plan. Unimported tray selections last for this session in the editor.

## Navigation

| Intent | Controls |
| --- | --- |
| Walk | WASD, up and down arrows, tap the ground or drag the touch pad |
| Look around | Drag the scene or turn with left and right arrows |
| Enter or inspect | Select a figure, object or label, or press 1, 2 or 3 in left-to-right order |
| Guided visit | Select **Guided tour**, use the arrows to move, then the middle button to enter or inspect |
| Rotate | Drag the object or focus its viewer and use the arrow keys |
| Return | Escape closes a dialog, ends a tour or returns to the hall. **Reset view** restores the starting camera |
| Help | Select **Controls** or press H |

The visitor can move within the hall and each viewing terrace. The scenery beyond the terrace provides historical context. The three entrance figures are textured sculptural reliefs built into their arches. The nine display objects have independent 3D meshes and can turn through 360 degrees. The app respects reduced motion. If WebGL fails, the illustrated view retains selection and the studio provides a 2D plan. Sound is opt-in and generated locally.

## Jira and data boundaries

From the Forge project page, open an existing Jira issue. On an empty issue, an editor can choose **Load synthetic gallery** for the desk or **Explore Collections** for the hall. Existing project plans open at the desk. The issue panel stays compact and opens the checks workflow. See [installation](INSTALL.md#connect-a-development-site) for registration and deployment.

- Import requires an editable synthetic draft. The curator can still explore the sites from a real plan.
- The importer keeps existing placements and assignments, skips duplicates and aborts the entire operation if any new case cannot fit. The single change supports undo and redo.
- Illustrative dimensions, case parameters and masses support the exercise. New objects start pinned. No verified requirement, measured light, source or approval is created. Missing requirements remain unknown. The spotlight slider affects the preview in this tab only.
- The local browser and hosted Jira workspaces use separate storage. The hall does not publish anything to Jira. The normal review and publication actions still require permissions.

## Art and sources

The scenes are imaginative reconstructions. The objects are illustrative designs with no claim of excavation or provenance. The visitor notes link to [Encyclopaedia Iranica on Gaugamela](https://www.iranicaonline.org/articles/gaugamela-/), [The Met on Hatshepsut's temple](https://www.metmuseum.org/art/collection/search/544449) and [UNESCO on Paharpur](https://whc.unesco.org/en/list/322/).

The generated rotunda, distant scenery and object illustrations are packaged under `app/ui/public/museum`. The relief data is a row-major 462 by 259 grid of unsigned depth samples derived from the rotunda artwork using [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small). The renderer builds the geometry locally. The model weights are not shipped. Cinzel and Cormorant Garamond are bundled with their OFL licenses. The app needs no external asset host.

## Reproduce the checks

Run `npm run build`, `npm test` and `npm run forge:check`. With Python Playwright and Chromium installed, run the following from the repository root.

```powershell
python tools/check_museum.py
python tools/check_forge_ui.py
```

The first exercises case comparisons, preview and apply, walking, tours, reduced motion, mixed collection imports, swap, undo, redo, saved revisions, touch navigation and WebGL fallback. Add `--screenshots <directory>` for visual review. The second tests the built Forge resource with a simulated bridge, including the artifact ID in the save request. Live permissions, queues, storage and Jira publication require a registered development installation.
