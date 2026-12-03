# Movement Annotation Studio

A local-first web application for **scientific annotation of human-movement video and images**. It starts with gait events (initial contact and toe-off) and also supports points, polylines, polygons and boxes on video frames and still images.

- **Frame-indexed.** Video frames are decoded by index with WebCodecs from the container's own sample table. The frame you annotate is the frame that is displayed, and its index and presentation timestamp are recorded automatically.
- **Local-first.** It runs in the browser. There are no accounts, no servers and no uploads. Projects are autosaved in the browser, and exported project files are the durable backup.
- **Research-ready.** It records annotator identities, independent (blinded) annotator packages, frozen tamper-evident sets and a basic review view. It exports to the Movement Health gait-annotation schema.

![Studio with the synthetic sample](docs/images/studio-sample.png)

*The figure is a synthetic drawing. The block code at the top left encodes the frame index; the automated tests use it to verify frame accuracy.*

## Quick start

Requirements: Node.js ≥ 20 and **Google Chrome** (or Edge). Python 3 is only needed for the validator scripts.

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Open the URL in Chrome. On the start screen you can:
- create a project (name + a pseudonymous annotator ID);
- import a project file;
- **open the sample project** (a synthetic walking figure with demo annotations).

To produce a static build: `npm run build` (writes `dist/`; serve it with any static file server, e.g. `npm run preview`).

> **Browser support.** H.264 (`avc1`) decoding through WebCodecs is available in Google Chrome and Edge. It is **not** available in Playwright's open-source Chromium, nor in Chromium builds without proprietary codecs. VP9 and AV1 work in both. Safari and Firefox are untested. See [docs/FRAME_ACCURACY.md](docs/FRAME_ACCURACY.md).

## Annotating gait events (IC / TO)

1. **Create a project**, then **Import…** a walking video (`.mp4` / `.mov` / `.m4v`) in the left panel.
2. **Check the badge** above the frame. It must say **`EXACT (WebCodecs)`**. If it says **APPROXIMATE**, read the warning and see [docs/MEDIA_PREPROCESSING.md](docs/MEDIA_PREPROCESSING.md).
3. **Move to the event frame:**
   - `←` / `→` step one frame; `Shift+←/→` step 10;
   - **Play** / `Space`, with speed from 0.1× to 2×;
   - click or drag on the timeline; Ctrl/⌘+wheel zooms the timeline;
   - or type a frame number in *go to frame*.
4. **Press `1`–`4`** (or click a coloured button) to mark the event at the current frame:

   | Key | Label | Definition (Movement Health, operational video definition) |
   |---|---|---|
   | `1` | **L-IC** Left Initial Contact | first video frame in which contact between the foot and the floor is observable |
   | `2` | **R-IC** Right Initial Contact | as above |
   | `3` | **L-TO** Left Toe-Off | first video frame after the final observable contact between the foot and the floor (the foot has fully lost contact) |
   | `4` | **R-TO** Right Toe-Off | as above |

   These are **visual video conventions**, not physical contact times measured by a force plate.
5. **The event appears on the timeline** in its label row. Click a marker to select it and jump to its frame.
6. **Edit in the inspector (right panel):**
   - frame index (the timestamp updates automatically);
   - label, anatomical side, near/far camera side, visibility, confidence (certain / ±1 / ±2 frames / ambiguous), contact type, notes.
   - **Delete** removes the event; `⌘/Ctrl+Z` and `⌘/Ctrl+Shift+Z` undo and redo.
7. **Windows and unobservable periods:** press `W` at the first and last frame of an **analysis window**, and `U` around periods where events **cannot be judged** (choose the reason, event types and foot first). Inside the windows of a set marked **complete**, a missing event means "did not occur". Outside the windows, or in an unobservable interval, nothing is claimed.
8. **Duplicates:** an identical label on the same frame is refused. Press **Alt+key**, or click **Add anyway**, to add one on purpose (recorded as `duplicate_override`). Events of the same label within 3 frames produce a notice.
9. **Saving and exporting:** the project is autosaved locally. Use **Export ▾ → Project file (JSON, backup)** for a durable copy, and **Movement Health gait annotation** for the research pipeline.

All shortcuts can be changed under **Shortcuts**.

## Annotating points and regions

1. **Pause on a frame**, or open an image.
2. **Choose a spatial label** in the toolbar (for example *Heel*, *Medial arch region (apparent)*, *Foot outline*), or create your own with **+ Label**.
3. **Pick a tool:**
   - **Point** (`P`): click.
   - **Polyline** (`L`) and **Polygon** (`G`): click vertices; double-click or `Enter` finishes; `Esc` cancels.
   - **Box** (`B`): drag.
4. **Edit with Select** (`V`):
   - click a shape, then drag its vertices;
   - edit the coordinates numerically in the inspector;
   - `Delete` removes the shape.
5. **Zoom and pan:** the wheel zooms at the cursor; drag the background (Select tool), use the right or middle button, or Shift+drag to pan; **Fit** resets the view.

