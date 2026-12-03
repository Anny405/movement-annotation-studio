# Annotation Schema

**Authoritative definitions:**
- `src/core/schema.ts` (zod), used on every import;
- `tools/validate_export.py`, an independent stdlib validator.

**Versions:** `mas-project/1.1.0`, `mas-annotation/1.1.0`, `mas-export/1.0.0`, coordinate space `source_pixels_v1`. Documents of version 1.0.0 are imported and upgraded in place (the 1.1 fields get defaults; sets frozen under 1.0.0 keep content-hash version 1 and still verify).

**Compatibility rules:**
- Minor versions only add optional fields with defaults.
- A new major version is refused by older apps, never silently converted.
- An import is checked for consistency: the frozen-set hashes, frame ranges, and the match between sets and their annotations.

## Conventions

| Concept | Rule |
|---|---|
| `frame_index` | 0-based index in **presentation order** of the frames a player presents (edit list applied) |
| `timestamp_s` | `(pts_ticks − first_pts_ticks) / timescale`, seconds from frame 0, from the container sample table |
| `pts_ticks` | Raw composition time of that frame (traceability) |
| `frame_accuracy` | `exact_decode` (WebCodecs by index), `approximate` (video-element fallback), `not_applicable` (images) |
| Coordinates | `[[x, y], …]` in source pixels of the upright frame. Origin at the top-left corner of the top-left pixel; x right, y down; the centre of pixel (i, j) is (i + 0.5, j + 0.5). Stored to 1/1000 px |
| Geometry | `point` 1 vertex · `polyline` ≥ 2 · `polygon` ≥ 3 (implicitly closed) · `bbox` 2 (min corner, max corner) |
| `side` | Anatomical left/right/unknown (anatomical claims need a verified mirror status for the Movement Health export) |
| `camera_side` | Near or far limb relative to the camera |
| `confidence` | `certain`, `plus_minus_1_frame`, `plus_minus_2_frames`, `ambiguous` (identical to the Movement Health `certainty`) |
| `visibility` | `visible`, `partially_occluded`, `occluded`, `not_observable` |
| `structure_basis` (spatial) | `visible_surface`, `visible_landmark`, `estimated_joint_center`, `inferred_internal`: separates what is seen from what is inferred |
| Times | ISO-8601 UTC strings |

## Research structure (1.1.0)

| Field | Where | Meaning |
|---|---|---|
| `earliest_frame`, `latest_frame` | temporal event | Inclusive plausible range when the frame is uncertain; must bracket `frame_index` |
| `flags[]` | temporal event | Movement Health vocabulary: occluded, partially_occluded, truncated_at_image_edge, motion_blur, scuff, sliding, flat_foot_contact, forefoot_contact, partial_step, turn_or_stop, low_light, other. An `ambiguous` event needs a flag or a note |
| `analysis_windows[]` `{window_id, start_frame, end_frame, note}` | set | Frame ranges the annotator commits to annotate exhaustively. They may not overlap; events must lie inside one |
| `unobservable_intervals[]` `{interval_id, start_frame, end_frame, reason, event_types, side, camera_side, note}` | set | Events of these types (and side scope; `null` = both) may have occurred but cannot be judged. Reasons: not_visible, out_of_frame, not_annotatable, turn_or_stop, other. Events cannot lie inside an applicable interval |
| `completion {status, completed_at, statement}` | set | `complete` = all observable events inside the windows are annotated. Any content edit re-opens it |
| `review {status, reviewed_at, reviewer_id, note}` | set | Review workflow state (review projects; allowed on frozen sets; not part of the content hash) |
| `content_hash_version` | set | 1 = v0.1 payload; 2 = also covers windows, intervals and completion |
| `applicability {status, reason, note}` | media | `not_applicable` blocks annotation and the Movement Health export |
| `near_limb_anatomical`, `study_clip_id`, `consent_reference` | media | Filled from the study manifest (matched by SHA-256) |
| `study`, `tasks[]` | project | Imported manifest (clips, eligibility, manifest SHA-256) and work-order tasks |

**Absence semantics** (`src/core/validate.ts::frameStatus`):
- *event*: an event of this type and side is annotated at the frame;
- *no_event*: the frame is inside a window of a **complete** set and outside applicable intervals;
- *unobservable*: inside an applicable interval;
- *not_annotated*: outside the windows, or the set is not complete;
- *not_applicable*: the media is not applicable.

