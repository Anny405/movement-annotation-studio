# Roadmap and Status

## Done in v0.1.0 (tested)

**Phase 1: temporal MVP (complete)**
- Projects; local video import (MP4/MOV) with SHA-256 identity.
- Frame-exact WebCodecs decoding, with an explicit approximate fallback.
- Playback (0.1–2×) and frame stepping.
- A zoomable timeline with event markers.
- The four gait labels with configurable shortcuts.
- Duplicate guard with an override.
- Undo/redo; the inspector editor.
- Autosave and reopen; JSON/CSV exports; import, and media relinking by hash.

**Phase 2: spatial (core complete)**
- Image import.
- A shared canvas for images and paused video frames; zoom and pan.
- Point, polyline, polygon and box tools; custom labels with a basis.
- Vertex editing and numeric coordinate editing; deletion.
- Spatial CSV/JSON export.

**Phase 3: research workflow (foundation)**
- Multiple pseudonymous annotators with independent sets.
- Blinded annotator packages.
- Frozen sets with content hashes.
- Review merge with paired event differences.
- The Movement Health export.
- Python validators.

## Done in v0.2.0 (research-pilot preparation; tested)

- **Annotation structure:** unobservable intervals, analysis windows, earliest/latest frame and flags, completion and absence semantics, media applicability; schema 1.1.0 (1.0.0 still imports).
- **Movement Health compatibility:**
  - full mapping (windows, `dont_care`, ranges, flags);
  - `tools/check_mh_compat.py` with the real loader and the X1 checks (0 errors on synthetic tests).
- **Pilot workflow:**
  - X1 manifest import with the eligibility gate; X1 work orders → ordered tasks with status;
  - freeze and review status;
  - export check report and frame-map report.
- **Agreement report:** rules R1–R6, tolerance, by label, foot, event type and camera side; disagreement list; no thresholds.
- **Pilot guide:** authorisation gate, storage separation, backup and restore.

## Prioritised backlog

| Priority | Item | Why |
|---|---|---|
| P1 | **Conversion record UI** (the `conversion` field) | Traceability of remuxed files (the frame-map report exists) |
| P1 | **Consensus builder inside MAS** (from the disagreement list, with frozen inputs and a decision log) | Adjudication currently follows the X1 protocol in the research repository |
| P1 | **Repeat-block scheduling** (enforce ≥ 7 days for `__repeat` tasks) | Intra-rater design |
| P2 | COCO / CVAT exports; keypoint skeleton templates | Computer-vision datasets |
| P2 | Polygon editing tools (insert/delete vertex, move a whole shape), copy shapes to the next frame | Faster spatial work |
| P2 | Per-frame tracking (`track_id`), interpolation between keyframes (marked as interpolated) | Landmark sequences |
| P3 | Segmentation masks (brush/RLE) | Region labelling beyond polygons |
| P3 | OPFS storage for very large media; storage backends (server or institutional storage) | Scale and teams |
| P3 | Authentication and roles; collaborative review | Multi-site studies |
| P3 | Firefox/Safari verification; HEVC and 10-bit test fixtures | Broader platform support |

## Known limitations

- Fragmented MP4, WebM/MKV/AVI: approximate fallback only (remux first).
- Playback is decoder-driven: smooth for typical 1080p60 research clips; untested for 4K.
- No automatic recovery of an unsaved draft polygon after a reload. Saved annotations are autosaved.
- The Review panel is a viewer aid; the pre-registered statistics live in the research pipeline.
