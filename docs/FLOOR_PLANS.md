# Import a gallery and check the Royal Manuscript

In a new local session, open `/#parchment`. In Jira, start the Royal Manuscript example in a fresh plan. Existing saved plans keep their own terms. Resetting a synthetic draft replaces its unsaved changes.

## Bring in the rooms

1. Choose **Studio → Designer → Import floor plan**. Select your drawing or try the [East Gallery DXF](../app/ui/src/east-gallery.dxf). The example has a 12 × 8 m gallery and a 64 m² L-shaped annex. They share a wall.
2. Confirm the selected rooms, drawing units and ceiling height. For a PDF or image, mark the endpoints of a known distance and enter the real distance in metres. Check several spans against measured dimensions. Exclude borders, shafts and any duplicate outlines.
3. Choose **Apply floor plan**. This replaces the draft room list in one undoable edit. View the plan in 2D and 3D. The lower-left corner of the selected bounding box becomes the origin. Any existing room settings follow list order. Change individual ceiling heights in the Inspector.
4. Check the placement of cases and environmental devices. **Reposition cases** tries a grid of possible initial locations. **Clear existing equipment** removes the draft's openings, vents, HVAC, lights and heat or moisture sources. Only select it when you intend to rebuild those inputs. A change of room can invalidate existing case evidence on save.
5. In **Environment**, select the annex, enter an example temperature of 19 °C and then 50% RH. Keep the East Gallery at 20 °C and 68% RH. Compare the room air map. The two rooms remain independent unless you configure a connecting opening. Save and run checks.

## What the geometry means

- For exact horizontal wall coordinates, export the interior room boundaries in ASCII DXF model space (up to 8 MB). Use closed, straight 2D POLYLINE or LWPOLYLINE outlines, or connected LINE segments with matching endpoints on the same layer and elevation. Split shared walls at junctions. Room labels come from layer names. CaseFit reads supported drawing units and prompts for unknown ones. Review the [Autodesk polyline reference](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-748FC305-F3F2-4F74-825A-61F04D757A50.htm) when exporting.
- Export curved or blocked geometry as reviewed straight boundaries first. Native DWG, embedded blocks, arcs, holes, stairs and multiple levels in one plan are unsupported. Choose a single floor. Limits include 12 rooms, 512 vertices per room, 500 m overall span and 160 KB per draft.
- PDF page one, PNG and JPEG use approximate detection of bright enclosed interiors surrounded by continuous dark lines. Scans, wall thickness, symbols and door gaps can distort results. Use **2D plan → Trace** for manual corrections or use a dimensioned CAD outline.
- The drawing file stays in the browser. The saved plan contains geometry, labels and a scale note. Ceiling heights, construction, openings, lighting, air handling and operating conditions need independent inputs. Import does not create a CFD model.

## Check the loan

**Requirements → British Library** offers six proposed limits for each object, alongside any existing clauses. Review the [British Library general conditions, sections 6.4–6.6](https://www.bl.uk/about/governance/borrow-for-exhibitions) and the signed loan. Individual parchment loans can be stricter.

| Display condition | General limit | Method |
| --- | --- | --- |
| Temperature | 18–21 °C | Accepted envelope and simulation |
| Relative humidity | 45–55% | Accepted envelope and simulation |
| Temperature change | Up to 2 °C within 24 h | Accepted swing envelope and rolling sampled range |
| Humidity change | Up to 5 percentage points within 24 h | Accepted swing envelope and rolling sampled range |
| Visible light on object | Up to 50 lux | Accepted envelope, lighting model and object transmission |
| UV | 0 µW/lm | Accepted evidence only |

The rolling check compares sampled highs and lows across midnight and includes readings exactly 24 hours apart. It cannot see excursions between samples. Security, monitoring records, materials, installation and lender approvals remain manual checks in the guidance panel.

The fictional manuscript adds its own 70 × 40 cm opening requirement. Only the synthetic example preloads verified sample clauses, fictional case records, lamps and a transmission factor. Both B and C start at 52% RH. Case B crosses the ceiling after about 59 hours and reaches 55.57% at 72 hours. Case C stays within the general limits. A later change to a 51% ceiling would be a fictional new lender instruction.

## Verification

Run `npm run build`, `npm test`, and `python tools/check_floorplan.py` with Playwright Chromium. The browser test uses the local production build with an isolated browser profile. No Jira records change.
