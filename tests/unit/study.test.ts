import { describe, expect, it } from 'vitest';
import { agreementMarkdown, agreementReport, disagreementsCsv } from '../../src/core/agreementReport';
import { addInterval, addTemporalEvent, addWindow, findSet, freezeSet, markComplete, updateAnnotation } from '../../src/core/project';
import { exportCheck, exportCheckMarkdown, frameMapCsv, frameMapReport } from '../../src/core/reports';
import { applyStudy, applyTasks, parseCsv, parseManifest, parseWorkOrder, taskStatus, tasksFromManifest } from '../../src/core/study';
import type { Project } from '../../src/core/schema';
import { baseProject } from './helpers';

const HEADER = 'clip_id,data_kind,subject_pseudonym,source_subject_code,session_id,pass_index,view,direction,fps_nominal,near_limb_anatomical,mirror_status,mirror_verification,video_path,video_sha256,timestamps_path,timestamp_rule_ok,capture_validator_pass,consent_verified,consent_reference,consent_covers_annotation_research,retention_until,pilot_role,x2_split,exclusion_reason,notes';
const row = (o: Record<string, string>) => {
  const base: Record<string, string> = { clip_id: 'walk01', data_kind: 'participant', subject_pseudonym: 'S001', source_subject_code: '', session_id: 's1', pass_index: '0', view: 'side',
    direction: 'left_to_right', fps_nominal: '60', near_limb_anatomical: 'right', mirror_status: 'confirmed_unmirrored', mirror_verification: 'marker on right ankle',
    video_path: '/private/x.mov', video_sha256: 'a'.repeat(64), timestamps_path: 't.json', timestamp_rule_ok: 'true', capture_validator_pass: 'true', consent_verified: 'true',
    consent_reference: 'IRB-1/form 7', consent_covers_annotation_research: 'true', retention_until: '2030-01-01', pilot_role: 'pilot', x2_split: '', exclusion_reason: '', notes: '' };
  return HEADER.split(',').map((k) => { const v = o[k] ?? base[k]; return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',');
};
const manifest = (...rows: Record<string, string>[]) => [HEADER, ...rows.map(row)].join('\n');

describe('study manifest', () => {
  it('parses quoted CSV', () => {
    expect(parseCsv('a,b\n"x, ""y""",2\r\n')).toEqual([['a', 'b'], ['x, "y"', '2']]);
  });

  it('applies the X1 eligibility gate', async () => {
    const { study, errors } = await parseManifest(manifest(
      {},
      { clip_id: 'c2', video_sha256: 'b'.repeat(64), source_subject_code: 'B901' },
      { clip_id: 'c3', video_sha256: 'c'.repeat(64), consent_verified: 'false' },
      { clip_id: 'c4', video_sha256: 'd'.repeat(64), retention_until: '2020-01-01' },
      { clip_id: 'c5', video_sha256: 'e'.repeat(64), subject_pseudonym: 'Jane', data_kind: 'synthetic_test' },
      { clip_id: 'c6', video_sha256: 'f'.repeat(64), exclusion_reason: 'turned' },
      { clip_id: 'walk01', video_sha256: '0'.repeat(64) },
    ), 'm.csv', { today: '2026-12-03', blockedSubjects: 'b901, B902' });
    expect(errors).toEqual(['duplicate clip_id walk01']);
    expect(study.blocked_subject_codes).toEqual(['B901', 'B902']);
    const r = Object.fromEntries(study.clips.map((c) => [c.clip_id, c.reasons.join(' | ')]));
    expect(r.walk01).toBe('');
    expect(r.c2).toMatch(/B901 is on the study's blocked list/);
    expect(r.c3).toMatch(/consent not verified/);
    expect(r.c4).toMatch(/retention period has ended/);
    expect(r.c5).toMatch(/not a pseudonym.*synthetic_test clip/);
    expect(r.c6).toMatch(/excluded: turned/);
    expect(study.manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
    await expect(parseManifest('clip_id,video_sha256\nx,y', 'bad.csv')).rejects.toThrow(/missing columns/);
  });

  it('links media by hash and blocks unlisted or ineligible media', async () => {
    const { study } = await parseManifest(manifest({ mirror_status: 'confirmed_unmirrored', near_limb_anatomical: 'right' }), 'm.csv', { today: '2026-12-03' });
    const p = applyStudy(baseProject(), study);
    const m = p.media.find((x) => x.media_id === 'med_video')!;
    expect([m.clip_id, m.study_clip_id, m.near_limb_anatomical, m.mirror_status, m.consent_reference]).toEqual(['walk01', 'walk01', 'right', 'confirmed_unmirrored', 'IRB-1/form 7']);
    expect(() => addTemporalEvent(p, { mediaId: 'med_img', annotatorId: 'R1', labelId: 'L_IC', frameIndex: 0 })).toThrow();
    const blocked = { ...p, study: { ...study, clips: study.clips.map((c) => ({ ...c, eligible: false, reasons: ['consent not verified'] })) } };
    expect(() => addTemporalEvent(blocked, { mediaId: 'med_video', annotatorId: 'R1', labelId: 'L_IC', frameIndex: 3 })).toThrow(/not eligible/);
  });
});

describe('work orders and tasks', () => {
  it('imports X1 work orders (single rater and full assignment) and tracks task status', async () => {
    const { study } = await parseManifest(manifest({}), 'm.csv', { today: '2026-12-03' });
    let p: Project = applyStudy(baseProject(), study);
    const wo = { schema: 'x1-assignment/0.1', rater_id: 'R1', training: [], main: [{ clip_id: 'walk01', video_sha256: 'a'.repeat(64), rater_id: 'R1' }],
      repeat: [{ clip_id: 'walk01', video_sha256: 'a'.repeat(64), rater_id: 'R1__repeat' }] };
    const { tasks } = parseWorkOrder(wo);
    expect(tasks.map((t) => [t.annotator_id, t.block, t.clip_id])).toEqual([['R1', 'main', 'walk01'], ['R1__repeat', 'repeat', 'walk01']]);
    const r = applyTasks(p, tasks);
    expect(r.warnings).toEqual([]);
    p = r.project;
    expect(p.annotators.map((a) => a.annotator_id)).toContain('R1__repeat');
    const t = p.tasks.find((x) => x.annotator_id === 'R1')!;
    expect(taskStatus(p, t).state).toBe('not_started');
    p = addWindow(p, 'med_video', 'R1', 0, 200).project;
    p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: 'R1', labelId: 'R_IC', frameIndex: 10 }).project;
    const s = findSet(p, 'med_video', 'R1')!;
    p = updateAnnotation(p, s.set_id, s.annotations[0].annotation_id, { camera_side: 'near', contact_type: 'heel' } as never);
    expect(taskStatus(p, t).state).toBe('in_progress');
    p = markComplete(p, s.set_id);
    expect(taskStatus(p, t).state).toBe('complete');
    p = await freezeSet(p, s.set_id);
    expect(taskStatus(p, t).state).toBe('frozen');
    expect(taskStatus({ ...p, media: p.media.filter((m) => m.media_id !== 'med_video') }, t).state).toBe('media_missing');
    expect(() => parseWorkOrder({ schema: 'other' })).toThrow(/not an X1 work order/);
    const full = parseWorkOrder({ schema: 'x1-assignment/0.1', seed: 7, raters: { R1: wo, R2: { ...wo, main: [{ ...wo.main[0], rater_id: 'R2' }], repeat: [] } } });
    expect(full.tasks.map((x) => x.annotator_id)).toEqual(['R1', 'R1__repeat', 'R2']);
    expect(full.source).toContain('seed=7');
    expect(tasksFromManifest(p, ['R2']).map((x) => x.clip_id)).toEqual(['walk01']);
  });
});

describe('reports', () => {
  it('export check and frame-map report', () => {
    let p = baseProject();
    p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: 'R1', labelId: 'L_IC', frameIndex: 5 }).project;
    const r = exportCheck(p);
    expect(r.summary.sets).toBe(1);
    expect(r.sets[0].issues.some((i) => i.code === 'no_window')).toBe(true);
    expect(r.sets[0].mh_export).toBe('warnings');
    expect(exportCheckMarkdown(r)).toContain('no analysis window');
    const fm = frameMapReport(p, { user_agent: 'test' });
    expect(fm.media[0]).toMatchObject({ frame_count: 240, nominal_fps: 60, frame_accuracy: 'exact_decode' });
    expect(fm.media[0].first_frames_s[1]).toBeCloseTo(1 / 60, 9);
    const csv = frameMapCsv(p).trim().split('\n');
    expect(csv).toHaveLength(241);
    expect(csv[2]).toBe('med_video,walk01,1,4500,90000,0.016667');
  });
});

