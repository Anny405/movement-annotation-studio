/**
 * View transform between screen (canvas) coordinates and source-image coordinates (`source_pixels_v1`).
 * screen = image * scale + offset. Zoom and pan change only the view; stored coordinates never change.
 */
export interface View {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export const toImage = (v: View, sx: number, sy: number): [number, number] => [(sx - v.offsetX) / v.scale, (sy - v.offsetY) / v.scale];
export const toScreen = (v: View, ix: number, iy: number): [number, number] => [ix * v.scale + v.offsetX, iy * v.scale + v.offsetY];

/** Fit an image of (w, h) into a viewport of (vw, vh), centred, preserving aspect ratio. */
export function fitView(w: number, h: number, vw: number, vh: number, margin = 8): View {
  const scale = Math.max(1e-6, Math.min((vw - 2 * margin) / w, (vh - 2 * margin) / h));
  return { scale, offsetX: (vw - w * scale) / 2, offsetY: (vh - h * scale) / 2 };
}

/** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
export function zoomAt(v: View, factor: number, sx: number, sy: number, min = 0.05, max = 64): View {
  const scale = Math.min(max, Math.max(min, v.scale * factor));
  const [ix, iy] = toImage(v, sx, sy);
  return { scale, offsetX: sx - ix * scale, offsetY: sy - iy * scale };
}

export const clampToImage = (x: number, y: number, w: number, h: number): [number, number] => [
  Math.min(w, Math.max(0, x)),
  Math.min(h, Math.max(0, y)),
];

/** Round to 1/1000 px: enough precision, stable round trips. */
export const roundCoord = (v: number) => Math.round(v * 1000) / 1000;

export function bboxNormalize(c: [number, number][]): [number, number][] {
  const [[x0, y0], [x1, y1]] = c;
  return [[Math.min(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.max(y0, y1)]];
}

export function polygonArea(c: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < c.length; i++) {
    const [x0, y0] = c[i];
    const [x1, y1] = c[(i + 1) % c.length];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}