**Coordinate storage:**
- Coordinates are stored in **source pixels of the upright frame**: origin at the top-left corner, x to the right, y downward.
- They are independent of zoom, pan and display size.
- Every label carries a **basis**: visible surface, visible landmark, estimated joint centre, or inferred internal. Visual identification is therefore kept apart from inferred anatomy.

## Research pilot (two independent annotators)

The full procedure is in [docs/PILOT_GUIDE.md](docs/PILOT_GUIDE.md):
- the authorisation gate before the first real recording;
- study manifest and X1 work orders → task lists;
- blinded packages, completion and freezing;
- review, the agreement report (descriptive; no thresholds), the export check and frame-map reports;
- backup and restore.

## Multiple annotators and blinding (X1-style studies)

1. **The study coordinator** creates the project, imports the videos and adds the annotators (pseudonymous IDs, e.g. `R1`, `R2`).
2. **Study workflow → Export blinded package for R1 / R2.** Each package contains the media metadata, the labels and **only that annotator's sets**. Other annotators' data are not in the file, so blinding is enforced by the data, not by a UI toggle.
3. **Each annotator** opens their package, relinks the original video (verified by SHA-256), annotates, then **freezes** their set. A frozen set is read-only, and its content SHA-256 is verified on every import.
4. **The coordinator** opens a review project and uses **Import annotator package for review…** for each returned package. The timeline then shows both annotators' rows, and the **Review** panel pairs events (A − B, in frames and ms).

The pre-registered inter-rater analysis runs in the research pipeline, on the Movement Health exports.

## Exports

| Export | Content |
|---|---|
| Project file `*.mas-export.json` | The whole project (`mas-export/1.0.0`), with provenance and content hash. **No media bytes** |
| Temporal events CSV | One row per event: frame, timestamp, raw PTS and timescale, side, camera side, confidence, visibility… |
| Spatial CSV | One row per shape: geometry, coordinates (JSON), frame, source resolution, basis… |
| Movement Health gait annotation | `lowerlimb-gait-annotation/0.1.0`, one file per video × annotator (windows, `dont_care`, ranges, flags). It loads unchanged with `load_annotation_set`; check it with `tools/check_mh_compat.py` |
| Agreement report | Per video and annotator pair: Markdown, JSON, disagreements CSV (review panel) |
| Export check / frame-map reports | Validation per set; frame timing per video, with verification commands |
| Original media | Only through the explicit *Export original media file…* button in the media panel |

To validate any export: `python3 tools/validate_export.py FILE…`

To check a real video's frame map against ffprobe/OpenCV: `python3 tools/verify_frame_map.py PROJECT.mas-export.json VIDEO [--opencv]`

## Privacy and storage

- **Nothing is uploaded:**
  - no analytics, no external requests;
  - no CDN at runtime (all assets are bundled);
  - `referrer` is off.
- **Browser storage:**
  - projects and imported media are stored in this browser profile's **IndexedDB**;
  - clearing site data, using a private window, or the browser's own storage eviction can delete them;
  - the left panel shows the usage and can request persistent storage.
- **The durable backup is the exported project file.** The header shows when you last exported and whether there are unsaved changes since then.
- **Media files are never part of a project export.** Keep the originals. A project reopened elsewhere asks you to relink each file, and refuses files whose SHA-256 differs.
- **Never commit participant recordings, private projects or exports.** `.gitignore` blocks videos (except the synthetic samples), `data/`, `private/`, `exports/` and `*.mas-export.json`.
- **Demos and tests use only synthetic media** generated by `scripts/make_sample_media.py`.

## Development

```bash
npm run typecheck
npm test                         # Vitest: core logic, container timing vs ffprobe, export round trips, Python cross-checks
npx playwright install chromium  # once
npm run e2e                      # Playwright: installed Google Chrome (H.264) + open-source Chromium (VP9)
npm run samples                  # regenerate synthetic media (needs python3 + numpy + ffmpeg)
npx vite-node scripts/make_sample_project.ts
```

| Path | Content |
|---|---|
| `src/core/` | Schema (zod), frame map, project operations, exports, hashing, review: pure and unit-tested |
| `src/media/` | MP4/MOV demux (mp4box.js), WebCodecs frame source, approximate fallback, import |
| `src/state/` | Store, undo/redo, autosave |
| `src/storage/` | IndexedDB |
| `src/ui/` | React components (Konva canvas, SVG timeline) |
| `tools/` | Python validators (stdlib only) |
| `docs/` | Architecture, schema, frame accuracy, preprocessing, interoperability, roadmap |

**Documentation:** [Pilot guide](docs/PILOT_GUIDE.md) · [Pilot audit](docs/PILOT_AUDIT.md) · [Architecture](docs/ARCHITECTURE.md) · [Schema](docs/SCHEMA.md) · [Frame accuracy](docs/FRAME_ACCURACY.md) · [Media preprocessing](docs/MEDIA_PREPROCESSING.md) · [Interoperability](docs/INTEROPERABILITY.md) · [Roadmap](docs/ROADMAP.md)
