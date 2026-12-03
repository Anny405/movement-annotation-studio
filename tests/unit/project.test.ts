import { describe, expect, it } from 'vitest';
import {
  BlindingError, FrozenSetError, addSpatial, addTemporalEvent, deleteAnnotation, findSet, freezeSet, makeBlindedPackage,
  mergeForReview, updateAnnotation, verifyFrozenSets,
} from '../../src/core/project';
import { History } from '../../src/core/history';
import type { Project, TemporalAnnotation } from '../../src/core/schema';
import { baseProject } from './helpers';

const ev = (p: Project, labelId: string, frameIndex: number, annotatorId = 'R1', override = false) =>
  addTemporalEvent(p, { mediaId: 'med_video', annotatorId, labelId, frameIndex, override });

describe('temporal events', () => {
  it('creates an event at the current frame with container timing', () => {
    const r = ev(baseProject(), 'L_IC', 30);
    const a = r.annotation!;
    expect(a.frame_index).toBe(30);
    expect(a.pts_ticks).toBe(3000 + 45000);
    expect(a.timestamp_s).toBeCloseTo(0.5, 12);
    expect(a.event_type).toBe('initial_contact');
    expect(a.side).toBe('left');
    expect(a.frame_accuracy).toBe('exact_decode');
    expect(findSet(r.project, 'med_video', 'R1')!.annotations).toHaveLength(1);
  });

  it('refuses an exact duplicate unless overridden, and reports nearby events', () => {
    let p = ev(baseProject(), 'R_TO', 50).project;
    const dup = ev(p, 'R_TO', 50);
    expect(dup.duplicate).toBeDefined();
    expect(dup.annotation).toBeUndefined();
    expect(dup.project).toBe(p);
    const forced = ev(p, 'R_TO', 50, 'R1', true);
    expect(forced.annotation!.duplicate_override).toBe(true);
    p = forced.project;
    const near = ev(p, 'R_TO', 52);
    expect(near.nearby.map((e) => e.frame_index)).toEqual([50, 50]);
    expect(ev(p, 'L_TO', 50).duplicate).toBeUndefined();          // other label: not a duplicate
  });

  it('frame edits recompute the timestamp; out-of-range frames are refused', () => {
    const r = ev(baseProject(), 'L_IC', 10);
    const s = findSet(r.project, 'med_video', 'R1')!;
    const p2 = updateAnnotation(r.project, s.set_id, r.annotation!.annotation_id, { frame_index: 120 });
    const a = findSet(p2, 'med_video', 'R1')!.annotations[0] as TemporalAnnotation;
    expect(a.timestamp_s).toBeCloseTo(2, 12);
    expect(a.pts_ticks).toBe(3000 + 180000);
    expect(() => updateAnnotation(r.project, s.set_id, r.annotation!.annotation_id, { frame_index: 240 })).toThrow(/outside/);
    expect(() => ev(baseProject(), 'L_IC', -1)).toThrow();
    expect(() => updateAnnotation(r.project, s.set_id, r.annotation!.annotation_id, { timestamp_s: 3 } as never)).toThrow(/not editable/);
  });

  it('label change updates event type and side', () => {
    const r = ev(baseProject(), 'L_IC', 10);
    const s = findSet(r.project, 'med_video', 'R1')!;
    const p2 = updateAnnotation(r.project, s.set_id, r.annotation!.annotation_id, { label: 'R_TO' });
    const a = findSet(p2, 'med_video', 'R1')!.annotations[0] as TemporalAnnotation;
    expect([a.event_type, a.side]).toEqual(['toe_off', 'right']);
    expect(() => updateAnnotation(r.project, s.set_id, r.annotation!.annotation_id, { label: 'heel' })).toThrow(/mismatch/);
  });

  it('inputs are never mutated; undo/redo restores snapshots', () => {
    const p0 = baseProject();
    const frozenCopy = JSON.stringify(p0);
    const h = new History<Project>();
    const p1 = ev(p0, 'L_IC', 5).project;
    h.push(p0);
    const p2 = ev(p1, 'R_IC', 35).project;
    h.push(p1);
    expect(JSON.stringify(p0)).toBe(frozenCopy);
    expect(h.undo(p2)).toBe(p1);
    expect(h.undo(p1)).toBe(p0);
    expect(h.undo(p0)).toBeUndefined();
    expect(h.redo(p0)).toBe(p1);
    h.push(p1);
    expect(h.canRedo).toBe(false);
  });
});

