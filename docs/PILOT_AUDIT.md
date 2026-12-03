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
- manifest parsing and eligibility (coordinator-entered blocked codes, consent, retention);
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

## 6. Release review v1.1 (2026-12-03)

| # | Question | Finding | Status |
|---|---|---|---|
| I1 | Are gaps between analysis windows excluded? | Exported as `dont_care` with reason `not_annotatable`, event types IC+TO, both sides. The research pairing uses the union of both raters' `dont_care` and the intersection of windows, so gap frames are excluded symmetrically. The MAS agreement report does the same (comparison window = intersection) and **counts** the frames dropped by the intersection per annotator | OK |
| I2 | Is completion machine-readable? | **Fixed:** the MH `notes` carry a versioned key/value block (`mas_notes_version: 1`, `mas_completion_status`, `mas_completed_at`, `mas_set_status`, `mas_content_sha256`, `mas_analysis_windows` as JSON, `mas_unobservable_intervals`, `mas_mirror_status`, `mas_near_limb`, `mas_frame_accuracy`, `consent_reference`). Parsers: `parseMasNotes` (TS) and `parse_mas_notes` (Python validator; it warns when a set is not complete or not frozen). The MAS project export holds the full `completion` object | Fixed |
| I3 | Consent without pretending to be S1 | MAS writes `consent_reference` under its own `[movement-annotation-studio]` header, so the X1 check keeps warning "no consent_reference … record" (a warning, not an error). **Fixed:** `tools/check_mh_compat.py` used to fill in `consent_verified = true` for non-synthetic files; it now does so only with an explicit `--consent-verified` (otherwise the X1 check reports the clip as not eligible). **Changed:** study-specific blocked subject codes are entered by the coordinator at manifest import and stored with the study, not hard-coded. The consent, coverage and retention checks are unchanged | Fixed; research-side header proposal still open |
| I4 | Mirror orientation and anatomical sides | **Fixed:** near/far was derived from left/right (for auto-filled event camera sides and for interval scopes) even when the mirror status was unknown. Now only with a verified mirror status. Otherwise anatomical sides are withheld, intervals are exported for both sides (conservative) with a warning, and camera sides must be entered by the annotator | Fixed |
| I5 | Events inside `dont_care` or outside the window | Enforced in MAS (refused at entry, validation errors, Python validator). The X1 checks do not re-check this | OK |
| I6 | Media not applicable | MH export refused; **fixed:** the agreement report also refuses not-applicable media | Fixed |
| I7 | Repeat/training rater ids | Work-order rater ids are kept; separate blinded packages | OK |
| I8 | `t_s` | Omitted by default (the frame is authoritative) | OK |
| — | How much data is excluded from inter-rater comparisons? | **Added:** `exclusion_summary` in the agreement report:<br>• per annotator: events total / compared / ambiguous (not timed) / excluded outside the comparison window / excluded unobservable / %;<br>• frames: video, comparison window, each window, dropped by the intersection, unobservable in the comparison window (any scope and per label);<br>• the number of pairs with ±1/±2 confidence | Added |

**Distinctness through export and analysis:**

| State | MAS | MH export | MAS agreement report |
|---|---|---|---|
| Missing (not annotated) | Outside the windows, or set not complete (`frameStatus = not_annotated`) | Outside `annotated_window_frames` / gap `dont_care`; `mas_completion_status` | Not compared; `other_status = not_annotated` |
| Did not occur | Inside a window of a complete set, outside intervals | Absence inside the window, outside `dont_care`, with `mas_completion_status: complete` | `other_status = no_event` |
| Occurred but unobservable | Unobservable interval | `dont_care` with reason and scope | Excluded from both raters; counted |
| Uncertain | Confidence ±1/±2/ambiguous, earliest/latest, flags | `certainty`, `earliest_frame`, `latest_frame`, `flags` | ±1/±2 timed (counted); ambiguous never timed (listed) |
| Not applicable | `applicability.not_applicable` | Export refused | Report refused |
