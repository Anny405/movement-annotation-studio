#!/usr/bin/env python3
"""Generate SAFE synthetic sample media (no people, no participant data) and ffprobe ground truth.

Every video frame carries its own frame index as a 12-bit block code (top-left, 12 blocks of 20x20 px,
MSB first, white = 1, between two white guard blocks), so a test can verify that the frame the app
displays is the frame it claims. The figure is a schematic stick walker (a drawing, not a person).

Outputs (small, safe to commit):
  public/samples/walking_synthetic_60fps_h264.mp4   CFR 60 fps, H.264 High with B-frames (presentation != decode order)
  public/samples/walking_synthetic_60fps_h264.mov   the same stream remuxed into a QuickTime .mov (stream copy)
  public/samples/foot_outline_synthetic.png         schematic foot outline for image annotation
  tests/fixtures/vfr_h264.mp4                variable frame rate (irregular PTS + one gap), H.264
  tests/fixtures/cfr_vp9.mp4                 CFR 60 fps VP9 in MP4 (decodable by Playwright's bundled Chromium)
  <each video>.ffprobe.json                  presentation-ordered frame PTS (ticks + seconds), from ffprobe

Requires: python3 + numpy, ffmpeg/ffprobe on PATH.
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
W, H = 640, 360
CODE_BITS, BLOCK, CODE_X, CODE_Y = 12, 20, 8, 8


def draw_line(img, x0, y0, x1, y1, color, th=5):
    n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
    for i in range(n + 1):
        t = i / max(n, 1)
        x, y = int(round(x0 + t * (x1 - x0))), int(round(y0 + t * (y1 - y0)))
        img[max(0, y - th // 2):y + th // 2 + 1, max(0, x - th // 2):x + th // 2 + 1] = color


def draw_disc(img, cx, cy, r, color):
    yy, xx = np.ogrid[:H, :W]
    img[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] = color


def code_blocks(img, k):
    white, black = (255, 255, 255), (0, 0, 0)
    img[CODE_Y - 4:CODE_Y + BLOCK + 4, CODE_X - 4:CODE_X + (CODE_BITS + 2) * BLOCK + 4] = (128, 128, 128)
    for i in range(CODE_BITS + 2):
        if i == 0 or i == CODE_BITS + 1:
            bit = 1
        else:
            bit = (k >> (CODE_BITS - i)) & 1
        x = CODE_X + i * BLOCK
        img[CODE_Y:CODE_Y + BLOCK, x:x + BLOCK] = white if bit else black


def frame(k: int, t: float) -> np.ndarray:
    img = np.zeros((H, W, 3), np.uint8)
    img[:] = (232, 228, 220)
    img[300:, :] = (196, 186, 170)                    # floor
    code_blocks(img, k)
    cycle = 1.1
    ph = (t % cycle) / cycle * 2 * math.pi
    x0 = 80 + (t * 140) % 480                          # progression, wraps
    hip = (x0, 190)
    draw_line(img, hip[0], hip[1], hip[0] + 6, 110, (60, 60, 60), 7)      # trunk
    draw_disc(img, hip[0] + 8, 92, 16, (60, 60, 60))                       # head
    for side, off, col in (("near", 0.0, (40, 90, 200)), ("far", math.pi, (150, 150, 160))):
        a = 0.45 * math.sin(ph + off)
        knee = (hip[0] + 55 * math.sin(a), hip[1] + 55 * math.cos(a))
        kb = 0.6 * max(0.0, math.sin(ph + off + 1.2))
        ank = (knee[0] + 55 * math.sin(a - kb), min(296.0, knee[1] + 55 * math.cos(a - kb)))
        draw_line(img, hip[0], hip[1], knee[0], knee[1], col, 6)
        draw_line(img, knee[0], knee[1], ank[0], ank[1], col, 6)
        draw_line(img, ank[0] - 8, ank[1] + 2, ank[0] + 22, ank[1] + 2, col, 5)   # foot
    return img


def encode(path: Path, frames_pts: list[float], args: list[str], container_args: list[str] = ()):
    path.parent.mkdir(parents=True, exist_ok=True)
    n = len(frames_pts)
    # Frames enter at a nominal 60 fps; setpts then imposes the exact intended presentation times.
    # Exact integer ticks in a 1/90000 time base (no float truncation in setpts).
    ticks = [int(round(t * 90000)) for t in frames_pts]
    if n > 400 or any(b <= a for a, b in zip(ticks, ticks[1:])):
        raise SystemExit("frames_pts must be strictly increasing and <= 400 frames")
    expr = "+".join(f"eq(N,{i})*{tk}" for i, tk in enumerate(ticks))
    vf = f"settb=1/90000,setpts='{expr}'"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", "60", "-i", "-", "-vf", vf, "-fps_mode", "passthrough", *args, "-video_track_timescale", "90000",
           *container_args, str(path)]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i, t in enumerate(frames_pts):
        p.stdin.write(frame(i, t).tobytes())
    p.stdin.close()
    if p.wait() != 0:
        raise SystemExit(f"ffmpeg failed for {path}")


def probe(path: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames", "-show_streams",
                          "-show_entries", "frame=pts,pkt_dts,best_effort_timestamp:stream=time_base,codec_name,"
                          "width,height,nb_frames,avg_frame_rate,r_frame_rate", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True)
    d = json.loads(out.stdout)
    st = d["streams"][0]
    num, den = map(int, st["time_base"].split("/"))
    pts = [int(f.get("pts", f.get("best_effort_timestamp"))) for f in d["frames"]]   # presentation (decoder output) order
    pts0 = min(pts)
    return {"file": path.name, "generator": "scripts/make_sample_media.py", "codec": st["codec_name"],
            "width": st["width"], "height": st["height"], "time_base": [num, den], "n_frames": len(pts),
            "pts_ticks": pts, "timestamps_s": [round((p - pts0) * num / den, 6) for p in pts],
            "note": "Synthetic media; frame k carries code k. Ground truth from ffprobe -show_frames."}


def write_probe(path: Path):
    path.with_suffix(path.suffix + ".ffprobe.json").write_text(json.dumps(probe(path), indent=1))


def foot_png(path: Path):
    img = np.zeros((480, 720, 3), np.uint8)
    img[:] = (238, 234, 228)
    img[400:, :] = (200, 190, 175)
    cx = 360
    for x in range(140, 600):                          # schematic side-view foot profile
        top = 400 - int(70 * math.exp(-((x - 230) / 70) ** 2) + 40 * math.exp(-((x - 300) / 140) ** 2))
        arch = 400 - int(26 * math.exp(-((x - 360) / 70) ** 2))
        img[top:arch, x] = (214, 170, 150)
        img[arch:400, x] = (214, 170, 150) if x < 200 or x > 470 else img[arch:400, x]
    for x in range(160, 300):
        img[300 - int(160 * ((x - 160) / 140) ** 0.5):300, x - 20:x - 12] = (214, 170, 150)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "720x480",
                    "-i", "-", "-frames:v", "1", str(path)], input=img.tobytes(), check=True)
    _ = cx


def main() -> int:
    h264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-profile:v", "high",
            "-bf", "2", "-g", "30"]
    cfr = [i / 60 for i in range(240)]
    mp4 = ROOT / "public" / "samples" / "walking_synthetic_60fps_h264.mp4"
    encode(mp4, cfr, h264, ["-movflags", "+faststart"])
    mov = mp4.with_suffix(".mov")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp4), "-c", "copy", str(mov)], check=True)
    vfr = []
    t = 0.0
    for i in range(150):
        vfr.append(round(t, 6))
        t += 1 / 60 + (0.004 if i % 4 == 3 else 0.0) + (0.05 if i == 100 else 0.0)
    encode(ROOT / "tests" / "fixtures" / "vfr_h264.mp4", vfr, h264)
    encode(ROOT / "tests" / "fixtures" / "cfr_vp9.mp4", [i / 60 for i in range(120)],
           ["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "30", "-row-mt", "1",
            "-deadline", "good", "-cpu-used", "4"])
    for p in (mp4, mov, ROOT / "tests" / "fixtures" / "vfr_h264.mp4", ROOT / "tests" / "fixtures" / "cfr_vp9.mp4"):
        write_probe(p)
    foot_png(ROOT / "public" / "samples" / "foot_outline_synthetic.png")
    print("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
