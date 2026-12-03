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

## Prioritised backlog

| Priority | Item | Why |
|---|---|---|
| P1 | **Don't-care intervals and an annotated-window UI** (mark "not observable" periods per side) | Needed for a full Movement Health/X1 export (`dont_care`, `annotated_window_frames`) |
| P1 | **Study manifest import** (clip list, consent flags, assignment order) and a per-annotator work queue | X1 execution without manual file handling |
| P1 | **Conversion record UI** (the `conversion` field) and an in-app frame-map verification report | Traceability of remuxed files |
| P1 | **Range and visibility validation in the inspector** (earliest/latest frame for ±1/±2 certainty) | Parity with the research schema's `earliest_frame` / `latest_frame` |
| P2 | Disagreement queue and consensus builder (with frozen inputs and a decision log) | X1 adjudication inside the app |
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
