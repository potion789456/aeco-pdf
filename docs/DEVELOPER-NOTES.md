# AECO Viewer — Phase 7

A web-first PDF viewer and markup tool for architecture, engineering and construction (AECO) drawings. It's the foundation for a modern alternative to Bluebeam Revu, with real-time multiplayer reviews.

```bash
npm install
npm run collab:install   # once: installs the collaboration server in /server
npm run collab           # terminal 1 — Hocuspocus on ws://localhost:1234/collab
npm run dev              # terminal 2 — http://localhost:5173
npm run vision           # optional, terminal 3 — AI service (see Phase 6)
```

Sign in with a name and role, then open a PDF. To try multiplayer on one machine, open a second window and choose *Sign in as someone else*. Sign-in is stored per tab, so each window can be a different person.

Everyone who opens the same file lands in the same review room automatically, because the room is derived from a SHA-256 hash of the PDF. You'll see each other's cursors, selections, live edits, calibrations and Tool Chest.

If the server isn't running, the app works local-only: edits are kept in IndexedDB and sync once you reconnect. Copy `.env.example` to `.env.local` to point at another server (`VITE_COLLAB_URL`), or set it to an empty string for fully offline use.

| Key | Action |
|---|---|
| `Ctrl/⌘ + K` | Command palette. Every action and every Tool Chest preset lives here; type a number to jump to that page |
| `V` (`H`) | Select / Pan: click to select, drag a shape to move it, drag handles to resize or reshape, drag empty paper to pan |
| `Shift`+click, `Ctrl/⌘ + A` | Add to or remove from the selection / select everything on the page |
| `R` / `O` / `P` / `M` (`L`) / `C` | Rectangle / Revision Cloud / Polyline / Measure Length / Calibrate Scale |
| `G` | Detect Room Area (AI): click inside a room |
| Click a hyperlink · `Alt+←` · `Shift+L` | Follow a sheet link · go back · show all links (see Phase 7) |
| `Ctrl/⌘ + Shift + E` | Flatten & Export PDF |
| `1`–`9` | Arm the Tool Chest preset in that slot |
| `T` | Toggle the right panel (Inspector + Tool Chest). It also opens by itself when you select something |
| `Delete` / `Backspace` | Delete the selection |
| `Ctrl/⌘ + Shift + S` | Save the selection to the Tool Chest |
| `Esc` | Peels back one layer at a time: cancels the gesture (a drag snaps back), then clears the selection, then returns to Select / Pan |
| `Space`+drag, middle-drag | Pan with any tool active |
| Wheel, pinch | Zoom at the cursor (`Shift`+wheel pans) |
| `Shift+1` (`F`) / `=` / `-` / `Shift+0` | Zoom to fit / in / out / 100% |
| `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z` | Undo / redo. Only ever *your own* changes, never a colleague's |
| `PgUp` / `PgDn` | Previous / next page |
| `Shift + M` | Toggle the Markups List (quantity takeoff) |
| ⌘K › *Compare with Revision…* | Overlay another issue of the drawing: red = removed, green = added |
| `Ctrl/⌘ + O` | Open a PDF |
| ⌘K › *Sign Out* | Switch user |

**Drawing with the polyline tool**

- Click to add each point.
- Double-click or press `Enter` to finish.
- Click the first point to close the shape, which makes a zone with an area label.
- `Backspace` removes the last point.
- Open paths show their total length (useful for checking egress travel distance), and closed shapes show their area, once the page is calibrated.

Two-point tools accept either click–click (precise) or press–drag–release (fast). Hold `Shift` to snap to 45°, or to draw a square with the rectangle tool.

---

## 1. Tech stack recommendation

| Concern | Choice | Why |
|---|---|---|
| Shell | **Tauri 2** for desktop, same code for the web | About 10× smaller and lighter than Electron. The Rust side can call **native PDFium** (`pdfium-render`) for the heaviest sheets and for local file I/O. |
| UI | **React 19 + Vite + TypeScript** | Vite rather than Next.js, because this is a canvas app with no SEO or SSR needs. Next.js can be added for marketing pages and the project dashboard. |
| PDF rendering (Phase 1) | **pdf.js 5 (legacy build)**, parsing in a Web Worker | Mature and Apache-2.0 licensed. It handles fonts, CMaps, JBIG2 and JPX (through WASM). Behind the `PdfEngine` interface it is easy to replace. |
| PDF rendering (Phase 2+) | **PDFium compiled to WASM**, tiled, running in a worker pool (for example the `@embedpdf/pdfium` build) | PDFium is the engine inside Chrome and is BSD-licensed. It can render any sub-rectangle at any scale to an `ImageBitmap` inside a worker, which is what a tile pyramid needs. pdf.js has to re-run a page's whole operator list for every render, and that is its ceiling on 50 MB+ vector sheets. **Avoid MuPDF.js unless you buy a commercial licence**, because it is AGPL. |
| Markup layer | Canvas2D now, then **PixiJS v8 (WebGL/WebGPU)** once sheets carry 10k+ markups | Markups are retained, hit-testable vector geometry stored in PDF space. Use **rbush** (an R-tree) for viewport culling and picking. |
| Multiplayer | **Yjs** + **Hocuspocus** (y-websocket server with auth and persistence) + **y-indexeddb** for offline use | The CRDT is already the source of truth in Phase 1 (`DocStore`). The Awareness protocol provides live cursors and selections. |
| App state | Yjs for shared state, plain React state or **Zustand** for local UI state | Keeping the two apart avoids syncing ephemeral UI state to other users. |
| UI kit | **Radix primitives + Tailwind** (shadcn/ui), **cmdk** for Cmd+K, **Lucide** icons | Accessible, unstyled building blocks that give a Linear-style look without heavy chrome. |
| Geometry | **Clipper2** (WASM) and **JSTS** | Polygon booleans for area cut-outs, offsets for walls, and snapping. |
| Spatial AI | Server: **Python + FastAPI**. Detection with YOLO-family or DETR models fine-tuned on symbols. Rooms from **PDF vector paths** (wall-line extraction → planar graph → polygonize) plus **SAM 2** on raster-only scans. Client: **ONNX Runtime Web (WebGPU)** for small models such as symbol matching on a selected region. | The key idea is to use the vector content first. CAD PDFs contain exact wall linework, which gives better room boundaries than pixels. |
| Storage | **Postgres** (projects, permissions, markup snapshots) + **S3/R2** (PDFs addressed by content hash) | Using a content hash means the same sheet uploaded by ten people is stored once. |

## 2. System architecture

