# Interoperability with the Movement Health Research Pipeline

**Target:** the gait annotation schema used by the research pipeline (`lowerlimb.gait.bench.annotations`, `lowerlimb-gait-annotation/0.1.0`, protocol `gait-ic-to-video-protocol/0.1`). This is the same format the earlier S1 tool writes.

**Nothing in the research pipeline was changed.** The adapter lives here: `src/core/exports.ts::toMovementHealth`.

## Mapping (one file per video × annotator set)

| Movement Health field | Source in MAS |
|---|---|
| `schema_version`, `protocol_version`, `event_definitions`, `video_contact_note` | Constants copied **verbatim** (the loader refuses changed definitions) |
| `source` | `"human"` |
| `clip_id` | `media.clip_id` (default: the file name without extension; editable) |
| `video_sha256` | `media.sha256` (SHA-256 of the exact file annotated) |
| `rater_id` | `annotator_id` |
| `blinded_to_algorithm_output` | `set.blinded_to_algorithm_output` (the app never displays algorithm output) |
| `annotated_at` | `set.frozen_at`, or the export time |
| `annotated_window_frames` | `set.annotated_window`, or `[0, frame_count − 1]` |
| `events[].id` | `annotation_id` |
| `events[].type` | `event_type` (`initial_contact` / `toe_off`). Other labels are skipped, with a warning |
| `events[].frame` | `frame_index` (presentation order, edit list applied: the same indexing as the pipeline's OpenCV decoding, verified on the synthetic samples) |
| `events[].anatomical_side` | `side`, **only if** `media.mirror_status` is verified; otherwise `null`, with a warning |
| `events[].camera_side` | `camera_side` (`near` / `far`) |
| `events[].certainty` | `confidence` (identical vocabulary) |
| `events[].flags` | `partially_occluded` / `occluded` from `visibility`; `other` for ambiguous events without a note |
| `events[].contact_type`, `note` | Copied. The note also records the MAS label and any non-exact frame accuracy |
| `events[].t_s` | **Omitted by default.** The pipeline resolves the time from the frame with its own clock (`resolve()`); the optional `includeTimestamps` writes the container PTS rounded to 0.1 ms |
| `dont_care` | `[]` (not-observable periods are not yet modelled as intervals in MAS; such events are skipped, with a warning) |
| `notes` | The MAS set id, status, content hash and frame-timing source |

**Events that cannot be exported** (no verifiable side, or not observable) are reported as warnings, never silently dropped.

## Verified (2026-12-03, synthetic sample)

- An exported file loads with `load_annotation_set`, and `resolve()` gives the expected times.
- The pipeline's `video_io.probe` (OpenCV) on the sample MP4 (B-frames + edit list) and on the VFR fixture gives the same frame counts as MAS, with timestamps within 0.033 ms.

**To repeat on real data:** `python3 tools/verify_frame_map.py export.json VIDEO --opencv`.

## Other formats

- **Project JSON** is the lossless format; re-import is exact (tested).
- **CSV** is for spreadsheets and statistics.
- **Planned adapters:** COCO keypoints and polygons, and CVAT XML (see the roadmap).
