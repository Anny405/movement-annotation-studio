# Research-Pilot Audit: MAS v0.1.0 vs the Movement Health X1 Protocol

**Date:** 2026-12-03.

**Sources (read-only; nothing in Movement Health was modified):**
- `lowerlimb.gait.bench.annotations`: schema `lowerlimb-gait-annotation/0.1.0`, protocol `gait-ic-to-video-protocol/0.1`;
- the X1 annotation checks (`lowerlimb.gait.x1.checks`);
- the X1 manifest template (`x1-manifest/0.1`) and the X1 work orders (`x1-assignment/0.1`);
- the S1 validator rules.

## 1. What must be distinguishable

| Situation | Meaning | v0.1.0 | Required representation (v0.2) |
|---|---|---|---|
| **Event did not occur** | Inside an analysis window and outside every unobservable interval of a **complete** set, there is no event | Not representable: an empty region could also mean "not yet annotated" | `analysis_windows` + `completion.status = complete` (the annotator declares the windows exhaustively annotated) |
| **Event occurred but is not observable** | The foot cannot be judged (occluded, out of frame, blur) | Partly: `visibility: not_observable` on an event, but that requires a frame position | `unobservable_intervals[]` (frames, reason, event types, side scope) = MH `dont_care`. Events inside them are invalid |
| **Annotator uncertain** | The event is seen, but its frame is uncertain | `confidence` only | `confidence` + `earliest_frame` / `latest_frame` + `flags[]` (MH vocabulary); `ambiguous` requires a flag or a note |
| **Video or window not applicable** | Wrong view, turning, the person leaves the frame, consent | Not representable | `media.applicability` (`not_applicable` + reason) and the study manifest's eligibility; anything outside the analysis windows is "not annotated", not "no event" |

**Rule:** a missing annotation is never read as "no event".
- Absence means "did not occur" only inside a window of a complete set, outside its unobservable intervals.
- Everywhere else it means "not annotated", "unobservable" or "not applicable".

## 2. Fields to add (schema `mas-project/1.1.0`, `mas-annotation/1.1.0`; backward compatible)

| Object | New field | Notes / MH mapping |
|---|---|---|
| Temporal event | `earliest_frame`, `latest_frame` | → MH `earliest_frame` / `latest_frame`. Must bracket `frame_index` |
| Temporal event | `flags[]` | The MH flag vocabulary (occluded, partially_occluded, truncated_at_image_edge, motion_blur, scuff, sliding, flat_foot_contact, forefoot_contact, partial_step, turn_or_stop, low_light, other) |
| Annotation set | `analysis_windows[]` `{window_id, start_frame, end_frame, note}` | MH has **one** `annotated_window_frames`. Several windows → envelope + `dont_care` (`not_annotatable`) for the gaps |
| Annotation set | `unobservable_intervals[]` `{interval_id, start_frame, end_frame, reason, event_types, side, camera_side, note}` | → MH `dont_care`. Reasons equal the MH `DontCareReason` |
| Annotation set | `completion {status, completed_at, statement}` | No MH field. Recorded in the MH `notes`; X1 treats windows as exhaustively annotated |
| Annotation set | `review {status, reviewed_at, reviewer_id, note}` (review projects) | Local workflow state |
| Annotation set | `content_hash_version` (1 = v0.1 payload; 2 = adds windows, intervals, completion) | Old frozen sets stay verifiable |
| Media | `applicability {status, reason, note}`, `study_clip_id`, `near_limb_anatomical`, `consent_reference` | MH has no media-level "not applicable": the export is refused |
| Project | `study` (imported manifest: clips, eligibility, source SHA-256), `tasks[]` (work orders) | Local workflow; never exported to MH |

## 3. Interface changes

| Area | Addition |
|---|---|
| Timeline | Shaded analysis windows; hatched unobservable intervals per side row; pending start markers |
| Transport | Window start/end (`W`), unobservable start/end (`U`) with reason, event types and side scope |
| Inspector | Event: earliest/latest frame (with "use current frame"), flags. The set structure panel lists and edits windows and intervals. `not_observable` is removed from event visibility |
| Study | Import manifest (X1 CSV), import work order (X1 JSON), task list with status, applicability badge, "mark set complete", review status |
| Checks | Export check panel and report; frame-map report (JSON/MD/CSV) |
| Review | Agreement report (JSON + Markdown + disagreements CSV) with explicit rules and tolerance; no pass/fail |

## 4. Tests to add

**Unit tests:**
- interval and window validation (bounds, overlaps, events inside intervals or outside windows, range brackets);
- the absence-semantics classifier;
- completion gate; freeze gate in study mode;
- hash v1/v2;
- MH mapping of windows, gaps, intervals, ranges and flags, side scoping;
- manifest parsing and eligibility (B901/B902 blocked, consent, retention);
- work-order import and task status;
- agreement-report categories and exclusions;
- Python validator for the new fields.

**Compatibility:** MAS exports loaded with the real `load_annotation_set` and checked with `lowerlimb.gait.x1.checks` (tool `tools/check_mh_compat.py`, run when the research source path is available).

**End-to-end:** window → interval → uncertain event → complete → freeze → MH export → validators; manifest + tasks; review report.

## 5. Incompatibilities and gaps (reported; Movement Health NOT modified)

| # | Issue | Effect | MAS handling | Proposal for the research side (needs approval) |
|---|---|---|---|---|
| I1 | MH allows one annotated window per file | Several MAS windows are not expressible directly | Envelope window + `dont_care` (`not_annotatable`, note "between analysis windows") for the gaps: equivalent for scoring | Optional list of windows in a future schema |
| I2 | MH has no "set complete" field | Absence semantics are implicit | Completion is written into `notes`; the export warns for incomplete sets; the X1 freeze requires complete | `annotation_complete: bool` in a future schema |
| I3 | X1 checks read consent records only under the S1 tool header `[lowerlimb.gait.annotate]` | MAS files always produce the warning "no consent_reference…" (a warning, not an error) | MAS writes its own `[movement-annotation-studio]` block with the consent reference; it does **not** impersonate the S1 header | Accept any tool header with a `consent_reference:` line |
| I4 | MH `dont_care` scope uses anatomical/camera/label sides; X1 requires a verified mirror for anatomical sides | Intervals scoped by left/right on unverified media cannot be exported with that scope | Exported **unscoped** (covers both sides: conservative, excludes more) + warning; camera-side scopes are exported as they are | None needed |
| I5 | The S1 validator forbids events inside an applicable don't-care interval and outside the window; the X1 checks do not re-check this | — | MAS enforces both before completion and export | — |
| I6 | MH has no media-level "not applicable" | — | MH export refused for not-applicable media; X1 excludes such clips through the manifest `exclusion_reason` | — |
| I7 | An X1 repeat or training rater id (`R1__repeat`, `R1__training`) is a separate rater id | — | Work-order items create tasks under exactly those ids; annotators use separate blinded packages | — |
| I8 | `t_s` must equal the pipeline timestamp if present | — | Still omitted by default (the frame is authoritative) | — |
