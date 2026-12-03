import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Text } from '../../src/core/hash';
import { exportProject, importProject, parseMasNotes, toMovementHealth } from '../../src/core/exports';
import {
  ValidationError, addInterval, addTemporalEvent, addWindow, deleteInterval, findSet, freezeSet, markComplete, setApplicability,
  updateAnnotation, updateInterval, updateWindow, verifyFrozenSets,
} from '../../src/core/project';
import type { Project, TemporalAnnotation } from '../../src/core/schema';
import { frameStatus, validateSet } from '../../src/core/validate';
import { ROOT, baseProject } from './helpers';

const M = 'med_video';
const ev = (p: Project, labelId: string, frameIndex: number, annotatorId = 'R1') => addTemporalEvent(p, { mediaId: M, annotatorId, labelId, frameIndex });
const setOf = (p: Project, a = 'R1') => findSet(p, M, a)!;
const media = (p: Project) => p.media.find((m) => m.media_id === M)!;
const verified = (p: Project): Project => ({ ...p, media: p.media.map((m) => (m.media_id === M ? { ...m, mirror_status: 'confirmed_unmirrored' as const, near_limb_anatomical: 'right' as const } : m)) });
const py = (file: string) => spawnSync('python3', [join(ROOT, 'tools/validate_export.py'), file], { encoding: 'utf8' });
const tmp = () => mkdtempSync(join(tmpdir(), 'mas-'));

function annotatedWithStructure(): Project {
  let p = verified(baseProject());
  p = addWindow(p, M, 'R1', 10, 120).project;
  p = addWindow(p, M, 'R1', 150, 220).project;
  p = addInterval(p, M, 'R1', { start_frame: 60, end_frame: 80, reason: 'not_visible', event_types: ['toe_off'], side: 'left', camera_side: null, note: 'left foot behind right' }).project;
  p = ev(p, 'L_IC', 20).project;
  p = ev(p, 'R_IC', 50).project;
  p = ev(p, 'L_TO', 52).project;
  p = ev(p, 'R_TO', 100).project;
  const s = setOf(p);
  for (const a of s.annotations) {
    p = updateAnnotation(p, s.set_id, a.annotation_id, { camera_side: (a.side === 'right' ? 'near' : 'far') as never, contact_type: (a.annotation_type === 'temporal_event' && a.event_type === 'initial_contact' ? 'heel' : null) as never });
  }
  const lto = setOf(p).annotations.find((a) => a.label === 'L_TO')!;
  p = updateAnnotation(p, s.set_id, lto.annotation_id, { confidence: 'plus_minus_1_frame', earliest_frame: 51, latest_frame: 53, flags: ['motion_blur'] } as never);
  return p;
}

describe('analysis windows and unobservable intervals', () => {
  it('events outside windows or inside an applicable interval are refused; other sides/types are allowed', () => {
    const p = annotatedWithStructure();
    expect(() => ev(p, 'L_IC', 130)).toThrow(/outside every analysis window/);
    expect(() => ev(p, 'L_TO', 70)).toThrow(/unobservable interval/);
    expect(ev(p, 'R_TO', 70).annotation).toBeDefined();             // interval is scoped to left TO
    expect(ev(p, 'L_IC', 70).annotation).toBeDefined();             // and to toe-off only
  });

  it('windows may not overlap; intervals may not swallow existing events', () => {
    const p = annotatedWithStructure();
    expect(() => addWindow(p, M, 'R1', 100, 160)).toThrow(/overlaps/);
    expect(() => addInterval(p, M, 'R1', { start_frame: 15, end_frame: 25, reason: 'out_of_frame', event_types: ['initial_contact'], side: null, camera_side: null, note: '' })).toThrow(/contain 1 annotated event/);
    const s = setOf(p);
    expect(() => updateWindow(p, s.set_id, s.analysis_windows[0].window_id, { end_frame: 160 })).toThrow(/overlap/);
    const iv = s.unobservable_intervals[0];
    expect(() => updateInterval(p, s.set_id, iv.interval_id, { start_frame: 40 })).toThrow(/would contain/);
    expect(deleteInterval(p, s.set_id, iv.interval_id).annotation_sets[0].unobservable_intervals).toHaveLength(0);
  });

  it('uncertainty ranges must bracket the frame; not_observable events are refused', () => {
    const p = annotatedWithStructure();
    const s = setOf(p);
    const ric = s.annotations.find((a) => a.label === 'R_IC')!;
    expect(() => updateAnnotation(p, s.set_id, ric.annotation_id, { earliest_frame: 51 } as never)).toThrow(/bracket/);
    expect(() => updateAnnotation(p, s.set_id, ric.annotation_id, { latest_frame: 999 } as never)).toThrow(/bracket|outside/);
    expect(() => updateAnnotation(p, s.set_id, ric.annotation_id, { visibility: 'not_observable' })).toThrow(/unobservable interval/);
    const lto = s.annotations.find((a) => a.label === 'L_TO') as TemporalAnnotation;
    expect([lto.earliest_frame, lto.latest_frame, lto.flags]).toEqual([51, 53, ['motion_blur']]);
  });
});

