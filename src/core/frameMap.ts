/**
 * Frame index <-> presentation timestamp mapping from a container sample table.
 *
 * Input: samples in DECODE order with composition time (cts), decode time (dts), sync flag, and the
 * track timescale; optionally the edit list (single-entry edit lists are applied; others are flagged).
 * Output: frames in PRESENTATION order (sorted by cts), each with its decode-order sample index, so a
 * decoder can be fed from the preceding sync sample.
 *
 * Edit list: for one entry with media_time >= 0, samples whose cts lies outside
 * [media_time, media_time + segment_duration * timescale / movie_timescale) are not presented by
 * players (and not by FFmpeg/OpenCV), so they are excluded from frame indexing (counted).
 */

export interface SampleInfo {
  /** decode-order index in the track */
  index: number;
  cts: number;
  dts: number;
  duration: number;
  is_sync: boolean;
}

export interface EditEntry {
  segment_duration: number; // movie timescale
  media_time: number; // media timescale, -1 = empty edit
  media_rate: number;
}

export interface FrameMap {
  timescale: number;
  /** per presentation frame: raw cts (ticks) */
  ptsTicks: number[];
  /** per presentation frame: seconds from the first presented frame */
  timestampsS: number[];
  /** per presentation frame: decode-order sample index */
  decodeIndex: number[];
  /** per presentation frame: decode index of the nearest preceding (or equal) sync sample */
  syncDecodeIndex: number[];
  firstPtsTicks: number;
  excludedSamples: number;
  warnings: string[];
}

export function buildFrameMap(
  samples: SampleInfo[],
  timescale: number,
  editList: EditEntry[] = [],
  movieTimescale = timescale,
): FrameMap {
  if (!(timescale > 0)) throw new Error('timescale must be positive');
  const warnings: string[] = [];
  let kept = samples;
  const real = editList.filter((e) => e.media_time >= 0);
  if (editList.length > 1 || editList.some((e) => e.media_time < 0)) {
    warnings.push(
      `complex edit list (${editList.length} entries; empty edits=${editList.some((e) => e.media_time < 0)}): only the first media segment is applied; verify frame indexing against ffprobe`,
    );
  }
  if (real.length >= 1) {
    const e = real[0];
    if (e.media_rate !== 1) warnings.push(`edit list media_rate ${e.media_rate} != 1 (not supported; ignored)`);
    const start = e.media_time;
    const end = e.segment_duration > 0 ? start + (e.segment_duration * timescale) / movieTimescale : Infinity;
    kept = samples.filter((s) => s.cts >= start && s.cts < end - 1e-9);
  }
  const excludedSamples = samples.length - kept.length;
  if (excludedSamples > 0) warnings.push(`${excludedSamples} sample(s) outside the edit-list segment are not presented and not indexed`);

  // sync sample lookup in decode order
  const byDecode = [...samples].sort((a, b) => a.index - b.index);
  const lastSyncAtOrBefore = new Map<number, number>();
  let lastSync = -1;
  for (const s of byDecode) {
    if (s.is_sync) lastSync = s.index;
    lastSyncAtOrBefore.set(s.index, lastSync);
  }
  const frames = [...kept].sort((a, b) => a.cts - b.cts || a.index - b.index);
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].cts === frames[i - 1].cts) warnings.push(`duplicate presentation time ${frames[i].cts} at frames ${i - 1} and ${i}`);
  }
  const first = frames.length ? frames[0].cts : 0;
  const syncDecodeIndex = frames.map((f) => lastSyncAtOrBefore.get(f.index) ?? -1);
  if (syncDecodeIndex.some((x) => x < 0)) warnings.push('some frames have no preceding sync sample: not decodable from the start');
  return {
    timescale,
    ptsTicks: frames.map((f) => f.cts),
    timestampsS: frames.map((f) => (f.cts - first) / timescale),
    decodeIndex: frames.map((f) => f.index),
    syncDecodeIndex,
    firstPtsTicks: first,
    excludedSamples,
    warnings,
  };
}

export function frameCount(m: { ptsTicks: number[] }): number {
  return m.ptsTicks.length;
}

/** Clamp to [0, count-1]; throws for empty maps. */
export function clampFrame(k: number, count: number): number {
  if (count <= 0) throw new Error('no frames');
  if (!Number.isFinite(k)) return 0;
  return Math.min(count - 1, Math.max(0, Math.trunc(k)));
}

/**
 * The frame being presented at time t (seconds from the first frame): the last frame whose timestamp
 * is <= t (+ half a tick tolerance). t before frame 0 -> 0; t after the last -> last.
 */
export function frameAtTime(timestampsS: number[], t: number, timescale = 90000): number {
  const n = timestampsS.length;
  if (n === 0) throw new Error('no frames');
  const eps = 0.5 / timescale;
  let lo = 0;
  let hi = n - 1;
  if (t <= timestampsS[0] + eps) return 0;
  if (t >= timestampsS[n - 1] - eps) return n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timestampsS[mid] <= t + eps) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface TimingStats {
  durationS: number;
  nominalFps: number;
  variableFrameRate: boolean;
  intervalMs: { min: number; median: number; max: number } | null;
}

/** Frame intervals; VFR if any interval deviates from the median by more than 1 tick + 0.5%. */
export function timingStats(ptsTicks: number[], timescale: number, lastDurationTicks = 0): TimingStats {
  const n = ptsTicks.length;
  if (n < 2) return { durationS: n ? lastDurationTicks / timescale : 0, nominalFps: 0, variableFrameRate: false, intervalMs: null };
  const d = ptsTicks.slice(1).map((p, i) => p - ptsTicks[i]);
  const sorted = [...d].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const tol = 1 + 0.005 * med;
  const vfr = d.some((x) => Math.abs(x - med) > tol);
  const ms = (x: number) => Math.round((1e6 * x) / timescale) / 1000;
  return {
    durationS: (ptsTicks[n - 1] - ptsTicks[0] + (lastDurationTicks || med)) / timescale,
    nominalFps: Math.round((1000 * timescale) / med) / 1000,
    variableFrameRate: vfr,
    intervalMs: { min: ms(sorted[0]), median: ms(med), max: ms(sorted[sorted.length - 1]) },
  };
}

/** Samples a decoder must receive (decode order, inclusive) to output presentation frame k. */
export function decodeRangeForFrame(m: FrameMap, k: number, lookahead: number, totalSamples: number): [number, number] {
  const start = m.syncDecodeIndex[k];
  if (start < 0) throw new Error(`frame ${k} has no preceding sync sample`);
  const end = Math.min(totalSamples - 1, m.decodeIndex[k] + lookahead);
  return [start, end];
}
