# Architecture

```
┌───────────────────────────── React UI (src/ui) ──────────────────────────────┐
│ Sidebar: project · annotators · media · labels · study · storage             │
│ Viewer (Konva): frame/image + shapes, zoom/pan, point/polyline/polygon/box    │
│ Transport + Timeline (SVG): frame stepping, playback, event markers           │
│ Inspector: annotation editor · annotation list · media metadata · review     │
└──────────────┬───────────────────────────────────────────────┬───────────────┘
               │ actions / selectors                           │ frame requests
┌──────────────▼─────────────── state (zustand) ───┐  ┌────────▼──────────── media ───────────────────┐
│ project (immutable value) · undo/redo history    │  │ demux (mp4box.js, chunked, lazy sample bytes)  │
│ selection · tool · frame · playback · toasts     │  │ FrameSource: WebCodecs by index (exact)        │
│ autosave (debounced) · export/import actions     │  │            | HTMLVideoElement (approximate)  │
└──────┬───────────────────────────┬───────────────┘  │            | Image                           │
       │ pure functions            │ persistence      └────────────────────────────────────────────────┘
┌──────▼──────── core (pure, unit-tested) ─────────┐  ┌──────────── storage ────────────┐
│ schema (zod, versioned) · frameMap · project ops │  │ IndexedDB: projects, media blobs │
│ exports (JSON/CSV/Movement Health) · hash        │  │ (by SHA-256), meta               │
│ geometry · review pairing · frame code           │  └──────────────────────────────────┘
└──────────────────────────────────────────────────┘
tools/ (Python, stdlib): validate_export.py · verify_frame_map.py
```

## Key decisions

| Decision | Reason |
|---|---|
| **The project is an immutable value**; every operation in `core/project.ts` returns a new project | Simple undo/redo (snapshots), safe autosave, easy tests, no hidden mutation |
| **The frame map comes from the container sample table**, not from `currentTime` | Exact indices and PTS for B-frame and VFR files (see FRAME_ACCURACY.md) |
| **Decode by index with WebCodecs**; annotate only the decoded, displayed frame | The displayed image and the recorded index are the same frame by construction |
| **Media bytes stay in the browser** (IndexedDB, keyed by SHA-256); exports carry metadata only | Privacy; projects stay small; media identity is verifiable |
| **One annotation set per media × annotator**; blinded packages contain one annotator's sets only | Independence is enforced by the data, not by the UI |
| **Frozen sets have a content hash** verified on import, in a review merge, and by the Python validator | Tamper evidence for study data |
| **Spatial coordinates are stored in source pixels**; the view transform exists only in the UI | Zoom, pan and display size never change the data |
| **Labels are data** (colour, shortcut, event type, side, geometry types, basis) | New anatomical or region labels need no code changes |
| **The schema is versioned (zod) and has an independent Python validator** | Interoperability; the research pipeline can validate without TypeScript |
| **No backend in V1** | Local-first by requirement. Extension points: `storage/db.ts` (a storage backend) and annotator identity in `Annotator` (authentication later) |

## Extension points (future)

- **Storage backends:** add an adapter that implements the functions of `storage/db.ts` (save, load and list projects; get and put media). The project format does not change.
- **Collaboration:** sets are already per annotator and per media. A server can store sets independently and merge them with `mergeForReview`.
- **Segmentation masks:** add `geometry_type: "mask"` with an RLE encoding in `coordinates`-like storage (a new minor schema version).
- **Tracking:** a `track_id` on spatial annotations, plus per-frame keyframes.
- **New exporters:** add pure functions in `core/exports.ts` (COCO, CVAT).