describe('spatial annotations', () => {
  it('stores source-pixel coordinates with the frame index (video) or none (image)', () => {
    const poly: [number, number][] = [[100.5, 200.25], [150, 210], [130.125, 260]];
    const r = addSpatial(baseProject(), { mediaId: 'med_video', annotatorId: 'R1', labelId: 'medial_arch_region', geometry: 'polygon', coordinates: poly, frameIndex: 77 });
    expect(r.annotation.coordinates).toEqual(poly);
    expect(r.annotation.frame_index).toBe(77);
    expect(r.annotation.coordinate_space).toBe('source_pixels_v1');
    expect(r.annotation.structure_basis).toBe('visible_surface');
    const img = addSpatial(baseProject(), { mediaId: 'med_img', annotatorId: 'R1', labelId: 'heel', geometry: 'point', coordinates: [[719.9, 0]], frameIndex: 5 });
    expect(img.annotation.frame_index).toBeNull();
    expect(img.annotation.frame_accuracy).toBe('not_applicable');
  });
  it('validates geometry and bounds', () => {
    const p = baseProject();
    const add = (geometry: 'point' | 'polyline' | 'polygon' | 'bbox', coordinates: [number, number][], mediaId = 'med_img') =>
      addSpatial(p, { mediaId, annotatorId: 'R1', labelId: 'foot_outline', geometry, coordinates, frameIndex: 0 });
    expect(() => add('polygon', [[0, 0], [1, 1]])).toThrow(/needs/);
    expect(() => add('bbox', [[0, 0]])).toThrow(/needs/);
    expect(() => add('point', [[721, 10]])).toThrow(/outside/);
    expect(() => add('polyline', [[0, 0], [Number.NaN, 1]])).toThrow();
    expect(() => addSpatial(p, { mediaId: 'med_video', annotatorId: 'R1', labelId: 'heel', geometry: 'point', coordinates: [[1, 1]], frameIndex: null })).toThrow(/frame index/);
    expect(() => addSpatial(p, { mediaId: 'med_img', annotatorId: 'R1', labelId: 'L_IC', geometry: 'point', coordinates: [[1, 1]], frameIndex: null })).toThrow(/spatial label/);
  });
});

describe('freezing, blinding and review', () => {
  it('a frozen set is read-only and tamper-evident', async () => {
    let p = ev(baseProject(), 'L_IC', 10).project;
    const s = findSet(p, 'med_video', 'R1')!;
    p = await freezeSet(p, s.set_id);
    const fs = findSet(p, 'med_video', 'R1')!;
    expect(fs.status).toBe('frozen');
    expect(fs.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(() => ev(p, 'R_IC', 20)).toThrow(FrozenSetError);
    expect(() => deleteAnnotation(p, fs.set_id, fs.annotations[0].annotation_id)).toThrow(FrozenSetError);
    expect(await verifyFrozenSets(p)).toEqual([]);
    const tampered: Project = JSON.parse(JSON.stringify(p));
    (tampered.annotation_sets[0].annotations[0] as TemporalAnnotation).frame_index = 11;
    expect((await verifyFrozenSets(tampered))[0]).toMatch(/changed after freezing/);
  });

  it('blinded packages contain only one annotator; merging is refused inside them', async () => {
    let p = ev(baseProject(), 'L_IC', 10, 'R1').project;
    p = ev(p, 'L_IC', 12, 'R2').project;
    const pkg = makeBlindedPackage(p, 'R2');
    expect(pkg.mode).toBe('blinded_annotator');
    expect(pkg.annotators.map((a) => a.annotator_id)).toEqual(['R2']);
    expect(pkg.annotation_sets.every((s) => s.annotator_id === 'R2')).toBe(true);
    expect(JSON.stringify(pkg)).not.toContain('"annotator_id":"R1"');
    expect(() => ev(pkg, 'L_IC', 3, 'R1')).toThrow();
    await expect(mergeForReview(pkg, p)).rejects.toThrow(BlindingError);
  });

  it('review merge imports returned frozen packages by media hash', async () => {
    const study = baseProject();
    const pa = await freezeSet(ev(makeBlindedPackage(study, 'R1'), 'L_IC', 10, 'R1').project, 'x').catch(() => null);
    expect(pa).toBeNull();                                    // unknown set id
    let a = ev(makeBlindedPackage(study, 'R1'), 'L_IC', 10, 'R1').project;
    a = await freezeSet(a, findSet(a, 'med_video', 'R1')!.set_id);
    let b = ev(makeBlindedPackage(study, 'R2'), 'L_IC', 11, 'R2').project;
    b = await freezeSet(b, findSet(b, 'med_video', 'R2')!.set_id);
    const review = { ...study, media: study.media.map((m) => ({ ...m, media_id: `${m.media_id}_rev` })) };
    const r1 = await mergeForReview(review, a);
    const r2 = await mergeForReview(r1.project, b);
    expect(r2.project.mode).toBe('review');
    expect(r2.project.annotation_sets).toHaveLength(2);
    expect(await verifyFrozenSets(r2.project)).toEqual([]);   // remapped media ids keep the hash valid
    const again = await mergeForReview(r2.project, a);
    expect(again.report.join(' ')).toMatch(/already present/);
  });
});
