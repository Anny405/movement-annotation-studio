/**
 * Builds public/samples/sample-project.mas-export.json: the synthetic sample video's real frame map
 * (from its container) plus a few DEMO annotations (illustrative, not ground truth).
 *   npx vite-node scripts/make_sample_project.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { demux } from '../src/media/demux';
import { timingStats } from '../src/core/frameMap';
import { sha256Blob } from '../src/core/hash';
import { addMedia, addSpatial, addTemporalEvent, addWindow, createProject, findSet, markComplete, updateAnnotation } from '../src/core/project';
import { exportProject } from '../src/core/exports';
import type { MediaRecord, Project } from '../src/core/schema';

const file = 'public/samples/walking_synthetic_60fps_h264.mp4';
const blob = new Blob([readFileSync(file)]);
const d = await demux(blob);
const fm = d.frameMap;
const ts = timingStats(fm.ptsTicks, d.timescale);
const at = '2026-12-02T12:00:00.000Z';
const media: MediaRecord = {
  media_id: 'med_sample_walk', kind: 'video', clip_id: 'walking_synthetic_60fps_h264', file_name: 'walking_synthetic_60fps_h264.mp4',
  mime: 'video/mp4', byte_size: blob.size, sha256: await sha256Blob(blob), width: d.codedWidth, height: d.codedHeight,
  mirror_status: 'confirmed_unmirrored', mirror_verification: 'synthetic drawing: the blue leg is the near (right) leg by construction',
  conversion: null, imported_at: at, warnings: [], near_limb_anatomical: 'right',
  applicability: { status: 'applicable', reason: '', note: '' }, study_clip_id: null, consent_reference: 'synthetic sample (no person)',
  video: {
    container: d.container, codec: d.codec, timescale: d.timescale, frame_count: fm.ptsTicks.length, pts_ticks: fm.ptsTicks,
    first_pts_ticks: fm.firstPtsTicks, timestamp_origin: 'first_presented_frame', duration_s: ts.durationS, nominal_fps: ts.nominalFps,
    variable_frame_rate: ts.variableFrameRate, frame_interval_ms: ts.intervalMs, edit_list: d.editList, excluded_samples: fm.excludedSamples,
    frame_timing_source: 'container_sample_table', frame_accuracy: 'exact_decode', decoder: `WebCodecs VideoDecoder (${d.codec})`,
  },
};
let p: Project = { ...createProject('Sample project (synthetic, demo annotations)', [{ annotator_id: 'demo', display_name: 'Demo annotator', role: 'annotator' }], at), project_id: 'prj_sample_synthetic' };
p = addMedia(p, media);
p = addWindow(p, media.media_id, 'demo', 5, 100, 'demo window').project;
for (const [label, frame] of [['R_IC', 14], ['L_TO', 22], ['R_TO', 52], ['L_IC', 47], ['R_IC', 80]] as const) {
  p = addTemporalEvent(p, { mediaId: media.media_id, annotatorId: 'demo', labelId: label, frameIndex: frame }).project;
}
const set = findSet(p, media.media_id, 'demo')!;
for (const a of set.annotations) {
  const near = a.side === 'right';
  p = updateAnnotation(p, set.set_id, a.annotation_id, { camera_side: near ? 'near' : 'far', notes: 'DEMO annotation for the synthetic sample; not ground truth' });
}
p = addSpatial(p, { mediaId: media.media_id, annotatorId: 'demo', labelId: 'foot_outline', geometry: 'polyline', coordinates: [[150, 300], [170, 296], [190, 298]], frameIndex: 14 }).project;
{
  const s2 = findSet(p, media.media_id, 'demo')!;
  for (const a of s2.annotations) if (a.annotation_type === 'temporal_event' && a.event_type === 'initial_contact') p = updateAnnotation(p, s2.set_id, a.annotation_id, { contact_type: 'heel' } as never);
  p = markComplete(p, s2.set_id);
}
const env = await exportProject({ ...p, log: [{ at, action: 'create_sample', detail: 'scripts/make_sample_project.ts' }] });
writeFileSync('public/samples/sample-project.mas-export.json', JSON.stringify({ ...env, exported_at: at }, null, 1));
console.log('written public/samples/sample-project.mas-export.json');