```
┌──────────────────────────── Screen (one <div class="stage">) ─────────────────────────────┐
│ 4. DOM overlay   – remote cursors (CursorOverlay), later text editors                     │
│ 3. Markup canvas – committed markups + active tool draft; receives all pointer input      │
│ 2. PDF canvas    – PageRasterizer composite: paper → BASE image → DETAIL frame (or tiles) │
└───────────────────────────────────────────────▲───────────────────────────────────────────┘
                                                │ every layer derives its transform from ONE Camera
                              screen = view · zoom + (x, y)
                              view   = page.viewTransform · pdfUserSpace
┌────────────────────────┐   ┌─────────────────────────────┐   ┌─────────────────────────────┐
│ PdfEngine (worker)     │   │ DocStore (Yjs Y.Doc)        │   │ Tools (state machines)      │
│ parse, fonts, raster   │   │ markups, calibrations       │◄──│ down/move/up → draft/commit │
│ pdf.js → PDFium tiles  │   │ UndoManager (local origin)  │   └─────────────────────────────┘
└────────────────────────┘   └──────────────┬──────────────┘
                                            │ Hocuspocus provider + Awareness (Phase 3)
                                            ▼
                               sync server ─ Postgres snapshots ─ S3 PDFs ─ AI workers
```

These principles apply to both the Phase 1 code and the later phases:

1. **One camera and one coordinate truth.** Markups are stored in PDF user space (points, y-up). They never depend on zoom, rotation or device, so each collaborator sees the same geometry, and it maps 1:1 onto PDF annotations on export.
2. **Canvases are viewport-sized, never page-sized.** An A0 sheet at 400% would need a canvas about 50k px wide, which crashes browsers. Only the visible region is rendered: pdf.js `offsetX/offsetY` now, tiles later.
3. **Two-level raster.** A low-res *base* of the whole page is always available. A sharp *detail* frame is rendered after the camera settles (debounced and cancellable). While you move, the last frame is reprojected with a GPU `drawImage`, which keeps pan and zoom at 60 fps even when a sheet takes seconds to rasterize.
4. **React handles the chrome and the imperative core handles the hot path.** `ViewerController` owns input and painting with at most one rAF per frame. Pointer moves never trigger React renders.
5. **The CRDT is the model from day one.** Local edits are tagged with a `LOCAL` origin, so undo reverts only your own changes and never a collaborator's.
6. **Measurements are derived, not stored.** Labels are computed at draw time from the page calibration. Re-calibrating a sheet updates every length and area on it instantly, for everyone. This is Bluebeam-style "dynamic" behaviour for free.

## 3. Phase 7: Sheet links, markup status, Flatten & Export

| Where | What it does |
|---|---|
| ⌘K › *Batch Link All Sheets* / *Batch Link This Sheet* | Finds sheet references in the PDF text ("A-101", "4/M-200", "See Sheet 03", detail bubbles) and turns them into clickable hyperlinks |
| Click a link (Select tool) | Opens the referenced sheet. Dragging from a link still pans |
| `Alt+←` or the **← A-101** chip | Back to exactly where you were, at the same page, zoom and position |
| `Alt`+click a link | Selects it, so you can retarget or delete it |
| `Shift+L` | Show Hyperlinks: outlines every link on the sheet |
| ⌘K, type `a50` | Jumps straight to sheet A-501 |
| Inspector › **Status**, Markups List status cell, ⌘K › *Mark as …* | Punch-list status: None / Accepted / Rejected / Completed / Void |
| `Ctrl/⌘+Shift+E` | Flatten & Export PDF |

### Batch Link (`src/links/`)

```
 page.getTextContent()        ── pdf.js worker (content-stream parsing, fonts)
   └─ packRuns → Float64Array (8 numbers per run, transferred) + one joined string
        └─ links.worker.ts: buildLines → regex → quads → title-block candidates
             (4 pages in flight; the UI thread only relays messages)
 all pages ─ buildSheetIndex ─ Yjs `sheets` ─ resolveRefs ─ doc.addMarkups(links)   ← one transaction, one Ctrl+Z
```

1. **Line assembly** (`buildLines`) is rotation-aware. Runs are grouped by direction (whole degrees), then by baseline (within 35% of the font size), then ordered along the line. Gaps become spaces and big gaps start a new line. The result is one string per visual line, plus the start and end position of **every character** along the text direction. So `"SEE SHEET A-" + "201"` split across two runs still matches, and a match gets an **exact sub-string quad** in PDF user space (vertical and rotated text included).
2. **Patterns** (`sheetRefs.ts`) run in priority order over each line, uppercased without changing its length. Characters a stronger match used can't be reused by a weaker one.

   | Kind | Matches |
   |---|---|
   | detail | `4/A-501`, `DETAIL 4/M-200`, `12 / A5.01`, `SECTION B OF SHEET S-201` |
   | keyword | `SEE SHEET A-201`, `REFER TO DWG. NO. M-200`, `SHT A3.02`, `REFER TO A-101` |
   | page | `SEE SHEET 03`, `SEE PAGE 4`. A plain number needs a verb, and `SHEET 3 OF 12` is ignored |
   | bare | a standalone sheet number (drawing lists, callouts) |
   | bubble | a bare number with a short detail number stacked just above it (the classic two-part bubble). The link covers both |

   The sheet-number grammar covers ISO 19650 container ids (`PRJ-AED-ZZ-01-DR-A-1001`), US NCS / AIA (`A-101`, `A101`, `AD-101`, `FP-1001`, `A2-101`), decimal series (`A1.01`) and short hyphenated numbers (`A-01`). Deliberately, it does **not** match word + space + number, because "RM 101" is a room tag.
3. **Sheet index.** Each page's own number comes from, in priority order:
   - its bookmark ("A-101 Ground Floor Plan", which also gives the title)
   - its page label
   - a title-block guess, scored by font size × position (bottom-right) × being next to "SHEET NO." / "DRAWING NUMBER".

   If a number is claimed by two pages, the stronger claim wins. The index is **stored in Yjs** (`sheets`), so a teammate's run is reused. Numbers someone typed in the Inspector (*Sheet no.*, shown when nothing is selected) are never overwritten.
4. **Resolution.** A reference becomes a link only if its sheet is in the index. That filters out room tags such as `OFFICE B-101` and grid labels. A reference to the page it's on (the title block) is dropped as a self-reference, and a re-run skips links that already exist.

A link is an ordinary Yjs markup, `type: "hyperlink"`, with `style.opacity: 0`, `quad`, `target: { page, sheet, detail? }`, `text` and `origin: { kind: "auto-link" }`. It shares everything with other markups: the spatial index, sync, undo, delete and presence. Links stay out of the Markups List and the takeoff, *Select All* and *Clear Page*.

