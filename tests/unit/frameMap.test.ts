import { describe, expect, it } from 'vitest';
import { buildFrameMap, clampFrame, decodeRangeForFrame, frameAtTime, timingStats, type SampleInfo } from '../../src/core/frameMap';
import { demux } from '../../src/media/demux';
import { ffprobe, fileBlob } from './helpers';

// decode order I P B B P B B (cts offsets typical of B-frame streams)
const S = (index: number, cts: number, sync = false): SampleInfo => ({ index, cts, dts: index * 1500, duration: 1500, is_sync: sync });
const samples = [S(0, 3000, true), S(1, 7500), S(2, 4500), S(3, 6000), S(4, 12000), S(5, 9000), S(6, 10500), S(7, 13500, true), S(8, 15000)];

describe('buildFrameMap', () => {
  it('orders frames by presentation time and keeps decode indices', () => {
    const m = buildFrameMap(samples, 90000);
    expect(m.ptsTicks).toEqual([3000, 4500, 6000, 7500, 9000, 10500, 12000, 13500, 15000]);
    expect(m.decodeIndex).toEqual([0, 2, 3, 1, 5, 6, 4, 7, 8]);
    expect(m.timestampsS[0]).toBe(0);
    expect(m.timestampsS[3]).toBeCloseTo(4500 / 90000, 12);
    expect(m.syncDecodeIndex).toEqual([0, 0, 0, 0, 0, 0, 0, 7, 7]);
    expect(m.warnings).toEqual([]);
  });

  it('applies a single-entry edit list and counts excluded samples', () => {
    // movie timescale 600: segment of 0.05 s = 30 units -> media 4500 ticks starting at media_time 4500
    const m = buildFrameMap(samples, 90000, [{ segment_duration: 30, media_time: 4500, media_rate: 1 }], 600);
    expect(m.ptsTicks).toEqual([4500, 6000, 7500]);
    expect(m.excludedSamples).toBe(6);
    expect(m.timestampsS[0]).toBe(0);
    expect(m.warnings.join(' ')).toMatch(/not presented/);
  });

  it('flags complex edit lists and duplicate presentation times', () => {
    const m = buildFrameMap([S(0, 0, true), S(1, 0)], 90000, [{ segment_duration: 10, media_time: -1, media_rate: 1 }, { segment_duration: 10, media_time: 0, media_rate: 1 }]);
    expect(m.warnings.some((w) => w.includes('complex edit list'))).toBe(true);
    expect(m.warnings.some((w) => w.includes('duplicate presentation time'))).toBe(true);
  });

  it('decode range starts at the preceding sync sample', () => {
    const m = buildFrameMap(samples, 90000);
    expect(decodeRangeForFrame(m, 6, 2, samples.length)).toEqual([0, 6]);
    expect(decodeRangeForFrame(m, 8, 5, samples.length)).toEqual([7, 8]);
  });
});

describe('seek boundaries', () => {
  const ts = [0, 1 / 60, 2 / 60, 3 / 60 + 0.004, 4 / 60 + 0.004];
  it('frameAtTime picks the frame being presented', () => {
    expect(frameAtTime(ts, -1)).toBe(0);
    expect(frameAtTime(ts, 0)).toBe(0);
    expect(frameAtTime(ts, 1 / 60 - 1e-4)).toBe(0);
    expect(frameAtTime(ts, 1 / 60)).toBe(1);
    expect(frameAtTime(ts, 3 / 60 + 0.001)).toBe(2);   // VFR gap: still frame 2
    expect(frameAtTime(ts, 99)).toBe(4);
  });
  it('clampFrame', () => {
    expect(clampFrame(-5, 10)).toBe(0);
    expect(clampFrame(10, 10)).toBe(9);
    expect(clampFrame(3.9, 10)).toBe(3);
    expect(clampFrame(Number.NaN, 10)).toBe(0);
    expect(() => clampFrame(0, 0)).toThrow();
  });
});

describe('timingStats', () => {
  it('detects constant and variable frame rate', () => {
    const cfr = Array.from({ length: 10 }, (_, k) => k * 1500);
    expect(timingStats(cfr, 90000).variableFrameRate).toBe(false);
    expect(timingStats(cfr, 90000).nominalFps).toBe(60);
    const vfr = [0, 1500, 3000, 4860, 6360, 7860];
    const s = timingStats(vfr, 90000);
    expect(s.variableFrameRate).toBe(true);
    expect(s.intervalMs!.max).toBeCloseTo(20.667, 3);
  });
});

describe('container sample tables vs ffprobe ground truth', () => {
  for (const f of ['public/samples/walking_synthetic_60fps_h264.mp4', 'public/samples/walking_synthetic_60fps_h264.mov', 'tests/fixtures/vfr_h264.mp4', 'tests/fixtures/cfr_vp9.mp4']) {
    it(f, async () => {
      const d = await demux(fileBlob(f));
      const gt = ffprobe(f);
      const m = d.frameMap;
      expect(m.ptsTicks.length).toBe(gt.n_frames);
      const rel = m.ptsTicks.map((t) => t - m.firstPtsTicks);
      const relGt = gt.pts_ticks.map((t: number) => t - gt.pts_ticks[0]);
      expect(rel).toEqual(relGt);                                   // frame order and exact timing
      expect(m.timestampsS.map((t) => Math.round(t * 1e6) / 1e6)).toEqual(gt.timestamps_s);
      for (let k = 1; k < m.ptsTicks.length; k++) expect(m.ptsTicks[k]).toBeGreaterThan(m.ptsTicks[k - 1]);
      expect(d.codedWidth).toBe(gt.width);
      if (gt.codec === 'h264') expect(d.description).not.toBeNull();
    });
  }
  it('the VFR fixture is recognised as variable frame rate', async () => {
    const d = await demux(fileBlob('tests/fixtures/vfr_h264.mp4'));
    expect(timingStats(d.frameMap.ptsTicks, d.timescale).variableFrameRate).toBe(true);
  });
  it('rejects non-MP4 data', async () => {
    await expect(demux(new Blob([new Uint8Array(1000)]))).rejects.toThrow();
  });
});
