#!/usr/bin/env python3
"""Verify the app's frame map for a real video against ffprobe (and optionally OpenCV).

    python3 tools/verify_frame_map.py PROJECT.mas-export.json VIDEO_FILE [--opencv]

Finds the media record whose SHA-256 equals the file's, then compares frame count and per-frame
presentation timestamps (relative to frame 0) with `ffprobe -show_frames` (decoder output order, i.e.
presentation order, edit list applied). With --opencv it also compares with OpenCV's
CAP_PROP_POS_MSEC after grab() (the rule used by the Movement Health pipeline). Exit 1 on mismatch.
Nothing is uploaded; the video is read locally.
"""
import argparse
import hashlib
import json
import subprocess
import sys


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def ffprobe_times(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames", "-show_entries",
                          "frame=pts,best_effort_timestamp:stream=time_base", "-of", "json", path],
                         capture_output=True, text=True, check=True)
    d = json.loads(out.stdout)
    num, den = map(int, d["streams"][0]["time_base"].split("/"))
    pts = [int(f.get("pts", f.get("best_effort_timestamp"))) for f in d["frames"]]
    return [(p - pts[0]) * num / den for p in pts]


def opencv_times(path):
    import cv2
    cap = cv2.VideoCapture(path)
    t = []
    while cap.grab():
        t.append(cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0)
    cap.release()
    return [x - t[0] for x in t] if t else []


def compare(name, ref, app, tol_s):
    if len(ref) != len(app):
        print(f"FAIL {name}: frame count {len(ref)} vs app {len(app)}")
        return False
    worst = max((abs(a - b) for a, b in zip(ref, app)), default=0.0)
    ok = worst <= tol_s
    print(f"{'OK  ' if ok else 'FAIL'} {name}: {len(ref)} frames, max |dt| = {worst * 1000:.3f} ms (tolerance {tol_s * 1000:.3f} ms)")
    return ok


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export")
    ap.add_argument("video")
    ap.add_argument("--opencv", action="store_true")
    a = ap.parse_args()
    d = json.load(open(a.export, encoding="utf-8"))
    project = d.get("project", d)
    h = sha256(a.video)
    m = next((m for m in project["media"] if m["sha256"] == h), None)
    if m is None or not m.get("video"):
        print("FAIL: no video media with this file's SHA-256 in the project")
        return 1
    v = m["video"]
    app = [(p - v["first_pts_ticks"]) / v["timescale"] for p in v["pts_ticks"]]
    ok = compare("ffprobe", ffprobe_times(a.video), app, 0.5 / v["timescale"] + 1e-9)
    if a.opencv:
        ok = compare("opencv", opencv_times(a.video), app, 0.0006) and ok
    if v.get("frame_accuracy") != "exact_decode":
        print(f"note: the app opened this file with frame_accuracy={v.get('frame_accuracy')}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