**Click interception.** `TransformEngine.linkAt()` returns the link under the pointer only when nothing drawn is there, Alt isn't held and the link isn't already selected. Drawn markups always win over the invisible links underneath them. `ViewerController` starts a normal pan on pointer-down. On pointer-up, if the pointer moved less than 4 px, it calls `followLink()`, which pushes `{ page, camera }` onto the Back stack and changes `pageIndex`.

**Performance.** 200 A1 sheets with about 1,500 text runs each (6.7 MB) were fully indexed and linked in **7.5 s**, producing 1,400 links. The UI thread's worst task in that time was **68 ms**, and that was the single Yjs insert. One page of 20k runs parses in about 275 ms in the worker. Parsed pages are cached per open document, so *Batch Link This Sheet* after a full run is instant.

### Status workflow (the punch list)

Schema v5 adds `status` (a Yjs key, last writer wins) and **one key per history event** on the markup's map: `h:<eventId> = { id, by, from, to, at }`. The snapshot decodes these keys into `markup.history`, sorted by time.

A nested `Y.Array` would be the obvious choice, but existing markups don't have one. It would have to be created on first use, and two people setting a status at the same moment would both create it under the same key. One array, and one person's history entry, would be lost. Unique keys can't collide. The two-offline-clients test shows both entries surviving.

`doc.setStatus(ids, status, by)` writes the status and the history event **in one transaction**. Peers get them together, and one `Ctrl+Z` reverts both. Status changes appear in the same UI as everything else:

- **Inspector:** a Status dropdown (multi-select shows *Mixed…*). The comment thread is now an **Activity** thread that mixes comments with events such as "*Ben marked as Accepted on 28 Sep 2026, 1:20 AM*".
- **Markups List:**
  - an inline Status cell with its own dropdown, and a "Status set" column (who and when)
  - *Group by Status*, and a status filter (Open / Hide Rejected & Void / one status)
  - Status in the CSV export
  - conditional formatting: Completed rows tinted green, Accepted rows with a blue edge, Rejected rows tinted red, Void rows muted and struck through
- **Canvas:** a coloured status pill on each shape's corner (a dot when the shape is small on screen). Rejected and Void markups fade to 35%.
- **⌘K:** *Mark as Accepted / Rejected / Completed / Void*, and *Clear Status*, applied to the whole selection.

### Flatten & Export (`src/export/`)

`FlattenDialog` gets the original bytes. The app keeps the `File` handle rather than a second copy of a 50 MB buffer. It sends a plain snapshot of the markups to `flatten.worker.ts` (bytes are transferred in and out, not copied), and pdf-lib does the rest off the UI thread. pdf-lib is in the worker bundle only; the main bundle doesn't carry it.

- **Vector content, not images.** Each page's original content is wrapped in `q … Q`, so an unbalanced graphics state in the source can't move anything. Our own content stream is then appended in **PDF user space**, the same coordinates the markups are stored in, so they land exactly where they were drawn.
  - Rects, polylines, dimension lines and arrowheads are written as paths.
  - Clouds are drawn as quarter-circle Béziers bulging outward.
  - Dash patterns scale with the pen width, as they do on screen.
  - Fill and stroke opacity come from an ExtGState (`ca` / `CA`).
- **Measurement labels** (area, length) are baked as 7 pt Helvetica in a white pill. The text matrix follows the page `/Rotate`, so labels read upright on rotated sheets. Characters outside WinAnsi become "?" rather than failing the export.
- **Rejected and Void are left out.** The dialog shows the counts before you export.
- **Hyperlinks become native `/Link` annotations** with `/Dest [page /Fit]` and QuadPoints. The contractor's copy stays clickable in Acrobat, Bluebeam and browsers.
- Options: *measurement labels*, *keep links*, *only pages with markups*. Links to dropped pages are dropped too. Encrypted PDFs get a clear message.

**Verified (Phase 7).**

- **Unit tests (19 new, 33 in total).**
  - Link parsing: split runs, lower case, rotated text quads, bubbles, numeric references, title-block scoring, ISO 19650 numbers, the full index → resolution path, bookmarks beating title blocks, and a 20k-run performance check.
  - Status: the one-step undo, and history surviving two offline clients.
  - Other schema changes: takeoff rows carry status, and manual sheet numbers are kept.
  - Flatten: the q/Q wrapper, statuses skipped, Béziers, dash patterns, label text, `/Link` destinations, only-marked pages, and upright labels on a `/Rotate 90` page.
- **Two-window browser test (40 checks).** It runs on a generated 4-sheet set that includes a rotated sheet, a detail bubble and a room tag. It covers:
  - Batch Link from ⌘K running in the Web Worker, with the index `A-001 A-101 A-201 A-501`
  - exactly the 8 expected links, each quad within 1.2 pt of its text, synced to the second user, and no duplicates on a re-run
  - hover cursor, drag-to-pan, click-to-follow (including on the rotated sheet), Back at the same zoom, Alt+click to inspect, and ⌘K sheet jumps
  - a status set by Ben and shown in Anna's thread, list cells, palette commands, row formatting, grouping, filtering, CSV and undo
  - Flatten in its worker, native links to pages 3, 4 and 4, and the exported file re-opened in the viewer, with rendered pixels checked (Accepted/Completed fills present, Void/Rejected absent)
- **Earlier suites.** Phases 2–6 all still pass.

## 4. Phase 6: Spatial AI and auto-markups

```bash
npm run vision:install   # once: pip install -r services/vision/requirements.txt
npm run vision           # terminal 3 — FastAPI on http://localhost:8008
```

Put `ANTHROPIC_API_KEY` in `services/vision/.env` (see `.env.example`), and use the **same `JWT_SECRET`** as the collab server. The service verifies the same sign-in token. Without a key, *Find similar* and room tracing still work; only text-query detection needs Claude. See [`services/vision/README.md`](services/vision/README.md).

| Where | What it does |
|---|---|
| Select a rectangle or cloud › Inspector › **AI** › *Find in region* | Type "doors", "duplex outlets", "smoke detectors" (or tap a chip). Claude finds every instance inside that box. |
| Same panel › *Find similar in view* | Treats the selected box as an **exemplar** and finds every copy of that exact symbol in the visible area, including rotated ones. It uses OpenCV template matching: free, deterministic and pixel-exact. |
| `G` or ⌘K › *Detect Room Area (AI)* | Click inside a room. You get a closed, filled polygon with its area, traced through door gaps and around furniture and text. |

Every result lands as ordinary shared markups. Colleagues see them live, they appear in the Markups List, and **one `Ctrl+Z` removes the whole run**.

### Pipeline