describe('absence semantics', () => {
  it('distinguishes not annotated, unobservable, event, no event and not applicable', () => {
    let p = annotatedWithStructure();
    const st = (f: number, t: string, side: string) => frameStatus(setOf(p), media(p), f, t, side);
    expect(st(20, 'initial_contact', 'left')).toBe('event');
    expect(st(30, 'initial_contact', 'left')).toBe('not_annotated');     // inside a window, but the set is not complete
    p = markComplete(p, setOf(p).set_id);
    expect(st(30, 'initial_contact', 'left')).toBe('no_event');           // complete: absence = did not occur
    expect(st(130, 'initial_contact', 'left')).toBe('not_annotated');     // between windows
    expect(st(70, 'toe_off', 'left')).toBe('unobservable');
    expect(st(70, 'toe_off', 'right')).toBe('no_event');                  // interval scoped to the left side
    p = setApplicability(p, M, 'not_applicable', 'turned mid-pass');
    expect(st(30, 'initial_contact', 'left')).toBe('not_applicable');
  });

  it('completion requires a window and no errors; any edit re-opens the set', () => {
    let p = ev(verified(baseProject()), 'L_IC', 20).project;
    expect(() => markComplete(p, setOf(p).set_id)).toThrow(/analysis window/);
    p = annotatedWithStructure();
    p = markComplete(p, setOf(p).set_id);
    expect(setOf(p).completion.status).toBe('complete');
    p = ev(p, 'R_IC', 160).project;
    expect(setOf(p).completion.status).toBe('in_progress');
  });

  it('study projects require camera sides, completion before freezing, and eligible manifest clips', async () => {
    let p = annotatedWithStructure();
    p = { ...p, study: { study_id: 's', manifest_file_name: 'm.csv', manifest_sha256: 'x', manifest_format: 'x1-manifest/0.1', imported_at: 'now',
      blocked_subject_codes: [], allow_synthetic: false, clips: [{ clip_id: 'walk01', video_sha256: 'a'.repeat(64), subject: 'S001', data_kind: 'participant', session_id: '', pass_index: 0, direction: 'left_to_right',
        near_limb_anatomical: 'right', mirror_status: 'confirmed_unmirrored', mirror_verification: '', consent_reference: 'C-1', role: 'pilot', eligible: true, reasons: [], notes: '' }] } };
    await expect(freezeSet(p, setOf(p).set_id)).rejects.toThrow(/marked complete/);
    const s = setOf(p);
    const ric = s.annotations.find((a) => a.label === 'R_IC')!;
    const p2 = updateAnnotation(p, s.set_id, ric.annotation_id, { camera_side: null });
    expect(validateSet(setOf(p2), media(p2), { study: true }).some((i) => i.code === 'camera_side_required')).toBe(true);
    const p3 = updateAnnotation(p, s.set_id, ric.annotation_id, { camera_side: 'far' });
    expect(validateSet(setOf(p3), media(p3), { study: true }).some((i) => i.code === 'side_vs_camera')).toBe(true);
    p = markComplete(p, setOf(p).set_id);
    p = await freezeSet(p, setOf(p).set_id);
    expect(setOf(p).content_hash_version).toBe(2);
    expect(await verifyFrozenSets(p)).toEqual([]);
    const tampered: Project = JSON.parse(JSON.stringify(p));
    tampered.annotation_sets[0].unobservable_intervals[0].end_frame = 90;      // structure is covered by the v2 hash
    expect((await verifyFrozenSets(tampered))[0]).toMatch(/changed after freezing/);
    const blocked = { ...p, study: { ...p.study!, clips: p.study!.clips.map((c) => ({ ...c, eligible: false, reasons: ['consent not verified'] })) } };
    expect(() => ev(blocked, 'L_IC', 30, 'R2')).toThrow(/not eligible/);
  });
});

