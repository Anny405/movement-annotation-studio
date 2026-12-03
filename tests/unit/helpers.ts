import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addMedia, createProject } from '../../src/core/project';
import type { MediaRecord, Project } from '../../src/core/schema';

export const ROOT = resolve(__dirname, '../..');
export const fixture = (rel: string) => resolve(ROOT, rel);
export const fileBlob = (rel: string) => new Blob([readFileSync(fixture(rel))]);
export const ffprobe = (rel: string) => JSON.parse(readFileSync(fixture(`${rel}.ffprobe.json`), 'utf8'));

export function videoMedia(n = 240, fps = 60, over: Partial<MediaRecord> = {}): MediaRecord {
  const ticks = Array.from({ length: n }, (_, k) => 3000 + Math.round((k * 90000) / fps));
  return {
    media_id: 'med_video', kind: 'video', clip_id: 'walk01', file_name: 'walk01.mp4', mime: 'video/mp4', byte_size: 1234,
    sha256: 'a'.repeat(64), width: 640, height: 360, mirror_status: 'unknown', mirror_verification: '', conversion: null,
    imported_at: '2026-12-02T00:00:00.000Z', warnings: [], near_limb_anatomical: null,
    applicability: { status: 'applicable', reason: '', note: '' }, study_clip_id: null, consent_reference: '',
    video: {
      container: 'iso-bmff', codec: 'avc1.64001f', timescale: 90000, frame_count: n, pts_ticks: ticks, first_pts_ticks: ticks[0],
      timestamp_origin: 'first_presented_frame', duration_s: n / fps, nominal_fps: fps, variable_frame_rate: false,
      frame_interval_ms: { min: 16.667, median: 16.667, max: 16.667 }, edit_list: [], excluded_samples: 0,
      frame_timing_source: 'container_sample_table', frame_accuracy: 'exact_decode', decoder: 'test',
    },
    ...over,
  };
}

export function imageMedia(): MediaRecord {
  return { ...videoMedia(), media_id: 'med_img', kind: 'image', clip_id: 'foot', file_name: 'foot.png', mime: 'image/png',
    sha256: 'b'.repeat(64), width: 720, height: 480, video: null };
}

export function baseProject(): Project {
  let p = createProject('test', [{ annotator_id: 'R1', display_name: '', role: 'annotator' }, { annotator_id: 'R2', display_name: '', role: 'annotator' }]);
  p = addMedia(p, videoMedia());
  p = addMedia(p, imageMedia());
  return p;
}
