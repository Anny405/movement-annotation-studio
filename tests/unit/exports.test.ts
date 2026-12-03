import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Text } from '../../src/core/hash';
import { EVENT_CSV_COLUMNS, MH_EVENT_DEFINITIONS, eventsCsv, exportProject, importProject, spatialCsv, toMovementHealth } from '../../src/core/exports';
import { addSpatial, addTemporalEvent, findSet, freezeSet, updateAnnotation } from '../../src/core/project';
import type { Project } from '../../src/core/schema';
import { ROOT, baseProject } from './helpers';

async function annotated(): Promise<Project> {
  let p = baseProject();
  for (const [l, f] of [['L_IC', 10], ['L_TO', 48], ['R_IC', 43], ['R_TO', 80], ['L_IC', 76]] as const) p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: 'R1', labelId: l, frameIndex: f }).project;
  const s = findSet(p, 'med_video', 'R1')!;
  const far = s.annotations.find((a) => a.annotation_type === 'temporal_event' && a.label === 'R_TO')!;
  p = updateAnnotation(p, s.set_id, far.annotation_id, { camera_side: 'far', visibility: 'partially_occluded', confidence: 'plus_minus_1_frame', notes: 'toe hidden, "partly"; ok' });
  p = addSpatial(p, { mediaId: 'med_video', annotatorId: 'R1', labelId: 'medial_arch_region', geometry: 'polygon', coordinates: [[100.123, 200.5], [150, 210], [130.75, 260.001]], frameIndex: 77 }).project;
  p = addSpatial(p, { mediaId: 'med_img', annotatorId: 'R1', labelId: 'heel', geometry: 'point', coordinates: [[0.5, 479.5]], frameIndex: null }).project;
  p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: 'R2', labelId: 'L_IC', frameIndex: 11 }).project;
  return freezeSet(p, findSet(p, 'med_video', 'R2')!.set_id);
}

const tmp = () => mkdtempSync(join(tmpdir(), 'mas-'));
const py = (args: string[]) => spawnSync('python3', [join(ROOT, 'tools/validate_export.py'), ...args], { encoding: 'utf8' });

describe('project export / import', () => {
  it('round-trips without losing annotations or coordinates', async () => {
    const p = await annotated();
    const env = await exportProject(p);
    expect(env.provenance.includes_media_bytes).toBe(false);
    const text = JSON.stringify(env);
    const { project, warnings } = await importProject(text);
    expect(warnings).toEqual([]);
    expect(project).toEqual(p);
    const again = await importProject(JSON.stringify(await exportProject(project)));
    expect(canonicalJson(again.project)).toBe(canonicalJson(p));        // repeated round trips are stable
  });

  it('refuses tampered frozen sets, unknown versions and inconsistent data', async () => {
    const env = await exportProject(await annotated());
    const t1 = JSON.parse(JSON.stringify(env));
    t1.project.annotation_sets.find((s: { status: string }) => s.status === 'frozen').annotations[0].frame_index = 12;
    await expect(importProject(JSON.stringify(t1))).rejects.toThrow(/integrity/);
    await expect(importProject(JSON.stringify({ ...env, export_schema: 'mas-export/2.0.0' }))).rejects.toThrow(/unsupported/);
    const t3 = JSON.parse(JSON.stringify(env));
    t3.project.annotation_sets[0].annotations[0].frame_index = 9999;
    await expect(importProject(JSON.stringify(t3))).rejects.toThrow(/outside/);
    await expect(importProject('{not json')).rejects.toThrow(/JSON/);
    const t4 = JSON.parse(JSON.stringify(env));
    t4.project.name = 'renamed by hand';
    expect((await importProject(JSON.stringify(t4))).warnings[0]).toMatch(/hash differs/);
  });
});

describe('CSV', () => {
  it('events and spatial CSV with escaping', async () => {
    const p = await annotated();
    const ev = eventsCsv(p).trim().split('\n');
    expect(ev[0]).toBe(EVENT_CSV_COLUMNS.join(','));
    expect(ev).toHaveLength(1 + 6);
    expect(eventsCsv(p)).toContain('"toe hidden, ""partly""; ok"');
    const sp = spatialCsv(p).trim().split('\n');
    expect(sp).toHaveLength(3);
    expect(sp[1]).toContain('"[[100.123,200.5],[150,210],[130.75,260.001]]"');
  });
});

