/**
 * Import a local file: hash it, probe it, build the MediaRecord and choose a FrameSource.
 * Video path: ISO-BMFF demux -> WebCodecs (exact frame decoding). If demuxing or decoding is not possible,
 * fall back to HTMLVideoElement with an explicit "approximate" status and a remux instruction.
 */
import { sha256Blob } from '../core/hash';
import { newId, nowIso } from '../core/project';
import { timingStats } from '../core/frameMap';
import type { MediaRecord } from '../core/schema';
import { demux, DemuxError, type DemuxResult } from './demux';
import { HtmlVideoFrameSource, ImageFrameSource, WebCodecsFrameSource, webCodecsSupports, type FrameSource } from './frameSource';

export const REMUX_HINT =
  'Create a frame-indexable copy WITHOUT re-encoding and keep the original: ffmpeg -i input.ext -map 0:v:0 -c copy -movflags +faststart output.mp4 (see docs/MEDIA_PREPROCESSING.md). Frame times are preserved by stream copy.';

export const clipIdFromName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 80) || 'clip';

const IMAGE_TYPES = /^image\/(png|jpeg|webp|bmp|gif)$/;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;

export function mediaKind(file: File): 'video' | 'image' | null {
  if (IMAGE_TYPES.test(file.type) || /\.(png|jpe?g|webp|bmp)$/i.test(file.name)) return 'image';
  if (file.type.startsWith('video/') || VIDEO_EXT.test(file.name)) return 'video';
  return null;
}

export interface OpenedMedia {
  record: MediaRecord;
  source: FrameSource;
  demux?: DemuxResult;
}

export async function importFile(file: File, onProgress?: (msg: string) => void): Promise<OpenedMedia> {
  const kind = mediaKind(file);
  if (!kind) throw new Error(`${file.name}: unsupported file type (${file.type || 'unknown'})`);
  onProgress?.(`Hashing ${file.name}…`);
  const sha256 = await sha256Blob(file);
  const base = {
    media_id: newId('med'), clip_id: clipIdFromName(file.name), file_name: file.name, mime: file.type || 'application/octet-stream',
    byte_size: file.size, sha256, mirror_status: 'unknown' as const, mirror_verification: '', conversion: null, imported_at: nowIso(),
    near_limb_anatomical: null, applicability: { status: 'applicable' as const, reason: '', note: '' }, study_clip_id: null, consent_reference: '',
  };
  if (kind === 'image') {
    const src = await ImageFrameSource.open(file).catch(() => { throw new Error(`${file.name}: the image could not be decoded (corrupted or unsupported)`); });
    return { record: { ...base, kind: 'image', width: src.width, height: src.height, video: null, warnings: [] }, source: src };
  }
  onProgress?.(`Reading the container of ${file.name}…`);
  return openVideo(file, base, onProgress);
}

export async function openVideo(blob: Blob, base: Omit<MediaRecord, 'kind' | 'width' | 'height' | 'video' | 'warnings'>, onProgress?: (m: string) => void): Promise<OpenedMedia> {
  const warnings: string[] = [];
  let d: DemuxResult | null = null;
  try {
    d = await demux(blob);
  } catch (e) {
    warnings.push(`${e instanceof DemuxError ? e.message : String(e)}. ${REMUX_HINT}`);
  }
  if (d) {
    const sup = await webCodecsSupports(d);
    const fm = d.frameMap;
    const lastDur = d.samples[fm.decodeIndex[fm.decodeIndex.length - 1]]?.duration ?? 0;
    const ts = timingStats(fm.ptsTicks, d.timescale, lastDur);
    warnings.push(...fm.warnings);
    if (d.rotationDeg) warnings.push(`container rotation ${d.rotationDeg}°: frames are shown upright and coordinates refer to the upright frame`);
    if (sup.supported) {
      onProgress?.('Checking the first frame…');
      const src = new WebCodecsFrameSource(blob, d);
      try {
        await src.getFrame(0);
      } catch (e) {
        src.dispose();
        warnings.push(`WebCodecs could not decode frame 0 (${(e as Error).message}); using approximate playback`);
        return fallback(blob, base, warnings, d, ts.nominalFps);
      }
      return {
        record: {
          ...base, kind: 'video', width: src.width, height: src.height, warnings,
          video: {
            container: d.container, codec: d.codec, timescale: d.timescale, frame_count: fm.ptsTicks.length, pts_ticks: fm.ptsTicks,
            first_pts_ticks: fm.firstPtsTicks, timestamp_origin: 'first_presented_frame', duration_s: ts.durationS, nominal_fps: ts.nominalFps,
            variable_frame_rate: ts.variableFrameRate, frame_interval_ms: ts.intervalMs, edit_list: d.editList,
            excluded_samples: fm.excludedSamples, frame_timing_source: 'container_sample_table', frame_accuracy: 'exact_decode',
            decoder: `WebCodecs VideoDecoder (${d.codec})`,
          },
        },
        source: src, demux: d,
      };
    }
    warnings.push(`${sup.reason}. ${REMUX_HINT}`);
    return fallback(blob, base, warnings, d, ts.nominalFps);
  }
  return fallback(blob, base, warnings, null, 0);
}