```
 Inspector ─ Crop & Extract (vector re-render @200 dpi, no markups) ─▶ toDetectionRequest()
     │                                   { room, page, pdfBox, dpi, imagePngBase64, query, exemplar?, provider }
     ▼  POST /api/detect  (Bearer JWT, rate-limited)
 server.py ─▶ tile (1400 px, 15% overlap) ─▶ per tile, concurrently:
                 pre-resize to Claude's tier ─▶ Messages API + structured outputs ─▶ rescale ─▶ sanitize
             ◀─ offset tiles back ─ NMS (IoU 0.5) ─ reading order
     ▼  { detections: [{ box:[x1,y1,x2,y2] crop px, label, confidence, source }] }
 translateAIBoxToPDFSpace(box, frame) ─▶ insertDetections(doc, …) ─▶ one Yjs transaction
```

### The prompt, and how it forces strict JSON (`services/vision/vision/prompts.py`)

Asking nicely for JSON isn't enough, so three layers make the output machine-safe.

1. **Structured outputs.** The request sets `output_config.format = { type: "json_schema", schema: DETECTION_SCHEMA }`. The API then constrains decoding to the schema, so the reply always parses and never carries prose or a code fence:

   ```jsonc
   { "detections": [ { "box": [x_min, y_min, x_max, y_max],   // numbers, absolute px, top-left origin
                       "label": "door", "confidence": 0.0–1.0 } ],
     "symbol_description": "one sentence: the visual cue matched" }   // additionalProperties: false everywhere
   ```

   The schema can't express "exactly 4 numbers" (structured outputs ignore `minItems`/`maxItems`/`minimum`), so that rule sits in the field description and is **enforced again server-side**.

2. **An exact coordinate contract in the prompt.** The system prompt makes Claude an AECO detector. It must find every instance and draw tight boxes around the symbol rather than its tag. It must skip legends, schedules and title blocks, and it gets the drawing conventions for doors, outlets, detectors, racks and sanitaryware. The user turn says:

   ```
   Find all instances of: "doors".
   The drawing image is exactly 1400 × 988 pixels. Every box must lie within x ∈ [0, 1400] and y ∈ [0, 988].
   Return each as box = [x_min, y_min, x_max, y_max] in pixel coordinates of this image.
   Be exhaustive: scan the image systematically left-to-right, top-to-bottom before answering.
   ```

   Claude answers in the pixel space of the image *after* the API's own resize. The service therefore **pre-resizes each tile to the model's tier** using the docs' `resized_size` helper (2576 px long edge on current models, 1568 on Haiku). It sends the tile with `transformations: { oversized_image: "error" }`, so the stated W × H is exactly what the model sees, and then scales boxes back to the original crop. Tiling at 1400 px keeps a symbol about the same size as a person would see it at 100%, which matters more for recall than resolution does.

3. **Server-side sanitising** (`boxes.sanitize`). Each box is reordered and clamped to the image. Boxes that are degenerate (< 2 px) or implausibly large (> 60% of the tile, usually a whole-room box) are rejected. Duplicates across tile overlaps are merged with per-label NMS.

The model defaults to `claude-sonnet-5` (`VISION_MODEL`). Claude 3.5 Sonnet has been retired, and the current models are much better at spatial grounding. `claude-opus-5-5` is the most accurate.

### Crop pixels → PDF points (`src/ai/coords.ts`)

Crop & Extract renders the region in *view space*: the page after `/Rotate` and the page box, at an exact `scale` (px per pt, so 200 dpi = 200/72). Each extract carries its `CropFrame`: `{ scale, viewBox, viewTransform }`. Going back is a two-step inversion:

```ts
view = { x: viewBox.minX + u / scale,  y: viewBox.minY + v / scale }   // crop px → view pt (undo crop + scale)
pdf  = invert(viewTransform) · view                                     // view pt → PDF user space (undo y-flip, rotation, origin)
```

`translateAIBoxToPDFSpace(box, frame)` maps **all four corners** and takes their bounds. On a rotated sheet an image-space box's corners swap roles in PDF space, so mapping only two would give a wrong or negative-size box. The unit tests cover flat and 90°-rotated pages and a round trip through `pdfToCropPixel`. In the browser test, Claude-path boxes land within ±3 pt of the real symbols (under 1.5 pt in practice).

### Yjs insertion (`src/ai/autoMarkup.ts`)

`insertDetections(doc, detections, { page, frame, query, engine, requestedBy })` does the following:

- It makes sure the built-in **AI Detection** preset exists (semi-transparent yellow `#facc15` at 30%, in an "AI" chest group).
- It drops detections below the confidence threshold (0.35).
- It skips any box that overlaps an existing AI markup from the **same query** (IoU ≥ 0.5), so re-running a search never duplicates.
- It writes every result with a single `doc.addMarkups()`, which is one Yjs transaction. That means one network update and one undo step.

Each markup is a normal rectangle:

```ts
{ type: "rect", author: "AI Assistant", subject: "AI · Doors", presetId: "builtin:ai-detection",
  label: "door · 92%",
  origin: { kind: "ai-detect", engine: "claude-sonnet-5", query: "doors", confidence: 0.92,
            runId, requestedBy: "Anna" } }
```

Because `author` is "AI Assistant", *Group by Author* in the Markups List shows **AI Assistant (n)**, and *Group by Subject* gives a count per query. That is effectively a door schedule. `origin` records who asked and which engine answered, so a reviewer can tell an AI suggestion from a human markup. `insertRoom()` does the same for traced rooms (the **AI Room Area** preset: dashed green, 15% fill, subject "AI · Room"). The result is a closed polyline, so its area is live and re-calibration updates it.

### Room tracing (`POST /api/segment-room`, `vision/segment.py`)

This uses classical image processing rather than SAM, because it's deterministic and fast (tens of ms) and needs no GPU.