describe('Movement Health adapter', () => {
  it('maps to lowerlimb-gait-annotation/0.1.0 with verbatim definitions and safe sides', async () => {
    let p = await annotated();
    const s = findSet(p, 'med_video', 'R1')!;
    const unverified = toMovementHealth(p, s);
    const d = unverified.document as any;
    expect(d.schema_version).toBe('lowerlimb-gait-annotation/0.1.0');
    expect(d.event_definitions).toEqual(MH_EVENT_DEFINITIONS);
    expect(d.video_sha256).toBe('a'.repeat(64));
    expect(d.events).toHaveLength(1);                         // only the far R_TO has a verifiable side (camera side)
    expect(d.events[0]).toMatchObject({ type: 'toe_off', frame: 80, anatomical_side: null, camera_side: 'far', certainty: 'plus_minus_1_frame', flags: ['partially_occluded'] });
    expect(d.events[0].t_s).toBeUndefined();
    expect(unverified.warnings.join(' ')).toMatch(/mirror status unverified/);
    p = { ...p, media: p.media.map((m) => (m.media_id === 'med_video' ? { ...m, mirror_status: 'confirmed_unmirrored' as const } : m)) };
    const v = toMovementHealth(p, findSet(p, 'med_video', 'R1')!, { includeTimestamps: true }).document as any;
    expect(v.events.map((e: any) => [e.type, e.frame, e.anatomical_side])).toEqual([
      ['initial_contact', 10, 'left'], ['initial_contact', 43, 'right'], ['toe_off', 48, 'left'], ['initial_contact', 76, 'left'], ['toe_off', 80, 'right']]);
    expect(v.events[0].t_s).toBe(0.1667);
    expect(v.annotated_window_frames).toEqual([0, 239]);
    expect(v.events.every((e: any) => !('label_side' in e))).toBe(true);
  });
});

describe('Python validator (cross-language)', () => {
  it('canonical JSON hashes agree between TypeScript and Python', async () => {
    const dir = tmp();
    const tricky = { b: [1, 1.5, 0.1, 1e-7, 0.000001, 123456789012345680000, 1e21, -0.0, 2.5e-10, 1 / 3], a: 'ünï "q"\n', c: null, d: { z: true, y: false } };
    writeFileSync(join(dir, 't.json'), JSON.stringify(tricky));
    const out = execFileSync('python3', [join(ROOT, 'tools/validate_export.py'), '--canonical-hash', join(dir, 't.json')], { encoding: 'utf8' }).trim();
    expect(out).toBe(await sha256Text(canonicalJson(JSON.parse(JSON.stringify(tricky)))));
  });

  it('accepts valid exports (incl. frozen-set hashes) and rejects tampered ones', async () => {
    const dir = tmp();
    const p = await annotated();
    const env = await exportProject(p);
    writeFileSync(join(dir, 'ok.json'), JSON.stringify(env));
    const ok = py([join(dir, 'ok.json')]);
    expect(ok.stdout).toMatch(/^OK/);
    expect(ok.status).toBe(0);
    const bad = JSON.parse(JSON.stringify(env));
    bad.project.annotation_sets.find((s: any) => s.status === 'frozen').annotations[0].notes = 'edited';
    bad.project.annotation_sets[0].annotations[0].timestamp_s = 9;
    writeFileSync(join(dir, 'bad.json'), JSON.stringify(bad));
    const r = py([join(dir, 'bad.json')]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/frozen content hash mismatch/);
    expect(r.stdout).toMatch(/timestamp/);
    const mh = toMovementHealth({ ...p, media: p.media.map((m) => ({ ...m, mirror_status: 'confirmed_unmirrored' as const })) }, findSet(p, 'med_video', 'R1')!);
    writeFileSync(join(dir, 'mh.json'), JSON.stringify(mh.document));
    expect(py([join(dir, 'mh.json')]).status).toBe(0);
  });
});