describe('Movement Health mapping of structure', () => {
  it('windows -> envelope + not_annotatable gap; intervals -> dont_care; ranges and flags exported', () => {
    let p = annotatedWithStructure();
    p = markComplete(p, setOf(p).set_id);
    const r = toMovementHealth(p, setOf(p));
    const d = r.document as any;
    expect(r.warnings).toEqual([]);
    expect(d.annotated_window_frames).toEqual([10, 220]);
    expect(d.dont_care).toEqual([
      expect.objectContaining({ start_frame: 60, end_frame: 80, reason: 'not_visible', event_types: ['toe_off'], anatomical_side: 'left', camera_side: 'far' }),
      expect.objectContaining({ start_frame: 121, end_frame: 149, reason: 'not_annotatable', event_types: ['initial_contact', 'toe_off'], anatomical_side: null, camera_side: null }),
    ]);
    const lto = d.events.find((e: any) => e.type === 'toe_off' && e.anatomical_side === 'left');
    expect(lto).toMatchObject({ frame: 52, certainty: 'plus_minus_1_frame', earliest_frame: 51, latest_frame: 53, flags: ['motion_blur'], camera_side: 'far' });
    const meta = parseMasNotes(d.notes)!;
    expect(meta).toMatchObject({ mas_notes_version: '1', mas_completion_status: 'complete', mas_set_status: 'in_progress', mas_analysis_windows: '[[10,120],[150,220]]',
      mas_unobservable_intervals: '1', mas_mirror_status: 'confirmed_unmirrored', mas_near_limb: 'right' });
  });

  it('side scope: verified mirror -> anatomical (+ near/far); unverified -> both sides with a warning, even if a near limb is known', () => {
    let p = annotatedWithStructure();
    expect((toMovementHealth(p, setOf(p)).document as any).dont_care[0]).toMatchObject({ anatomical_side: 'left', camera_side: 'far' });
    p = { ...p, media: p.media.map((m) => (m.media_id === M ? { ...m, mirror_status: 'unknown' as const } : m)) };
    const r = toMovementHealth(p, setOf(p));
    expect((r.document as any).dont_care[0]).toMatchObject({ anatomical_side: null, camera_side: null });
    expect(r.warnings.join(' ')).toMatch(/BOTH sides/);
    // events: no anatomical side and no derived camera side without a verified mirror
    const ev = (r.document as any).events;
    expect(ev.every((e: any) => e.anatomical_side === null)).toBe(true);
  });

  it('camera side is auto-filled from the near limb only for verified mirror status', () => {
    const unverified = { ...baseProject(), media: baseProject().media.map((m) => (m.media_id === M ? { ...m, near_limb_anatomical: 'right' as const } : m)) };
    expect(ev(unverified, 'R_IC', 20).annotation!.camera_side).toBeNull();
    expect(ev(verified(baseProject()), 'R_IC', 20).annotation!.camera_side).toBe('near');
    expect(ev(verified(baseProject()), 'L_TO', 20).annotation!.camera_side).toBe('far');
  });

  it('refuses not-applicable media and warns for incomplete sets', () => {
    const p = annotatedWithStructure();
    expect(toMovementHealth(p, setOf(p)).warnings.join(' ')).toMatch(/not marked complete/);
    expect(() => toMovementHealth(setApplicability(p, M, 'not_applicable', 'wrong view'), setOf(p))).toThrow(/not applicable/);
    expect(() => setApplicability(p, M, 'not_applicable', ' ')).toThrow(ValidationError);
  });

  it('the Python validator accepts it and catches structural violations', async () => {
    let p = annotatedWithStructure();
    p = markComplete(p, setOf(p).set_id);
    p = await freezeSet(p, setOf(p).set_id);
    const dir = tmp();
    const env = await exportProject(p);
    writeFileSync(join(dir, 'ok.json'), JSON.stringify(env));
    writeFileSync(join(dir, 'mh.json'), JSON.stringify(toMovementHealth(p, setOf(p)).document));
    expect(py(join(dir, 'ok.json')).status).toBe(0);
    expect(py(join(dir, 'mh.json')).status).toBe(0);
    const bad = JSON.parse(JSON.stringify(toMovementHealth(p, setOf(p)).document));
    bad.events[0].frame = 65; bad.events[0].type = 'toe_off'; bad.events[0].anatomical_side = 'left';
    bad.events[1].earliest_frame = 999;
    writeFileSync(join(dir, 'mh_bad.json'), JSON.stringify(bad));
    const okOut = py(join(dir, 'mh.json')).stdout;
    expect(okOut).toContain("'completion': 'complete'");
    expect(okOut).toContain("'set_status': 'frozen'");
    const r = py(join(dir, 'mh_bad.json'));
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/don't-care/);
    expect(r.stdout).toMatch(/bracket/);
  });
});

