# Frame Accuracy: What Is Guaranteed, How It Is Tested, What Is Not

## The problem

`HTMLVideoElement.currentTime = t` does not specify which decoded frame the browser will show. Browsers snap to frames differently. For B-frame streams and variable-frame-rate files, a time-based seek can land one frame off, and nothing reports it.

Scientific event annotation needs the displayed image and the recorded frame index to be the same frame.

## The approach

1. **Container sample table.** `src/media/demux.ts` reads MP4/MOV boxes with mp4box.js, in 4 MiB chunks, so sample data is never loaded all at once. Each video sample yields:
   - composition time (cts), decode time (dts), sync flag, byte offset and size;
   - the edit list and the display matrix.
2. **Frame map** (`src/core/frameMap.ts`):
   - **Presentation order:** frames are sorted by cts. Frame *k* is the *k*-th **presented** frame.
   - **Edit list:** a single-entry edit list is applied, and samples outside the presented segment are not indexed (counted as `excluded_samples`). FFmpeg, and therefore the OpenCV-based Movement Health pipeline, do the same.
   - **Timestamps:** `timestamp_s = (cts_k − cts_0) / timescale`. The raw `pts_ticks` are kept.
   - **Variable frame rate** is detected from the interval spread.
3. **Decoding by index** (`src/media/frameSource.ts`):
   1. To show frame *k*, the decoder is fed from the preceding sync sample through *k*'s own sample (plus a short lookahead within the GOP), then flushed.
   2. Each decoder output is identified by its **exact chunk timestamp** (cts in µs), which maps back to a frame index. A frame is shown only if it is the requested index.
   3. Decoded frames are cached (LRU bounded by a pixel budget), so stepping is fast.
4. **Annotations come only from the displayed decoded frame.**
   - During playback, frames are requested as time advances. On pause, the current index is decoded again.
   - Event buttons always use the frame index of the image on screen.
   - Container rotation is applied to the pixels, so coordinates refer to the upright frame.
5. **Fallback:** when the browser cannot demux or decode a file, the app uses `HTMLVideoElement` and labels the media, every annotation and the export `frame_accuracy: "approximate"`, with a visible warning.

## Evidence (automated tests)

| Test | What it shows |
|---|---|
| `tests/unit/frameMap.test.ts` | For the H.264 MP4 (B-frames, edit list `media_time = 3000`), the same stream in a `.mov`, a VFR H.264 file (irregular intervals plus a 50 ms gap) and a VP9 file: frame count, order and exact tick timestamps equal `ffprobe -show_frames`. Also tested: edit-list trimming, duplicate PTS, seek boundaries, VFR detection |
| `tests/e2e/studio.spec.ts` › *frame accuracy* (real Chrome) | Each synthetic frame carries its index as a pixel block code. **Random seeks** (0, 1, 2, 3, 29, 30, 31, 59, 60, 61, 117, 150, 211, 238, 239, 5), **stepping forward across two GOP boundaries** (26–64), **stepping backward across a GOP boundary**, ±10 jumps and clamping all display exactly the claimed frame |
| Same (`.mov` and VFR) | Frame codes match and the displayed timestamps equal ffprobe's at the VFR gap |
| Same (`@chromium`) | VP9 is frame-exact in open-source Chromium. H.264 there is refused with an explanation (no silent degradation) |
| Manual cross-check (2026-12-03) | The Movement Health pipeline's `video_io.probe` (OpenCV) gave the same frame counts (240, 150), with timestamps within 0.033 ms (its 0.1 ms rounding) |

## Limitations (not claimed)

- **Browsers:** verified in Google Chrome (headless, macOS) only; H.264 needs Chrome or Edge.
- **Containers:** fragmented MP4 is not supported. Complex edit lists (multiple entries, empty edits) are flagged, not fully applied. Non-ISO containers (WebM/MKV/AVI) use the approximate fallback.
- **Codecs:** HEVC/H.265 depends on the platform (Chrome on macOS has hardware HEVC decoding on supported systems); this is untested. 10-bit HDR (HLG/PQ) content is decoded by the browser's colour pipeline and may look different from an 8-bit SDR export. The iOS Capture Standardizer records SDR H.264.
- **Frame accuracy ≠ event accuracy.** The tool guarantees which frame you marked, not that the event happened in that frame. A visual event lies between frame *k−1* and *k*. Agreement against physical contact must be measured separately.
- **Your own files:** a real file can differ from the tested samples. Run `tools/verify_frame_map.py` (ffprobe, optionally OpenCV) on the first real recordings of a study.
- **Memory:** very long 4K videos are untested. The cache is bounded, but the GOP length drives decode time per seek.