Only *no_event* means "did not occur".

## Temporal event (`annotation_type: "temporal_event"`)

See [examples/temporal-annotation.example.json](examples/temporal-annotation.example.json).

```json
{
 "annotation_id": "evt_…", "schema_version": "mas-annotation/1.0.0", "project_id": "prj_…", "media_id": "med_…", "set_id": "set_…",
 "annotation_type": "temporal_event", "label": "R_IC", "event_type": "initial_contact",
 "frame_index": 14, "timestamp_s": 0.233333, "pts_ticks": 24000, "frame_accuracy": "exact_decode",
 "side": "right", "camera_side": "near", "annotator_id": "demo", "confidence": "certain", "visibility": "visible",
 "contact_type": null, "duplicate_override": false, "notes": "", "created_at": "…", "updated_at": "…"
}
```

## Spatial annotation (`annotation_type: "spatial"`)

See [examples/spatial-annotation.example.json](examples/spatial-annotation.example.json).

```json
{
 "annotation_id": "shp_…", "schema_version": "mas-annotation/1.0.0", "project_id": "prj_…", "media_id": "med_…", "set_id": "set_…",
 "annotation_type": "spatial", "label": "foot_outline", "geometry_type": "polyline",
 "coordinates": [[150, 300], [170, 296], [190, 298]], "coordinate_space": "source_pixels_v1",
 "frame_index": 14, "timestamp_s": 0.233333, "frame_accuracy": "exact_decode", "structure_basis": "visible_surface",
 "side": null, "camera_side": null, "annotator_id": "demo", "confidence": "certain", "visibility": "visible", "notes": "", "created_at": "…", "updated_at": "…"
}
```

## Annotation set

One set exists per media × annotator: `set_id`, `media_id`, `annotator_id`, `status` (`in_progress` | `frozen`), `frozen_at`, `content_sha256`, `blinded_to_algorithm_output`, `annotated_window` (frames, optional), `notes`, `annotations`.

**`content_sha256`** = SHA-256 of the canonical JSON of:
- `{annotator_id, annotated_window, notes, blinded_to_algorithm_output, annotations}`;
- with `project_id`, `media_id` and `set_id` removed from each annotation, so a review merge that re-maps ids keeps the hash valid.

**Canonical JSON:**
- keys sorted (for version 2 the payload also contains `content_hash_version`, `analysis_windows`, `unobservable_intervals` and `completion`);
- no whitespace;
- numbers written as JavaScript writes them.

`tools/validate_export.py` reimplements this rule and recomputes the hashes. A test checks that the TypeScript and Python results agree.

## Media record

**Identity and image:**
- `media_id`, `kind`, `clip_id`, `file_name`, `mime`, `byte_size`, `sha256`;
- `width` and `height` (the upright source resolution);
- `mirror_status` and `mirror_verification`;
- `conversion`, `imported_at`, `warnings`.

**`video`** (frame timing):
- container, codec, `timescale`, `frame_count`;
- `pts_ticks[]` (presentation order) and `first_pts_ticks`;
- `duration_s`, `nominal_fps`, `variable_frame_rate`, `frame_interval_ms`;
- `edit_list`, `excluded_samples`;
- `frame_timing_source`, `frame_accuracy`, `decoder`.

## Project and export envelope

**Project:**
- identity: `schema_version`, `project_id`, `name`, created and updated times, `app`;
- `mode`: `standard`, `blinded_annotator` or `review`;
- `blinding`, `labels` (label definitions with colour, shortcut, event type, side, geometry types, basis and description);
- `annotators`, `media`, `annotation_sets`;
- `settings`: shortcuts and the near-duplicate window;
- `log`: freeze, import and merge actions.

**Export envelope:**
- `export_schema`, `exported_at`, `exported_by`;
- `provenance`: `project_id`, `project_content_sha256`, `includes_media_bytes: false` and a note;
- `project`.

## Examples

- [Sample project export](../public/samples/sample-project.mas-export.json)
- [Events CSV](examples/sample.events.csv)
- [Spatial CSV](examples/sample.spatial.csv)
- [Movement Health gait annotation](examples/sample.movement-health.gait-annotation.json)

All are generated from the synthetic sample (`scripts/make_sample_project.ts`, `scripts/make_doc_examples.ts`).
