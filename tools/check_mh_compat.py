#!/usr/bin/env python3
"""Check Movement Health exports from this app with the REAL research code (read-only use of it).

    python3 tools/check_mh_compat.py --lowerlimb-src /path/to/lower-limb-kinematics/src \
        --export project.mas-export.json  FILE.gait-annotation.json [FILE ...] [--synthetic]

For each gait-annotation file it:
  1. loads it with `lowerlimb.gait.bench.annotations.load_annotation_set` (schema 0.1.0, fixed definitions);
  2. resolves frames to times with `resolve()`, using the frame timestamps of the same media from the
     MAS project export (presentation timestamps, rounded to 0.1 ms like the pipeline);
  3. runs the X1 annotation checks `lowerlimb.gait.x1.checks.check_annotation` against a manifest row built
     from the MAS media record (`--synthetic` marks it `synthetic_test`; otherwise `non_participant` with the
     media's consent reference). The research code is imported, never modified.
Exit 1 if any file fails to load or has X1 errors. The research checks' own warnings are printed.
"""
import argparse
import json
import sys
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--lowerlimb-src", required=True, type=Path)
    ap.add_argument("--export", required=True, type=Path)
    ap.add_argument("--synthetic", action="store_true", help="the media is synthetic test data")
    a = ap.parse_args()
    sys.path.insert(0, str(a.lowerlimb_src.resolve()))
    import numpy as np
    from lowerlimb.gait.bench.annotations import load_annotation_set, resolve
    from lowerlimb.gait.x1.checks import check_annotation
    from lowerlimb.gait.x1.manifest import COLUMNS, parse_row

    d = json.loads(a.export.read_text(encoding="utf-8"))
    project = d.get("project", d)
    failed = False
    for f in a.files:
        try:
            aset = load_annotation_set(f)
        except Exception as e:  # noqa: BLE001
            print(f"FAIL {f}: not loadable by lowerlimb.gait.bench.annotations: {e}")
            failed = True
            continue
        m = next((x for x in project["media"] if x["sha256"] == aset.video_sha256), None)
        if m is None or not m.get("video"):
            print(f"FAIL {f}: no media with this video_sha256 in the export")
            failed = True
            continue
        v = m["video"]
        t = np.round(np.array([(p - v["first_pts_ticks"]) / v["timescale"] for p in v["pts_ticks"]]), 4)
        res = resolve(aset, t)
        row = {c: "" for c in COLUMNS}
        row.update({
            "clip_id": aset.clip_id, "data_kind": "synthetic_test" if a.synthetic else "non_participant",
            "subject_pseudonym": "SYN001" if a.synthetic else "NP001", "view": "side", "direction": "left_to_right",
            "fps_nominal": str(v.get("nominal_fps") or 60), "near_limb_anatomical": m.get("near_limb_anatomical") or "unknown",
            "mirror_status": m.get("mirror_status", "unknown"), "video_sha256": m["sha256"], "timestamps_path": "(from MAS export)",
            "timestamp_rule_ok": "true", "capture_validator_pass": "na", "consent_verified": "true",
            "consent_reference": m.get("consent_reference") or ("synthetic" if a.synthetic else ""),
            "consent_covers_annotation_research": "true", "retention_until": "2099-12-31", "pilot_role": "pilot",
        })
        errs, warns = check_annotation(aset, parse_row(row), t, role="raw", allow_synthetic=a.synthetic)
        status = "OK  " if not errs else "FAIL"
        failed |= bool(errs)
        print(f"{status} {f.name}: loaded; {len(res.events)} events, {len(res.dont_care)} don't-care, window {res.window}; "
              f"X1 checks: {len(errs)} error(s), {len(warns)} warning(s)")
        for e in errs:
            print(f"   X1 error: {e}")
        for w in warns:
            print(f"   X1 warning: {w}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
