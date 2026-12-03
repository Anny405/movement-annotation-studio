# Media Preprocessing (Only When the App Asks for It)

**Rule:** the original file is never modified. A converted copy is a new file with its own SHA-256. Record the conversion, and annotate the copy.

## When it is needed

| Situation | App behaviour | What to do |
|---|---|---|
| H.264/HEVC `.mp4` / `.mov` / `.m4v`, not fragmented | Frame-exact (Chrome/Edge) | Nothing |
| `.mov` whose `moov` box is at the end | Frame-exact (the whole file is scanned) | Optional: copy with `+faststart` for faster opening |
| Fragmented MP4 (`moof` boxes), WebM, MKV, AVI | **Approximate** fallback, or refused | **Remux without re-encoding** (below) |
| A codec the browser cannot decode (for example H.264 in open-source Chromium) | Refused with an explanation | Use Chrome/Edge, or transcode (last resort, below) |

## 1. Remux (stream copy; frames and timestamps unchanged)

```bash
ffmpeg -i original.mov -map 0:v:0 -c copy -movflags +faststart copy_for_annotation.mp4
```

- Only the container changes: there is no re-encoding, and the presentation timestamps are copied.
- **Verify** after importing the copy and exporting the project:

  ```bash
  python3 tools/verify_frame_map.py project.mas-export.json copy_for_annotation.mp4 --opencv
  python3 tools/verify_frame_map.py project.mas-export.json original.mov   # expect the same count/timing via ffprobe
  ```

## 2. Transcode (last resort; changes pixels, NOT timing)

```bash
ffmpeg -i original.webm -map 0:v:0 -c:v libx264 -crf 12 -preset slow -pix_fmt yuv420p \
       -fps_mode passthrough -enc_time_base demux -video_track_timescale 90000 copy_for_annotation.mp4
```

- `-fps_mode passthrough` keeps every frame and its timestamp: no frames are dropped or duplicated, and the frame rate is not changed.
- Compare frame counts and timestamps with `ffprobe -show_frames` on both files before annotating.
- Re-encoding changes the image, which matters for spatial annotation. Note this in the study log.

## Recording the conversion

Add a note to the media panel's *Verified how* field, or to the study log, containing:
- the original file name and SHA-256;
- the exact ffmpeg command and version;
- the verification output.

(The `conversion` field exists in the schema: `original_file_name`, `original_sha256`, `tool`, `notes`. A UI for it is on the roadmap.)

## Movement Health pipeline note

The pipeline's frame indices come from OpenCV/FFmpeg decoding of the **same file**. If you annotate a remuxed copy, run the pipeline on that same copy, or verify that both files give identical frame maps (step 1).