1. **Ink mask.** Pixels darker than a threshold count as walls or linework.
2. **Close door openings.** A morphological *closing* with a square element about the width of a door (1200 mm at the page's calibration, or 30 pt uncalibrated) bridges wall gaps. A square element keeps corners sharp; a disc (`diagonal_walls=True`) is better for angled walls.
3. **Flood-fill from the click.** The fill fails with a clear message if it leaks to the image edge ("room is not closed inside this view — zoom out or close the gap"). Holes left by furniture, text and hatching are then filled.
4. **Polygon.** The largest contour is simplified, snapped orthogonal, and moved out half a pixel to the true wall face. In the test a 400 × 300 pt room traced as **4 vertices, within 0.04%**.

The app renders the visible area at 150 dpi, sends the click converted with `pdfToCropPixel`, and maps the polygon back with `translatePolygonToPDFSpace`.

For raster-only scans, a SAM 2 endpoint could sit behind the same contract. For true CAD PDFs, the better long-term route is on the roadmap: reading wall vectors straight from the PDF.

### Caveats

- **Claude's boxes are approximate.** Counts are good, but boxes can be a few pixels loose and small, dense symbols can be missed. The panel says so, and every result is an editable, deletable markup with its confidence in the label. Use *Find similar* when you need an exact count of one standard symbol.
- **Cost.** A 1400 px tile is roughly 1,800–2,500 image tokens. A full A1 sheet at 200 dpi is about 20 tiles, so *Find in region* on a zone is the sweet spot. Token usage is logged per request.
- **Data.** Drawing crops are sent to the Anthropic API. The token and user ID stay on your server.

**Verified (Phase 6).**

- **Python (19 unit tests).** Covered in the service README.
- **TypeScript (14 unit tests).** Coordinate maths on flat and rotated pages, plus insertion (preset, metadata, confidence filter, dedupe, single undo) and room insertion.
- **Two-window browser test (13 checks).** It runs against the real Python service with a local stand-in for the Anthropic endpoint, which checks the request shape and returns door boxes. It covers:
  - 6 doors inserted, within ±3 pt of the real symbols, with the correct preset and metadata
  - the second user seeing them in one update
  - a re-run adding no duplicates
  - the Markups List showing *AI Assistant (6)*
  - one `Ctrl+Z` removing the whole run
  - *Find similar* finding 6/6
  - a room traced to 4 vertices at 149.28 m² (true value 149.34 m²)
  - a forged JWT being rejected
- **Earlier suites.** Phases 2–5 still pass.
- **Not yet tested.** The real Claude API call hasn't run yet, because it needs your key. The Python service used a small FastAPI stand-in, because the registry is blocked here. The first `pip install` exercises the real packages.

## 5. Phase 5: Markups List, quantity takeoff, revision overlay

### Markups List (`shell/markups/`, `Shift+M`)

A resizable bottom panel; drag its top edge. Its height is published as the `--bottom` CSS variable, so the canvas, toolbar and side panel make room for it. It lists every markup in the Yjs document.

- **Columns:** Page · Subject · Label · Author · Date · Length · Area · Count · Comments, plus any custom columns.
- **Sorting** is by clicking a header.
- **Grouping** is by Subject, Page or Author, with **bold subtotals**. For example, all "Hotel Zone" polygons are summed into one area.
- **Filtering:** a text filter, and a *This page* toggle.
- **Grand total** in the footer.
- **Units:** metric or imperial. Each page uses its own calibration, so quantities are correct even when sheets have different scales.
- **Row click** selects the markup and centres it on the canvas, switching page if needed. Selecting on the canvas highlights and scrolls to its row.
- **Label** and custom values are edited inline (double-click). Comments are added in the Inspector.

```
Yjs doc ──(throttled ~8 Hz)──▶ buildRows (per-markup WeakMap cache) ──▶ TanStack Table
                                                                        (sort · group · aggregate · expand)
                                                                               │
                                                     @tanstack/react-virtual ◀─┘  (only visible rows are in the DOM)
```

**Keeping the table fast during a drag.**

1. Only the Markups List subscribes to document changes, so no other part of the app re-renders when a markup moves.
2. Updates are throttled to about 8 per second, leading and trailing, so the canvas keeps the frame budget.
3. `buildRows` caches rows by markup, so unchanged markups keep the same row object and their memoised `<LeafRow>`s skip rendering.
4. Rows are virtualised, so 10,000 markups cost about the same as 30.

In the test, a 20-frame resize changed exactly one of six rows in the DOM.

### Quantity takeoff and custom columns (`viewer/model/takeoff.ts`, shared through Yjs)

| Shape | Length | Area |
|---|---|---|
| Rectangle / cloud | perimeter | w × h |
| Closed polyline | perimeter | shoelace area |
| Open polyline (egress, circulation) | total length | — |
| Dimension | length | — |

Uncalibrated pages show "—", not 0. Sums also stay "—" when nothing in a group is measurable.

**Custom columns** are shared by the team: `columns` + `columnOrder` in Yjs. Each value is stored as its own `f:<columnId>` key on the markup's `Y.Map`, so two people filling different columns on the same markup both keep their edits.

- **Text** or **Number** columns are typed per markup. Typing into a *group* row's cell ("set all…") fills every markup in that group.
- **Formula** columns are computed per markup. Examples: `area * 4500` (cost at 4,500 per m²), `area * rate` (using a *Number* column called Rate), `round(cost * 1.1, 2)`. Formulas are parsed by a tiny safe evaluator: `+ − × ÷ ( )`, `min max round ceil floor abs`, and variables `area length count` plus other columns. There's no `eval`, so formulas typed by anyone in the room are safe to run.

**CSV export** writes exactly the current view: filter, sort and grouping.

- Each group is followed by a `Subtotal` row, and a `Total` row ends the file.
- Numbers are written raw, so Excel sums them correctly. Units are in the headers, e.g. `Area (m²)`.
- The file has a UTF-8 BOM so Excel shows `m²` correctly, and a guard against spreadsheet formula injection.

### Revision overlay (`viewer/render/RevisionCompositor.ts`)

⌘K › *Compare with Revision…* loads a second PDF. It's rendered with the **same camera** by its own `PageRasterizer` and blended on the GPU with Canvas2D composite operations:

```
per issue:  white paper + page raster  →  "saturation" with grey  (desaturate; colour drawings become grey)
                                       →  "screen" with the tint  out = 255 − (255 − v)(255 − C)/255
                                                                  (white stays white, black ink becomes exactly C)
blend:      current (red #ff0000)  ⊗ multiply ⊗  revision (green #00ff00)
            both   → (255,0,0)·(0,255,0) = black   unchanged
            current only → red                     removed
            revision only → green                  added
```

- The cross-fade slider fades each layer towards white (0 = current issue only, 1 = revision only). *Hold to flash* swaps issues until you release.
- *Colour* off gives a plain grey overlay.
- Pages are compared by number, and a notice warns when the page counts differ.
- In the test, the pixels came out exactly right: an unchanged line was (9,9,1), a removed line (255,0,0), an added line (0,255,0), and paper (255,255,255).

### Crop & Extract (`ai/regionExtract.ts`, Phase 6 plumbing)

With a rectangle or cloud selected, **Inspector › Crop & Extract** re-renders exactly that PDF region at 200 dpi. It renders from the vectors rather than cropping the screen, so the result doesn't depend on your zoom and contains no markups.

It returns a `Blob`, a data URL and **base64**, plus the region in PDF points. `toDetectionRequest()` builds the payload for the Phase 6 vision service: `{ room, page, pdfBox, dpi, imagePngBase64 }`. The detections it returns can be mapped straight back onto the sheet.

## 6. Phase 4: editing, multiplayer selections, identity

### Transform engine (`viewer/select/TransformEngine.ts`, `viewer/model/transform.ts`)

- **Hit-testing** goes through `DocStore.pickAt`: first a spatial grid query, then an exact geometry test from the top of the z-order down.
  - Filled shapes hit anywhere inside them; hollow ones only near their outline, so you can click through an empty cloud.
  - Handles are hit-tested in screen pixels.
- **Handles:** eight box handles (corners and midpoints) for every shape, plus vertex handles for polylines and dimension lines. Vertex handles win when they overlap a box handle.
  - The resize cursor follows the handle's on-screen direction, so it's right on rotated sheets too.
  - `Shift` keeps the aspect ratio. Dragging past the opposite edge mirrors the shape.
- **Streaming:** each drag frame is written to Yjs, coalesced to one transaction per animation frame. Collaborators watch the shape move live, and a multi-selection moves as one transaction.
  - `beginGesture`/`endGesture` make the whole drag a single undo step.
  - Transforms are always computed from the geometry at the start of the drag, so there's no drift.
  - `Esc` mid-drag restores the original shape.
- **Line weight** isn't scaled by a resize, as in Bluebeam.

### Spatial index (`viewer/model/spatialIndex.ts`)

A uniform 64 pt grid per page. It's kept up to date incrementally as records change, from local edits or from peers, using `YCollection`'s `onRecord` hook.

A grid beats an R-tree here because shapes move continuously, and a grid update is just remove + insert with no rebalancing. Very large shapes go in a separate list so they don't fill thousands of cells.

Measured in headless Chromium with 5,000 markups on one sheet:

- **Hit-testing:** about 12 µs per `pickAt`, matching a brute-force check on every sampled point.
- **Viewport culling** (kicks in above 300 markups on a page): at 400% zoom only 153 shapes are drawn instead of 5,001.
- **Labels:** measurement labels are only drawn once a shape is at least 56 px on screen, and their text is formatted lazily. This cut a full-sheet repaint from about 160 ms to about 30 ms, in software rendering.

### Multiplayer selections and the soft lock (`collab/presence.ts`)

Awareness now carries `selection: string[]` and `grabbing: string | null`.

- **Other people's selections** are drawn in their colour with a name tag. While someone is dragging a shape, the tag reads "Ben · editing" and the box turns solid.
- **Soft lock:**
  - If someone is already dragging a markup, your grab is refused and a notice appears. The cursor shows `not-allowed` while you hover it.
  - The Inspector shows "Ben is editing this right now".
  - Delete is blocked while someone is dragging the shape.
  - If two people grab the same shape in the same instant, both get a "last change wins" warning. The CRDT still converges.

### Property Inspector (`shell/Inspector.tsx`, `shell/RightPanel.tsx`)

The top of the right panel changes with context:

| Context | What it shows |
|---|---|
| Selection | Style (colour, weight in mm, line type, fill and opacity, arrowhead), live measurements (W/H/area, length, perimeter), author and time, who else has it selected, *Save to Tool Chest*, *Delete*. Edits apply to every selected markup and stream to everyone. |
| Armed preset | Rename or restyle the shared preset |
| Plain tool | Your own default style for that tool (local), with *Save as preset* |
| Nothing | A hint |

### Identity and authentication

```
LoginScreen ──POST /auth/login {name, role, id}──▶ server.js ──signs HS256 JWT (server-held secret)──▶ token
  │ stored per tab (sessionStorage) + remembered (localStorage) for "Continue as …"
  ▼
HocuspocusProvider({ token: tokenSource() })  ──ws──▶  onAuthenticate: verifyJwt → context.user
     └ called on every (re)connect: re-issues silently when expired or when you signed in offline
```

- The `?name=` URL parameter is gone.
- The server rejects missing, tampered, expired and `alg: none` tokens. `server/jwt.test.js` covers these (`npm run test:server`).
- If the server is unreachable at sign-in, you can *Continue offline*. The provider gets a real token automatically once the server is back.
- Server settings: `JWT_SECRET` (**set it in production**; a dev secret is used with a warning otherwise), `TOKEN_TTL_HOURS` (12).
- **Swapping in real SSO (OIDC/Azure AD)** only changes `/auth/login` and `authClient.signIn`. Everything downstream already uses the token.

## 7. Project structure (after Phase 7)

```
services/vision/                Python FastAPI: /api/detect, /api/segment-room (see its README)
server/
  server.js                     Express + express-ws + @hocuspocus/server; /auth/login; rooms persisted to server/data/*.ydoc
  jwt.js, jwt.test.js           dependency-free HS256 sign/verify + tests
src/
  App.tsx                       sign-in gate → open PDF → room id → CollabSession → DocStore → <Workspace>
  config.ts                     COLLAB_URL / AUTH_URL
  auth/                         LoginScreen, authClient (signIn, offline identity, token refresh)
  ai/regionExtract.ts           Crop & Extract → PNG/base64 + CropFrame + DetectionRequest
  ai/coords.ts                  translateAIBoxToPDFSpace, cropPixelToPdf / pdfToCropPixel, polygons
  ai/visionClient.ts            detect() / segmentRoom() → vision service (Bearer JWT, abortable)
  ai/autoMarkup.ts              insertDetections / insertRoom → one Yjs transaction, author "AI Assistant"
  links/sheetRefs.ts            line assembly, sheet-reference regexes, quads, sheet index, resolution (pure)
  links/links.worker.ts         Batch Link text analysis off the UI thread; linkClient.ts wraps it
  links/batchLink.ts            orchestration: text → worker → index (Yjs `sheets`) → hyperlink markups
  export/flatten.ts             pdf-lib: bake markups as vectors, skip Rejected/Void, /Link annotations (pure)
  export/flatten.worker.ts      runs flatten off the UI thread; exportPdf.ts wraps it + download
  collab/                       network + presence
    session.ts                  Y.Doc + HocuspocusProvider + y-indexeddb; connection status store
    presence.ts                 typed awareness wrapper: throttled cursor/tool broadcast, stable Peer[]
    CursorOverlay.tsx           remote cursors, re-projected through *your* camera on every repaint
    room.ts, identity.ts        room = SHA-256(PDF); Identity storage (per tab + remembered), stable colours
  shell/                        the app shell (React)
    Workspace.tsx               full-screen layout + providers
    RightPanel.tsx              right panel: Inspector (top) + Tool Chest (below); T / auto on select
    Inspector.tsx               contextual properties: selection → preset → tool style
    ToolChest.tsx, SavePresetForm.tsx, Notice.tsx, InspectorExtras.tsx (label, comments, crop & extract)
    RevisionBar.tsx             revision overlay controls + second-PDF loader
    markups/                    MarkupsList (TanStack + virtual), columns (single spec per column),
                                useTakeoffRows (throttled, cached), ColumnEditor, EditableCell, exportCsv, csv
    PresenceBar.tsx             connection status, avatars (click → jump to them), chest toggle
    FloatingToolbar.tsx         active tool/preset · scale · zoom
    CommandPalette.tsx          ⌘K palette; lists static commands + one per preset
    AIPanel.tsx                 Inspector › AI: Find in region (Claude) / Find similar (template)
    RoomDetectFlow.tsx          G tool → trace room → AI Room markup
    BatchLinkFlow.tsx           Batch Link progress + cancel; FlattenDialog.tsx: export options + summary
    DocumentChip, CalibrationFlow, useGlobalHotkeys, WorkspaceContext
  commands/registry.ts          static COMMANDS + getCommands() (adds a command per preset, slots 1–9)
  state/uiStore.ts              LOCAL UI state: tool/preset, selection[], toolStyles, panel, notices, page, zoom
  components/ui/                shadcn-style wrappers: command (cmdk), dialog & tooltip (Radix), kbd
  viewer/
    ViewerController.ts         camera, input, painting (culled); delegates Select-tool input to TransformEngine
    select/TransformEngine.ts   select / move / resize / reshape, rAF-coalesced Yjs writes, soft lock
    model/store.ts              DocStore (schema v3): markups, calibrations, tool chest
    model/collection.ts         YCollection: ordered Y.Map-of-Y.Maps with cached, stable snapshots
    model/presets.ts            built-in chest + default tool styles + pen weights (mm)
    model/markupGeometry.ts     outlines, bounds, exact hit-tests
    model/spatialIndex.ts       per-page uniform grid (hit-testing + viewport culling)
    model/transform.ts          handles, translate, resize, vertex reshape (pure functions)
    model/takeoff.ts            quantities in real units, formula language, row building (pure, unit-tested)
    render/RevisionCompositor.ts  red/green revision overlay
    render/drawMarkups.ts       rect, cloud (scallops), polyline (dash, arrow), length, selection
    tools/                      pan, rect, cloud, polyline, length, calibrate
    ui/                         StyleEditor, PresetSwatch, CalibrateDialog, icons
```

### Network layer

```
 Browser A ─┐                                      ┌─ Browser B
  Y.Doc ◀──▶ HocuspocusProvider ══ ws /collab ══ Hocuspocus (server.js) ══ ws ══ HocuspocusProvider ◀──▶ Y.Doc
  │  └─ awareness: {user, cursor:{page,x,y}, tool}        │ Database ext → data/<room>.ydoc
  └─ y-indexeddb (offline copy, instant reload)            └─ onAuthenticate (JWT) · /auth/login · /health · /rooms
```

- **Document sync** is Yjs's CRDT protocol, so concurrent edits merge without locks. Nothing is checked in or out.
- **Awareness** (presence) is ephemeral and never persisted.
  - Cursors are sent in PDF coordinates at up to about 25 Hz, and each client projects them through its own camera. A colleague zoomed to 800% on a riser detail and you at 25% on the masterplan point at the same element.
  - Closing a tab removes its cursor immediately.
- **Offline-first.** The seeding of built-in presets waits for the first server sync (or a 2.5 s grace period when offline), and the built-ins have fixed IDs. So two people opening a new drawing at the same moment can't create duplicate presets, and a preset the team deleted doesn't come back.
- **What's shared and what isn't.** Only markups are shared, not the PDF itself; each reviewer opens their own copy of the same issue. Uploading sheet sets (S3 + content hash) is on the roadmap.
- **Server settings** (env vars): `PORT` (1234), `DATA_DIR` (./data), `JWT_SECRET`, `TOKEN_TTL_HOURS`, `ALLOWED_ORIGINS` (also applied to CORS on `/auth/login`). `GET /rooms` shows the live rooms and how many people are in each.

### How the state flows

```
 keyboard ─▶ useGlobalHotkeys ─┐
 ⌘K palette ───────────────────┼─▶ COMMANDS[i].run(ctx) ─┬─▶ uiStore.setTool / setPage   (local, zustand)
 toolbar clicks ───────────────┘                          ├─▶ viewer.fit / zoomBy         (camera)
                                                          └─▶ doc.undo / clearPage        (shared, Yjs)

 uiStore ──subscribe──▶ ViewerController ──swap tool / load page
 ViewerController ──setZoom / requestCalibration──▶ uiStore ──▶ FloatingToolbar, CalibrationFlow
 tools ──addMarkup──▶ DocStore (Y.Doc) ──observeDeep──▶ canvas repaint + React hooks (useCalibration…)
```

There are two stores on purpose.

- **zustand** holds state that belongs to one user: which tool, which modal, which page, the zoom level.
- **Yjs** holds state that belongs to the document: markups and calibrations.

This split is why Phase 3 multiplayer won't leak one person's tool switch or zoom to everyone else.

### Yjs document (schema v5; older docs load as-is)

```
doc
├─ meta          Y.Map   { schema: 3, presetsSeeded: true }
├─ markups       Y.Map<id, Y.Map>   id · type · page · author · createdAt · subject · presetId · style(JSON) · geom(JSON)
├─ order         Y.Array<id>        draw / z-order
├─ calibrations  Y.Map<page, Calibration>
├─ presets       Y.Map<id, Y.Map>   id · name · kind · group · builtIn · createdBy · createdAt · style(JSON)
├─ presetOrder   Y.Array<id>        chest order (slots 1–9 = first nine)
├─ columns       Y.Map<id, Y.Map>   custom Markups List columns: name · key · type · formula · prefix…
├─ columnOrder   Y.Array<id>
├─ comments      Y.Array<Comment>   append-only { id, markupId, author, text, at }
└─ sheets        Y.Map<page, SheetInfo>   sheet index { number, title?, source: titleblock|outline|label|manual }
   (markups gain: label, f:<columnId> per custom value, origin {kind, engine, query, confidence, runId, requestedBy} for AI results and batch links,
    status, h:<eventId> per status-history event; hyperlinks: type "hyperlink", geom { quad, target, text })
```

Markups and presets share one generic `YCollection` class: a nested `Y.Map` per record, a `Y.Array` for order, and cached plain-object snapshots that are rebuilt only for the records that changed. That gives field-level merging, so if one person renames a preset while another restyles it, both edits survive. `style` and `geom` are stored as single values so they always change atomically. A markup keeps the `subject` and `presetId` it was drawn with, like Bluebeam's "Subject" column.

The **Tool Chest** lives in this shared document, so a team's presets are shared by everyone on the drawing set. The built-in chest has:

- Revision Cloud
- Egress Path: dashed green, with an arrowhead
- Circulation Loop: orange, with an arrowhead
- Cold Aisle Containment and Hot Aisle Containment: fills at 20%
- AI Detection (yellow, 30%) and AI Room Area (dashed green): used by the Phase 6 auto-markups

To make your own preset, select a markup (`V`, then click it) and style it in the chest. Pen weights are in plotted **mm**. Then use *Save to Tool Chest*, and the new preset is armed straight away. To rename, restyle or delete a preset, hover its row; all three are undoable.

In development, `window.__aeco` exposes `{ doc, ui, viewer }` for poking at the live state from DevTools.

**Verified (Phase 5).**

- **Browser test (29 checks)** in a browser with a real `@tanstack/react-virtual` and a TanStack Table stand-in. It covers:
  - list reactivity and layout
  - subject subtotals and the grand total (74.67 m² cold aisle, 39.82 m² hot aisle)
  - circulation length
  - a formula column (`area * 4500` → $336,020.75) and "set all" on a group
  - inline label editing
  - row ↔ canvas selection and centring
  - live subtotal updates during a resize, with only one row changing
  - comments and CSV export (subtotals, raw numbers)
  - Crop & Extract size and dpi
  - overlay pixel colours, cross-fade, hold-to-flash and close
- **Unit tests (8):** quantities, calibration conversion, formulas, the row cache and CSV quoting/injection (`npm test`).
- **Earlier suites:** Phase 4 (31), 3 (25) and 2 (28) still pass.

**Verified (Phase 4).** A two-window browser test passes all 31 checks, and the JWT unit tests (6) pass. The browser test covers:

- sign-in and token verification on the WebSocket
- names and roles showing in presence
- selection and the Inspector's real-unit measurements
- a move streaming to the other window *before* pointer-up, landing exactly in PDF space, and undoing as a single step
- a corner resize keeping the opposite corner fixed, and Esc snapping a drag back
- reshaping a polyline vertex
- the soft lock: a refused grab, a notice, and the Inspector banner
- shift-click multi-select, moving it, and restyling it
- pruning my selection when a peer deletes a markup
- the Inspector's fallbacks, the 5k-markup index and culling, and signing out

The Phase 3 (25) and Phase 2 (28) suites still pass after updating them to sign in. They use the same stand-ins described below; the server's JWT code is the real one.

**Verified (Phase 3).** Phase 3 has a two-window browser test that passes all 25 checks. It covers presence, markup sync, and a cursor drawn by one user at 50% zoom landing on the exact pixel for another user at 210%, including after they pan. It also covers the preset slots, drawing an egress polyline, saving a restyled selection as a preset that syncs, the palette finding presets, and undo only reverting your own changes. Delete, closing a polygon, and leaving a room are tested too. The Phase 2 suite (28 checks) still passes.

The registry is blocked in the build sandbox, so the tests ran against stand-ins: Yjs replaced by an op-log fake, and Hocuspocus replaced by a BroadcastChannel relay with the same interface. The real network path (`server.js` with `@hocuspocus/provider`) is syntax-checked only, and gets its first real run with `npm run collab`.

Phase 1 was tested in headless Chromium. For Phase 2, the TypeScript strict type check passes, and a scripted browser test of the shell passed all 28 checks. The package registry isn't reachable from the build sandbox, so that test ran against small stand-ins for cmdk, Radix, zustand and Yjs. It proves the app's own wiring; the real libraries are exercised the first time `npm install` runs. It covered tool switching, the palette (search, running commands, go to page, typing without firing hotkeys), both Esc behaviours, and calibration flowing from the dialog into Yjs and the toolbar. It also covered undo, redo and clear-page on the nested Yjs maps, page navigation and the zoom shortcuts.

## 8. Roadmap

- **Phase 2, UI shell (done).** Full-screen workspace, glass floating toolbar, ⌘K command palette, command registry and hotkeys, zustand for tool state, Yjs schema v2.
- **Phase 3, multiplayer (done).** Hocuspocus server and provider, IndexedDB offline copy, live cursors and avatars, a shared Tool Chest with built-in AECO presets, select and delete, clouds, polylines and zones.
- **Phase 5, takeoff and comparison (done).** Markups List with grouping and subtotals, formula columns, CSV export, comments, the red/green revision overlay, and Crop & Extract.
- **Phase 4, editing and identity (done).** Transform engine, spatial index and culling, multiplayer selections with a soft lock, the Property Inspector, and sign-in with server-signed JWTs.
- **Phase 7, links, statuses, export (done).** Batch Link with a shared sheet index, click-to-follow and Back, the punch-list status workflow with history, and Flatten & Export with native PDF links.
- **Phase 6, spatial AI (done).** FastAPI vision service, Claude zero-shot detection with strict JSON, exemplar matching, click-to-trace rooms, AI markups in Yjs.
- **Next.**
  - Batch Link: zoom to the referenced detail on arrival (find the detail-title bubble on the target sheet), and a link tool for drawing links by hand.
  - Flatten: an optional "export as editable annotations" mode (Square/Polygon/Ink with appearance streams, readable by Bluebeam), a punch-list summary page, and incremental saving (append only the new objects) so exports of 100 MB+ sets finish in about the time it takes to copy the file.
  - Status permissions per role (e.g. only a reviewer can mark Completed).
  - AI review queue: accept/reject AI markups in bulk, and a "hide AI suggestions" filter.
  - Room detection from PDF wall vectors (no rasterising), and SAM 2 for scans.
  - Two-point alignment for revision overlays that were plotted with an offset.
  - XLSX export with live formulas.
  - Count markups.
  - Marquee (drag-box) selection, rotation, and snapping to the PDF's linework.
  - Follow mode.
  - Uploading sheet sets so reviewers don't need their own copy.
  - Per-project room permissions in `onAuthenticate`, and real SSO.
- **Performance.** PDFium-WASM tile pyramid of 256 px `ImageBitmap` tiles in a worker pool, with an LRU cache and zoom-level prefetch. OffscreenCanvas throughout. Vector snapping to PDF linework (endpoints, midpoints, intersections).
- **Round-trip.** Export markups as real PDF annotations using pdf-lib, with measurement dictionaries so Bluebeam can read them. Import existing Bluebeam markups.

Known Phase 1 simplifications:

- One page is shown at a time.
- The PDF `/UserUnit` entry is ignored, which only matters for oversized sheets.
- A change in devicePixelRatio (dragging the window between monitors) is picked up only on the next resize.
