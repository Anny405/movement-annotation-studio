# Research Pilot Guide: Two Independent Annotators (IC/TO)

This guide is for the study coordinator and the two annotators of the first gait-event annotation pilot. It assumes Google Chrome and this app running locally (`npm run dev`, or a local static build).

> **Definitions are operational video conventions:**
> - IC = the first frame with observable foot–floor contact;
> - TO = the first frame after the last observable contact.
>
> Agreement between annotators is reproducibility of this visual judgement. It is **not** accuracy against physical contact. **No agreement threshold is built into the app**: acceptance criteria must be agreed with the research team before the data are analysed.

## 0. Before the first real recording (authorisation gate)

Do not import a real participant video until every item below is confirmed in writing:

| # | Item | Who |
|---|---|---|
| A1 | **Consent:** each recording's consent is verified and covers annotation research (and later algorithm evaluation, if X2 follows). Recordings whose consent coverage is unresolved are excluded: enter their subject codes in **Blocked subject codes** when importing the manifest (the codes are stored with the study, never in the app's source code), and keep `consent_verified = false` for them in the manifest | Coordinator + PI |
| A2 | **Ethics/approval:** the study approval or data-management plan covers local annotation by the named annotators | PI |
| A3 | **Storage:** videos are on encrypted, access-controlled local storage, never in a Git repository, cloud sync folder or email. Projects and exports are kept **separately** from videos (§6) | Coordinator |
| A4 | **Pseudonyms:** subjects are pseudonymised (`S###`; team recordings `NP###`); annotators use codes (`R1`, `R2`); no names in file names or notes | Coordinator |
| A5 | **Retention:** a retention date is recorded per recording (manifest `retention_until`) | Coordinator |
| A6 | **Frame map:** the first real recordings have been checked with `tools/verify_frame_map.py` (the app's frame indices = ffprobe/OpenCV frames) | Coordinator |
| A7 | **Thresholds:** any agreement criteria (for example single-rater SD, F1 at a window) are approved by the research team. The app reports numbers only | PI |

All automated tests and demos use **synthetic** media only.

## 1. Roles

| Role | Does | Must not |
|---|---|---|
| Coordinator (`COORD`) | Manifest, work orders, blinded packages, receiving frozen packages, review, reports, backups | Annotate study clips; tell an annotator about the other's marks before both have frozen |
| Annotators `R1`, `R2` | Annotate their own package, freeze it, return the export | Open the other annotator's files; look at algorithm output |
| Moderator (may be the coordinator) | Chairs the review of disagreements | Edit frozen sets |

## 2. Coordinator: set up the study project

1. **Create a project** with your coordinator ID (for example `COORD`). Add the annotators `R1` and `R2` (left panel → Annotator → Add).
2. **Study & tasks → Import study manifest (CSV).**
   - Use the Movement Health X1 manifest format (`x1-manifest/0.1`). Only the columns `clip_id`, `video_sha256`, `subject_pseudonym`, `data_kind`, `consent_verified`, `consent_reference` and `pilot_role` are required.
   - Before importing, enter the study's **blocked subject codes** (for example, subjects whose consent coverage is unresolved).
   - The app applies the same eligibility gate as the research pipeline (plus the blocked codes). Ineligible clips are listed with their reason and **cannot be annotated**.
3. **Assign tasks:** either **Import X1 work order (JSON)** (the randomised, direction-balanced order from `x1_reliability.py assign`), or **Tasks in manifest order**.
4. **Import the videos** (Media → Import…).
   - Each file is matched to its manifest row **by SHA-256**: clip id, near limb, mirror status and consent reference are filled in.
   - A file that is not in the manifest is shown, but cannot be annotated.
   - Check that every media item shows **frame-exact**.
5. **Export the frame-map report** (Export ▾ → Frame-map report). Run the listed `verify_frame_map.py … --opencv` command on each real video and keep the output with the study records.
6. **Study workflow → Export blinded package for R1 / R2.**
   - Each package contains only that annotator's tasks and sets.
   - Give each annotator their package **and, separately, the original video files** through the approved channel.

## 3. Annotator: annotate one clip

1. **Start screen → Import project file** → your package. The header shows `BLINDED · R1`.
2. **Relink the video:** Media → *Relink original file…* (the app checks the SHA-256). The task list then shows the clip as *not started*.
3. **Click the task.** Check that the frame badge says **EXACT (WebCodecs)**.
4. **Analysis window:** go to the first steady-state frame → `W`; go to the last usable frame → `W`.
   - Use several windows if part of the pass is unusable.
   - Outside the windows nothing is claimed.
5. **Mark every observable event** inside the window:
   - `1` L-IC, `2` R-IC, `3` L-TO, `4` R-TO at the current frame (`←/→` step, `Shift+←/→` ±10);
   - the camera side (near/far) is filled in from the manifest's near limb **only when the mirror status is verified**; otherwise set it in the inspector.
6. **When the frame is uncertain:**
   - set *Confidence* to ±1 / ±2 frames, and *Earliest / latest* to the plausible range (`⇤` / `⇥` take the current frame);
   - add *Flags* (for example motion_blur, partially_occluded).
   - If the event's position cannot be judged at all, use *ambiguous* plus a flag or a note.
7. **When events cannot be judged during a period** (the foot is hidden, out of frame, the person turns):
   - choose the reason, the event types and the foot in the structure bar;
   - press `U` at the first and at the last such frame.
   - This is an **unobservable interval**: events there are "unknown", not "absent". Events cannot be placed inside it.
8. **Check the *My set* panel.** It lists errors (must be fixed) and warnings (review them). The most common error is an event outside every window.
9. **Mark complete.** This declares that all observable events inside the windows are annotated. From then on, a missing event inside the windows (outside unobservable intervals) means *the event did not occur*. Any later edit re-opens the set.
10. **Freeze** (Study workflow → Freeze my set). The set becomes read-only and gets a content SHA-256.
11. **Export ▾ → Project file (JSON)** and return the file to the coordinator. Do not return the video.

**What absence means (shown in the app):**

| Where | Meaning |
|---|---|
| Event marker | Event at that frame |
| Inside a window of a **complete** set, outside unobservable intervals, no marker | Event did **not** occur |
| Unobservable interval (hatched) | Event may have occurred; cannot be judged |
| Outside the windows (darkened), or the set is not complete | Not annotated: **no claim** |
| Media marked *not applicable* | Video or window not usable for the protocol |

## 4. Coordinator: review

1. In the coordinator project: **Study workflow → Import annotator package for review…** for each returned file. Frozen sets are verified by their hash; a changed file is refused.
2. **The timeline shows both annotators' rows.**
3. **Review panel:**
   1. Choose A and B and the **matching tolerance (frames)**. The tolerance is a matching window, not a criterion.
   2. Export the **Agreement report**:
      - the Markdown report;
      - the JSON with all numbers;
      - the disagreements CSV.
   3. Set the review status of each set (not reviewed / in review / reviewed).
4. **Report contents:**
   - the rules R1–R6;
   - the comparison window (intersection of windows);
   - **data excluded from the comparison:** events per annotator (compared, ambiguous, outside the window, unobservable, %) and frames (window intersection, unobservable frames per label);
   - events excluded by either annotator's unobservable intervals;
   - pairs per label;
   - statistics overall, by label, **by left / right foot**, by event type and by camera side: frames and ms, bias, SD, MAE, RMSE, limits of agreement, % exact / ±1 / ±2 / > 2, F1;
   - the **disagreement list**: one_frame, two_plus_frames, only_a / only_b (with the other annotator's status at that frame: no_event, unobservable, not annotated), certainty conflicts, ambiguous events.
5. **Disagreements are resolved** by joint review following the X1 protocol (in the research repository).
6. **For the pre-registered X1 statistics,** export **Movement Health gait annotation** files per annotator and clip, and run the research pipeline on them. Check compatibility first:

   ```bash
   python3 tools/check_mh_compat.py --lowerlimb-src <lower-limb-kinematics>/src --export coordinator.mas-export.json *.gait-annotation.json \
       --consent-verified --retention-until YYYY-MM-DD     # only after checking the consent register
   ```

7. **Export check report** (Export ▾): per set, the validation errors and warnings and the Movement Health export status. Keep it with the study records.

## 5. Interpreting reports (and what not to do)

- **Report numbers as descriptive agreement**, for example "R1 and R2 agreed on R-IC within … frames".
- **Do not call a set "good" or "reliable"** from the app's numbers. The criteria are a research decision (A7).
- **Unmatched events against an incomplete set** are not disagreements (`other_status = not_annotated`).

## 6. Storage, backup and restore

| What | Where | Notes |
|---|---|---|
| Original videos | Encrypted local study storage (A3) | Never in Git, cloud sync, email or the project export. The app stores a working copy in the browser's IndexedDB; that copy is deleted when site data are cleared |
| Project export `*.mas-export.json` | Study folder, **separate from the videos** | The durable backup. Contains pseudonymous annotations and media metadata (SHA-256, frame map); no images |
| Reports (agreement, export check, frame map) | Study folder | Contain clip ids and pseudonymous annotator codes only |
| Browser autosave (IndexedDB) | This browser profile | A **temporary** local copy. Not a backup |

**Backup:**
- Export the project file after every session, and at least before closing the browser.
- The header shows *Backup export: <time>*, and *unsaved changes* in amber when the autosave is newer than the last export.
- Keep dated copies (for example `pilot_R1_2026-12-10.mas-export.json`).

**Restore:**
1. Start screen → *Import project file…*.
2. Then relink each video (Media → *Relink original file…*). Files with a different SHA-256 are refused.
3. Frozen sets are verified on import.

**Storage limits:**
- The browser decides how much space a site may use. The left panel shows usage and offers *Request persistent storage*.
- Clearing site data, private windows or browser storage eviction remove the local copy, never your exported files.

**Deleting local data after the study:** remove the projects from the browser by clearing this site's data (browser settings), after confirming the exports are archived.

## 7. Troubleshooting

| Symptom | Cause / action |
|---|---|
| Badge says APPROXIMATE | The browser cannot decode the file frame-exactly. See MEDIA_PREPROCESSING.md (remux without re-encoding); do not annotate study clips this way |
| "not in the study manifest" | The file's SHA-256 differs from the manifest: wrong file or a modified copy |
| "not eligible" | See the reason in Study & tasks → clips (consent, retention, blocked subject, exclusion) |
| Cannot place an event | It is outside every window or inside an unobservable interval. Adjust the window or interval first |
| Mark complete is disabled | Errors in *My set* (for example a missing camera side in a study project, a range not bracketing the frame, an ambiguous event without a reason) |
| Package import refused | A frozen set was changed after freezing (hash mismatch). Ask the annotator for the original export |