describe('agreement report', () => {
  function twoRaters(): Project {
    let p: Project = { ...baseProject(), mode: 'review' };
    p = { ...p, media: p.media.map((m) => (m.media_id === 'med_video' ? { ...m, mirror_status: 'confirmed_unmirrored' as const, near_limb_anatomical: 'right' as const } : m)) };
    p = addWindow(p, 'med_video', 'R1', 0, 200).project;
    p = addWindow(p, 'med_video', 'R2', 5, 220).project;
    p = addInterval(p, 'med_video', 'R2', { start_frame: 100, end_frame: 120, reason: 'not_visible', event_types: ['toe_off'], side: 'left', camera_side: null, note: '' }).project;
    const add = (a: string, l: string, f: number) => { p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: a, labelId: l, frameIndex: f }).project; };
    add('R1', 'L_IC', 20); add('R2', 'L_IC', 20);          // exact
    add('R1', 'R_IC', 50); add('R2', 'R_IC', 51);          // one frame
    add('R1', 'L_TO', 60); add('R2', 'L_TO', 63);          // three frames
    add('R1', 'R_TO', 80);                                  // only R1
    add('R1', 'L_TO', 110);                                 // inside R2's unobservable interval -> excluded
    add('R1', 'R_IC', 150); add('R2', 'R_IC', 151);
    add('R1', 'L_IC', 2);                                   // outside the comparison window (R2 starts at 5)
    add('R2', 'R_TO', 170);
    const s2 = findSet(p, 'med_video', 'R2')!;
    const amb = s2.annotations.find((a) => a.label === 'R_TO')!;
    p = updateAnnotation(p, s2.set_id, amb.annotation_id, { confidence: 'ambiguous', notes: 'hidden' });
    add('R1', 'R_TO', 171);                                 // certainty conflict with R2's ambiguous R_TO @170
    return p;
  }

  it('applies windows, exclusions and matching, by label and foot, with an explicit disagreement list', () => {
    const p = twoRaters();
    const A = findSet(p, 'med_video', 'R1')!;
    const B = findSet(p, 'med_video', 'R2')!;
    const r = agreementReport(p, 'med_video', A, B, 6);
    expect(r.comparison_window).toEqual([[5, 200]]);
    expect(r.excluded.map((e) => [e.label, e.frame])).toEqual(expect.arrayContaining([['L_TO', 110], ['L_IC', 2]]));
    expect(r.pairs.map((q) => [q.label, q.d_frames])).toEqual(expect.arrayContaining([['L_IC', 0], ['R_IC', -1], ['L_TO', -3], ['R_IC', -1]]));
    const cats = r.disagreements.map((d) => `${d.category}:${d.label}:${d.frame_a ?? d.frame_b}`);
    expect(cats).toEqual(expect.arrayContaining(['one_frame:R_IC:50', 'two_plus_frames:L_TO:60', 'only_a:R_TO:80', 'certainty_conflict:R_TO:171']));
    const onlyA = r.disagreements.find((d) => d.category === 'only_a')!;
    expect(onlyA.other_status).toBe('not_annotated');                     // R2 not marked complete
    expect((r.by_side as any).left.n_pairs).toBe(2);
    expect((r.by_side as any).right.n_pairs).toBe(2);
    expect((r.by_side as any).right.only_a).toBe(2);                      // R_TO@80 + the scorable side of the conflict
    expect((r.overall as any).all.frames.mae).toBeCloseTo((0 + 1 + 3 + 1) / 4, 9);
    expect((r.by_label as any).R_IC.ms.bias).toBeCloseTo(-16.667, 3);
    expect(r.flags.join(' ')).toMatch(/not marked complete/);
    expect(agreementMarkdown(r)).toContain('No threshold is applied');
    expect(disagreementsCsv(r).trim().split('\n')).toHaveLength(1 + r.disagreements.length);
    const tight = agreementReport(p, 'med_video', A, B, 2);
    expect(tight.disagreements.some((d) => d.category === 'only_a' && d.label === 'L_TO' && d.frame_a === 60)).toBe(true);
  });

  it('reports how much data is excluded (events and frames) and refuses not-applicable media', () => {
    const p = twoRaters();
    const r = agreementReport(p, 'med_video', findSet(p, 'med_video', 'R1')!, findSet(p, 'med_video', 'R2')!, 6);
    const x = r.exclusion_summary;
    expect(x.events.R1).toEqual({ events_total: 8, compared_scorable: 6, ambiguous_not_timed: 0, excluded_outside_comparison_window: 1, excluded_unobservable: 1, excluded_pct: 25 });
    expect(x.events.R2).toEqual({ events_total: 5, compared_scorable: 4, ambiguous_not_timed: 1, excluded_outside_comparison_window: 0, excluded_unobservable: 0, excluded_pct: 0 });
    expect(x.frames).toMatchObject({ video: 240, comparison_window: 196, window_R1: 201, window_R2: 216, dropped_by_intersection_R1: 5, dropped_by_intersection_R2: 20,
      unobservable_any_scope_in_comparison: 21, unobservable_by_label_in_comparison: { L_IC: 0, R_IC: 0, L_TO: 21, R_TO: 0 } });
    expect(agreementMarkdown(r)).toContain('Data excluded from the comparison');
    const na = { ...p, media: p.media.map((m) => (m.media_id === 'med_video' ? { ...m, applicability: { status: 'not_applicable' as const, reason: 'turned', note: '' } } : m)) };
    expect(() => agreementReport(na, 'med_video', findSet(p, 'med_video', 'R1')!, findSet(p, 'med_video', 'R2')!, 6)).toThrow(/not applicable/);
  });

  it('reports no_event for the other annotator only when that set is complete', () => {
    let p = twoRaters();
    const s2 = findSet(p, 'med_video', 'R2')!;
    for (const a of s2.annotations) p = updateAnnotation(p, s2.set_id, a.annotation_id, { camera_side: (a.side === 'right' ? 'near' : 'far') as never, contact_type: (a.annotation_type === 'temporal_event' && a.event_type === 'initial_contact' ? 'heel' : null) as never });
    p = markComplete(p, s2.set_id);
    const r = agreementReport(p, 'med_video', findSet(p, 'med_video', 'R1')!, findSet(p, 'med_video', 'R2')!, 6);
    expect(r.disagreements.find((d) => d.category === 'only_a')!.other_status).toBe('no_event');
  });
});
