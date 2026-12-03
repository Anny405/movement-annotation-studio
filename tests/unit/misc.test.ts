import { describe, expect, it } from 'vitest';
import { CODE, readFrameCode } from '../../src/core/frameCode';
import { bboxNormalize, fitView, polygonArea, toImage, toScreen, zoomAt } from '../../src/core/geometry';
import { matchSorted, reviewPairs } from '../../src/core/review';
import { addTemporalEvent, findSet } from '../../src/core/project';
import { baseProject } from './helpers';

describe('view transform', () => {
  it('toImage/toScreen are inverse and zoom keeps the cursor point fixed', () => {
    const v = { scale: 2.5, offsetX: 13, offsetY: -7 };
    const [ix, iy] = toImage(v, 400, 300);
    expect(toScreen(v, ix, iy)).toEqual([400, 300]);
    const z = zoomAt(v, 1.7, 400, 300);
    const [jx, jy] = toImage(z, 400, 300);
    expect(jx).toBeCloseTo(ix, 9);
    expect(jy).toBeCloseTo(iy, 9);
  });
  it('fit preserves aspect ratio for a different display size', () => {
    const v = fitView(1920, 1080, 800, 800, 0);
    expect(v.scale).toBeCloseTo(800 / 1920, 12);
    expect(toImage(v, v.offsetX + 800, v.offsetY + 1080 * v.scale)).toEqual([1920, 1080]);
  });
  it('bbox and area helpers', () => {
    expect(bboxNormalize([[10, 20], [2, 5]])).toEqual([[2, 5], [10, 20]]);
    expect(polygonArea([[0, 0], [4, 0], [4, 3]])).toBe(6);
  });
});

describe('review pairing', () => {
  it('maximises pairs then minimises total difference', () => {
    expect(matchSorted([10, 20], [11, 19], 3)).toEqual([[0, 0], [1, 1]]);
    expect(matchSorted([10, 14], [13], 5)).toEqual([[1, 0]]);
    expect(matchSorted([10], [30], 5)).toEqual([]);
    expect(matchSorted([10, 12], [9, 11], 2)).toEqual([[0, 0], [1, 1]]);   // 2 pairs beat 1 closer pair
  });
  it('pairs sets per label with A-B differences', () => {
    let p = baseProject();
    for (const [a, f] of [['R1', 10], ['R1', 50], ['R2', 12], ['R2', 90]] as const) p = addTemporalEvent(p, { mediaId: 'med_video', annotatorId: a, labelId: 'L_IC', frameIndex: f }).project;
    const r = reviewPairs(findSet(p, 'med_video', 'R1')!, findSet(p, 'med_video', 'R2')!, 6);
    expect(r.map((x) => [x.a?.frame_index ?? null, x.b?.frame_index ?? null, x.dFrames])).toEqual([[10, 12, -2], [50, null, null], [null, 90, null]]);
    expect(r[0].dMs).toBeCloseTo(-33.333, 3);
  });
});

describe('frame code reader', () => {
  it('reads the 12-bit block code', () => {
    const w = 320;
    const h = 40;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const paint = (i: number, on: boolean) => {
      for (let y = CODE.y; y < CODE.y + CODE.block; y++) for (let x = CODE.x + i * CODE.block; x < CODE.x + (i + 1) * CODE.block; x++) {
        const o = (y * w + x) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = on ? 255 : 0; rgba[o + 3] = 255;
      }
    };
    const k = 2731;
    paint(0, true); paint(13, true);
    for (let i = 1; i <= 12; i++) paint(i, ((k >> (12 - i)) & 1) === 1);
    expect(readFrameCode(rgba, w)).toBe(k);
    paint(0, false);
    expect(readFrameCode(rgba, w)).toBeNull();
  });
});
