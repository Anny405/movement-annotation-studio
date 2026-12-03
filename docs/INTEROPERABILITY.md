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
| `annotated_window_frames` | Envelope of the analysis windows: `[first start, last end]`; with no window, the whole video, plus a warning |
| `events[].id` | `annotation_id` |
| `events[].type` | `event_type` (`initial_contact` / `toe_off`). Other labels are skipped, with a warning |
| `events[].frame` | `frame_index` (presentation order, edit list applied: the same indexing as the pipeline's OpenCV decoding, verified on the synthetic samples) |
| `events[].anatomical_side` | `side`, **only if** `media.mirror_status` is verified; otherwise `null`, with a warning |
| `events[].camera_side` | `camera_side` (`near` / `far`) |
| `events[].certainty` | `confidence` (identical vocabulary) |
| `events[].flags` | The event's flags, plus `partially_occluded` / `occluded` from `visibility`; `other` for ambiguous events without a note |
| `events[].earliest_frame`, `latest_frame` | Copied |
| `events[].contact_type`, `note` | Copied. The note also records the MAS label and any non-exact frame accuracy |
| `events[].t_s` | **Omitted by default.** The pipeline resolves the time from the frame with its own clock (`resolve()`); the optional `includeTimestamps` writes the container PTS rounded to 0.1 ms |
| `dont_care` | (1) each unobservable interval: frames, reason, event types; side scope as `anatomical_side` if the mirror status is verified, else as `camera_side` through the known near limb, else **unscoped** (both sides, conservative) with a warning. (2) The gaps between several analysis windows, as `not_annotatable` |
| `notes` | A machine-readable block `[movement-annotation-studio]` with `key: value` lines (`mas_notes_version: 1`, `mas_completion_status`, `mas_completed_at`, `mas_set_status`, `mas_content_sha256`, `mas_analysis_windows` (JSON), `mas_unobservable_intervals`, `mas_mirror_status`, `mas_near_limb`, `mas_frame_accuracy`, `consent_reference`, `frame_timing`), then `[rater notes]` and the free text. Parsers: `parseMasNotes` (TS), `parse_mas_notes` (Python) |
| — | The export is **refused** for media marked not applicable; incomplete sets and validation errors are reported as warnings |

**Events that cannot be exported** (no verifiable side, or not observable) are reported as warnings, never silently dropped.

## Compatibility check with the real research code

```bash
python3 tools/check_mh_compat.py --lowerlimb-src <lower-limb-kinematics>/src --export project.mas-export.json *.gait-annotation.json \
    [--synthetic | --consent-verified --retention-until YYYY-MM-DD]
```

This loads each file with `load_annotation_set`, resolves frames with `resolve()`, and runs the X1 annotation checks (`lowerlimb.gait.x1.checks.check_annotation`). The research code is imported and never modified. **Consent is never assumed:** for real recordings pass `--consent-verified` only after checking the consent register; otherwise the X1 check reports the clip as not eligible. The automated tests run it when `MH_LOWERLIMB_SRC` is set. Last run (2026-12-03, synthetic data): **0 X1 errors**; warnings were only "IC without contact_type" and I3 below.

## Known incompatibilities (reported; Movement Health not modified)

See [PILOT_AUDIT.md §5](PILOT_AUDIT.md):
- **I1** one MH window per file (handled with an envelope + `not_annotatable` gaps);
- **I2** no MH completion field (written into `notes`);
- **I3** the X1 checks read the consent record only under the S1 tool header (a warning for MAS files; MAS does not impersonate that header);
- **I4** side mappings require a verified mirror status (intervals are otherwise exported for both sides; camera sides are entered by the annotator);
- **I5–I8** handled in MAS.

## Verified (2026-12-03, synthetic sample)

- An exported file loads with `load_annotation_set`, and `resolve()` gives the expected times.
- The pipeline's `video_io.probe` (OpenCV) on the sample MP4 (B-frames + edit list) and on the VFR fixture gives the same frame counts as MAS, with timestamps within 0.033 ms.

**To repeat on real data:** `python3 tools/verify_frame_map.py export.json VIDEO --opencv`.

## Other formats

- **Project JSON** is the lossless format; re-import is exact (tested).
- **CSV** is for spreadsheets and statistics.
- **Planned adapters:** COCO keypoints and polygons, and CVAT XML (see the roadmap).
