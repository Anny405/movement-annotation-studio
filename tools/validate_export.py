#!/usr/bin/env python3
"""Validate Movement Annotation Studio exports (stdlib only, Python >= 3.9).

    python3 tools/validate_export.py FILE [FILE ...]          # human-readable report; exit 1 on any error
    python3 tools/validate_export.py --json FILE              # JSON report
    python3 tools/validate_export.py --canonical-hash FILE    # print SHA-256 of the canonical JSON of FILE

Accepted documents:
  * ``mas-export/1.x`` envelopes (or bare ``mas-project/1.x`` documents)
  * ``lowerlimb-gait-annotation/0.1.0`` files written by the Movement Health adapter

Checks (errors unless noted):
  * versions, required fields, enums, ids, SHA-256 formats;
  * video timing: frame_count == len(pts_ticks), strictly increasing PTS;
  * temporal events: frame in range, pts_ticks == pts[frame], timestamp == (pts - first) / timescale;
  * spatial shapes: geometry vertex counts, coordinates inside the source image;
  * annotation/set/media consistency; frozen sets: content SHA-256 recomputed (canonical JSON, identical
    to the app's ``canonicalJson``), mismatch = error; project provenance hash mismatch = warning;
  * Movement Health files: exact event definitions, human source, frame-based events, a side on every event.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from decimal import Decimal
from pathlib import Path

SHA_RE = re.compile(r"^[0-9a-f]{64}$")
CONF = {"certain", "plus_minus_1_frame", "plus_minus_2_frames", "ambiguous"}
VIS = {"visible", "partially_occluded", "occluded", "not_observable"}
GEOM = {"point": (1, 1), "polyline": (2, None), "polygon": (3, None), "bbox": (2, 2)}
MH_DEFS = {
    "initial_contact": "first video frame in which contact between the foot and the floor is observable",
    "toe_off": ("first video frame after the final observable contact between the foot and the floor "
                "(the foot has fully lost contact)"),
}


# ----------------------------------------------------------------- canonical JSON (JS-compatible)

def js_number(x) -> str:
    """ECMAScript Number::toString for finite numbers (what JSON.stringify writes)."""
    if isinstance(x, bool):
        raise TypeError
    if isinstance(x, int):
        return str(x)
    if x != x or x in (float("inf"), float("-inf")):
        raise ValueError("non-finite number")
    if x == 0:
        return "0"
    sign = "-" if x < 0 else ""
    t = Decimal(repr(abs(x))).normalize().as_tuple()     # shortest round-trip digits
    digits = "".join(map(str, t.digits))
    k = len(digits)
    n = k + t.exponent                                  # value = 0.d1..dk * 10^n
    if k <= n <= 21:
        s = digits + "0" * (n - k)
    elif 0 < n <= 21:
        s = digits[:n] + "." + digits[n:]
    elif -6 < n <= 0:
        s = "0." + "0" * (-n) + digits
    else:
        e = n - 1
        s = digits[0] + ("." + digits[1:] if k > 1 else "") + "e" + ("+" if e > 0 else "-") + str(abs(e))
    return sign + s


def canonical(v) -> str:
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, (int, float)):
        return js_number(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return "[" + ",".join(canonical(x) for x in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v.keys(), key=lambda s: [ord(c) for c in s])   # JS sorts by UTF-16 code units; equal for BMP
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonical(v[k]) for k in keys) + "}"
    raise TypeError(f"unsupported type {type(v)}")


def sha256_text(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def set_hash_payload(s: dict) -> dict:
    anns = []
    for a in s["annotations"]:
        anns.append({k: v for k, v in a.items() if k not in ("project_id", "media_id", "set_id")})
    return {"annotator_id": s["annotator_id"], "annotated_window": s.get("annotated_window"), "notes": s.get("notes", ""),
            "blinded_to_algorithm_output": s.get("blinded_to_algorithm_output", True), "annotations": anns}


# ----------------------------------------------------------------- MAS project

class Report:
    def __init__(self, path):
        self.path, self.errors, self.warnings, self.kind, self.summary = str(path), [], [], None, {}

    def err(self, m):
        self.errors.append(m)

    def warn(self, m):
        self.warnings.append(m)


def validate_project(p: dict, r: Report):
    sv = str(p.get("schema_version", ""))
    if not sv.startswith("mas-project/1."):
        return r.err(f"unsupported project schema {sv!r}")
    for k in ("project_id", "name", "labels", "annotators", "media", "annotation_sets", "settings"):
        if k not in p:
            r.err(f"project: missing {k}")
    if r.errors:
        return
    labels = {l["label_id"]: l for l in p["labels"]}
    annotators = {a["annotator_id"] for a in p["annotators"]}
    media = {}
    for m in p["media"]:
        mid = m.get("media_id")
        media[mid] = m
        if not SHA_RE.match(str(m.get("sha256", ""))):
            r.err(f"media {mid}: sha256 missing or malformed")
        if m.get("kind") == "video":
            v = m.get("video")
            if not v:
                r.err(f"media {mid}: video without timing")
                continue
            pts = v["pts_ticks"]
            if v["frame_count"] != len(pts):
                r.err(f"media {mid}: frame_count {v['frame_count']} != {len(pts)} pts")
            if any(b <= a for a, b in zip(pts, pts[1:])):
                r.err(f"media {mid}: pts_ticks not strictly increasing")
            if pts and v["first_pts_ticks"] != pts[0]:
                r.err(f"media {mid}: first_pts_ticks != pts_ticks[0]")
            if v.get("frame_accuracy") != "exact_decode":
                r.warn(f"media {mid} ({m.get('file_name')}): frame_accuracy {v.get('frame_accuracy')}")
    if p.get("mode") == "blinded_annotator":
        b = (p.get("blinding") or {}).get("annotator_id")
        if any(s["annotator_id"] != b for s in p["annotation_sets"]) or len(p["annotators"]) != 1:
            r.err("blinded package contains another annotator's data")
    n_t = n_s = 0
    seen = set()
    for s in p["annotation_sets"]:
        sid = s.get("set_id")
        m = media.get(s.get("media_id"))
        if m is None:
            r.err(f"set {sid}: unknown media")
            continue
        if s.get("annotator_id") not in annotators:
            r.err(f"set {sid}: unknown annotator {s.get('annotator_id')}")
        if s.get("status") == "frozen":
            h = sha256_text(canonical(set_hash_payload(s)))
            if h != s.get("content_sha256"):
                r.err(f"set {sid} ({s.get('annotator_id')}): frozen content hash mismatch (edited after freezing)")
        v = m.get("video")
        for a in s["annotations"]:
            aid = a.get("annotation_id")
            if aid in seen:
                r.err(f"duplicate annotation id {aid}")
            seen.add(aid)
            if a.get("schema_version") != "mas-annotation/1.0.0":
                r.err(f"{aid}: annotation schema {a.get('schema_version')}")
            if a.get("set_id") != sid or a.get("media_id") != s.get("media_id"):
                r.err(f"{aid}: inconsistent with its set")
            if a.get("label") not in labels:
                r.err(f"{aid}: unknown label {a.get('label')}")
            if a.get("confidence") not in CONF or a.get("visibility") not in VIS:
                r.err(f"{aid}: invalid confidence/visibility")
            fi = a.get("frame_index")
            if a.get("annotation_type") == "temporal_event":
                n_t += 1
                if not v:
                    r.err(f"{aid}: temporal event on non-video media")
                    continue
                if not isinstance(fi, int) or not 0 <= fi < v["frame_count"]:
                    r.err(f"{aid}: frame {fi} outside 0..{v['frame_count'] - 1}")
                    continue
                if a.get("pts_ticks") != v["pts_ticks"][fi]:
                    r.err(f"{aid}: pts_ticks {a.get('pts_ticks')} != container pts {v['pts_ticks'][fi]} of frame {fi}")
                t = (v["pts_ticks"][fi] - v["first_pts_ticks"]) / v["timescale"]
                if abs(a.get("timestamp_s", -1) - t) > 1e-6:
                    r.err(f"{aid}: timestamp {a.get('timestamp_s')} != {t} for frame {fi}")
            elif a.get("annotation_type") == "spatial":
                n_s += 1
                g = a.get("geometry_type")
                c = a.get("coordinates") or []
                lo, hi = GEOM.get(g, (None, None))
                if lo is None or len(c) < lo or (hi is not None and len(c) > hi):
                    r.err(f"{aid}: {g} with {len(c)} vertices")
                if a.get("coordinate_space") != "source_pixels_v1":
                    r.err(f"{aid}: unknown coordinate space")
                for x, y in c:
                    if not (0 <= x <= m["width"] and 0 <= y <= m["height"]):
                        r.err(f"{aid}: coordinate ({x}, {y}) outside {m['width']}x{m['height']}")
                if v is not None and (not isinstance(fi, int) or not 0 <= fi < v["frame_count"]):
                    r.err(f"{aid}: video shape without a valid frame index")
                if v is None and fi is not None:
                    r.err(f"{aid}: image shape with a frame index")
            else:
                r.err(f"{aid}: unknown annotation_type")
    r.summary = {"media": len(media), "sets": len(p["annotation_sets"]), "temporal_events": n_t, "spatial": n_s,
                 "frozen_sets": sum(s.get("status") == "frozen" for s in p["annotation_sets"])}


def validate_mh(d: dict, r: Report):
    r.kind = "lowerlimb-gait-annotation"
    if d.get("schema_version") != "lowerlimb-gait-annotation/0.1.0":
        r.err(f"schema {d.get('schema_version')}")
    if d.get("event_definitions") != MH_DEFS:
        r.err("event_definitions differ from gait-ic-to-video-protocol/0.1")
    if d.get("source") != "human":
        r.err("source must be human")
    if not SHA_RE.match(str(d.get("video_sha256", ""))):
        r.err("video_sha256 missing or malformed")
    allowed = {"id", "type", "frame", "t_s", "anatomical_side", "camera_side", "label_side", "certainty",
               "earliest_frame", "latest_frame", "contact_type", "flags", "note"}
    ids = set()
    for e in d.get("events", []):
        eid = e.get("id")
        if eid in ids:
            r.err(f"duplicate event id {eid}")
        ids.add(eid)
        if set(e) - allowed:
            r.err(f"{eid}: unexpected fields {sorted(set(e) - allowed)}")
        if e.get("type") not in MH_DEFS:
            r.err(f"{eid}: type {e.get('type')}")
        if not isinstance(e.get("frame"), int) or e["frame"] < 0:
            r.err(f"{eid}: human events must be frame-based")
        if e.get("label_side") is not None:
            r.err(f"{eid}: label_side is for synthetic data only")
        if e.get("anatomical_side") is None and e.get("camera_side") is None:
            r.err(f"{eid}: needs an anatomical or camera side")
        if e.get("certainty") not in CONF:
            r.err(f"{eid}: certainty {e.get('certainty')}")
        if e.get("contact_type") is not None and e.get("type") != "initial_contact":
            r.err(f"{eid}: contact_type applies to initial contact only")
    r.summary = {"events": len(d.get("events", [])), "rater_id": d.get("rater_id"), "clip_id": d.get("clip_id")}


def validate_file(path: Path) -> Report:
    r = Report(path)
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        r.err(f"not valid JSON: {e}")
        return r
    if isinstance(d, dict) and "export_schema" in d:
        r.kind = "mas-export"
        if not str(d["export_schema"]).startswith("mas-export/1."):
            r.err(f"unsupported export schema {d['export_schema']}")
            return r
        if d.get("provenance", {}).get("includes_media_bytes") is not False:
            r.err("provenance.includes_media_bytes must be false")
        p = d.get("project") or {}
        validate_project(p, r)
        if not r.errors and sha256_text(canonical(p)) != d.get("provenance", {}).get("project_content_sha256"):
            r.warn("project content hash differs from provenance (edited after export?)")
    elif isinstance(d, dict) and str(d.get("schema_version", "")).startswith("mas-project/"):
        r.kind = "mas-project"
        validate_project(d, r)
    elif isinstance(d, dict) and str(d.get("schema_version", "")).startswith("lowerlimb-gait-annotation/"):
        validate_mh(d, r)
    else:
        r.err("unknown document type")
    return r


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--canonical-hash", action="store_true", help="print SHA-256 of each file's canonical JSON")
    a = ap.parse_args(argv)
    if a.canonical_hash:
        for f in a.files:
            print(sha256_text(canonical(json.loads(f.read_text(encoding="utf-8")))))
        return 0
    reps = [validate_file(f) for f in a.files]
    if a.json:
        print(json.dumps([r.__dict__ for r in reps], indent=1))
    else:
        for r in reps:
            print(f"{'OK  ' if not r.errors else 'FAIL'} {r.path} [{r.kind}] {r.summary}")
            for e in r.errors:
                print(f"   error: {e}")
            for w in r.warnings:
                print(f"   warning: {w}")
    return 1 if any(r.errors for r in reps) else 0


if __name__ == "__main__":
    sys.exit(main())