async function fallback(blob: Blob, base: Omit<MediaRecord, 'kind' | 'width' | 'height' | 'video' | 'warnings'>, warnings: string[], d: DemuxResult | null, fps: number): Promise<OpenedMedia> {
  const assumed = fps > 0 ? fps : 30;
  let src: HtmlVideoFrameSource;
  try {
    src = await HtmlVideoFrameSource.open(blob, assumed);
  } catch {
    throw new Error(`${base.file_name}: this browser cannot decode the video. ${REMUX_HINT}`);
  }
  warnings.push(
    `APPROXIMATE FRAME ACCESS: the browser's <video> element chooses which frame is shown; frame indices assume ${assumed} fps${fps ? ' (from the container)' : ' (assumed; no container timing)'} and are not verified.`,
  );
  const n = d ? d.frameMap.ptsTicks.length : src.frameCount;
  const ticks = d ? d.frameMap.ptsTicks : Array.from({ length: n }, (_, k) => Math.round((k * 90000) / assumed));
  return {
    record: {
      ...base, kind: 'video', width: src.width, height: src.height, warnings,
      video: {
        container: d?.container ?? 'unknown', codec: d?.codec ?? 'unknown', timescale: d?.timescale ?? 90000, frame_count: n,
        pts_ticks: ticks, first_pts_ticks: ticks[0] ?? 0, timestamp_origin: 'first_presented_frame',
        duration_s: n / assumed, nominal_fps: assumed, variable_frame_rate: false, frame_interval_ms: null,
        edit_list: d?.editList ?? [], excluded_samples: d?.frameMap.excludedSamples ?? 0,
        frame_timing_source: d ? 'container_sample_table' : 'html_video_estimate', frame_accuracy: 'approximate',
        decoder: 'HTMLVideoElement (approximate)',
      },
    },
    source: src,
  };
}

/** Re-open a stored blob for an existing MediaRecord (after reload), checking identity. */
export async function reopen(record: MediaRecord, blob: Blob): Promise<FrameSource> {
  if (record.kind === 'image') return ImageFrameSource.open(blob);
  const o = await openVideo(blob, {
    media_id: record.media_id, clip_id: record.clip_id, file_name: record.file_name, mime: record.mime, byte_size: record.byte_size,
    sha256: record.sha256, mirror_status: record.mirror_status, mirror_verification: record.mirror_verification,
    conversion: record.conversion, imported_at: record.imported_at, near_limb_anatomical: record.near_limb_anatomical,
    applicability: record.applicability, study_clip_id: record.study_clip_id, consent_reference: record.consent_reference,
  });
  const v = record.video!;
  const nv = o.record.video!;
  if (nv.frame_count !== v.frame_count || nv.pts_ticks.some((t, i) => t !== v.pts_ticks[i]))
    throw new Error(`${record.file_name}: the frame map differs from the one stored in the project`);
  return o.source;
}