describe('backward compatibility with mas-project/1.0.0', () => {
  it('a set frozen under 1.0.0 (original hash algorithm) still imports and verifies', async () => {
    let p = ev(baseProject(), 'L_IC', 10).project;
    const env: any = JSON.parse(JSON.stringify(await exportProject(p)));
    // turn it into a genuine 1.0.0 document: no 1.1 fields at all
    const proj = env.project;
    proj.schema_version = 'mas-project/1.0.0';
    delete proj.study; delete proj.tasks;
    for (const m of proj.media) { delete m.near_limb_anatomical; delete m.applicability; delete m.study_clip_id; delete m.consent_reference; }
    for (const s of proj.annotation_sets) {
      for (const k of ['analysis_windows', 'unobservable_intervals', 'completion', 'review', 'content_hash_version']) delete s[k];
      for (const a of s.annotations) { a.schema_version = 'mas-annotation/1.0.0'; delete a.earliest_frame; delete a.latest_frame; delete a.flags; }
      // the v0.1.0 algorithm, verbatim
      const anns = s.annotations.map((a: any) => { const { project_id: _p, media_id: _m, set_id: _s, ...rest } = a; return rest; });
      s.status = 'frozen'; s.frozen_at = '2026-12-02T00:00:00Z';
      s.content_sha256 = await sha256Text(canonicalJson({ annotator_id: s.annotator_id, annotated_window: s.annotated_window, notes: s.notes, blinded_to_algorithm_output: s.blinded_to_algorithm_output, annotations: anns }));
    }
    env.provenance.project_content_sha256 = await sha256Text(canonicalJson(proj));
    const text = JSON.stringify(env);
    const { project, warnings } = await importProject(text);
    expect(warnings.join(' ')).toMatch(/upgraded to mas-project\/1.1.0/);
    expect(project.annotation_sets[0].content_hash_version).toBe(1);
    expect(await verifyFrozenSets(project)).toEqual([]);
    const dir = tmp();
    writeFileSync(join(dir, 'v10.json'), text);
    expect(py(join(dir, 'v10.json')).status).toBe(0);
    p = project;
    expect(p.annotation_sets[0].annotations[0].schema_version).toBe('mas-annotation/1.0.0');
  });
});

describe.skipIf(!process.env.MH_LOWERLIMB_SRC)('real Movement Health research code (set MH_LOWERLIMB_SRC)', () => {
  it('exports load with load_annotation_set and pass the X1 annotation checks', async () => {
    let p = annotatedWithStructure();
    p = markComplete(p, setOf(p).set_id);
    p = await freezeSet(p, setOf(p).set_id);
    const dir = tmp();
    writeFileSync(join(dir, 'export.json'), JSON.stringify(await exportProject(p)));
    const mh = toMovementHealth(p, setOf(p));
    writeFileSync(join(dir, mh.fileName), JSON.stringify(mh.document));
    const r = spawnSync('python3', [join(ROOT, 'tools/check_mh_compat.py'), '--lowerlimb-src', process.env.MH_LOWERLIMB_SRC!, '--export', join(dir, 'export.json'), '--synthetic', join(dir, mh.fileName)], { encoding: 'utf8' });
    expect(r.stdout + r.stderr).toMatch(/^OK/m);
    expect(r.stdout).toMatch(/4 events, 2 don't-care, window/);
    expect(r.status).toBe(0);
  });
});
