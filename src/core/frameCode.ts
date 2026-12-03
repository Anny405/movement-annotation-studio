/**
 * Reads the 12-bit frame-index code burned into the synthetic sample videos (scripts/make_sample_media.py):
 * 14 blocks of 20x20 px starting at (8, 8): white guard, 12 bits MSB first (white = 1), white guard.
 * Used only by tests and the debug panel to verify that the displayed frame is the claimed frame.
 */
export const CODE = { x: 8, y: 8, block: 20, bits: 12 };

export function readFrameCode(rgba: Uint8ClampedArray, width: number): number | null {
  const lum = (x: number, y: number) => {
    let s = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const i = ((y + dy) * width + (x + dx)) * 4;
      s += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    }
    return s / 49;
  };
  const cy = CODE.y + CODE.block / 2;
  const at = (i: number) => lum(CODE.x + i * CODE.block + CODE.block / 2, cy);
  if (at(0) < 160 || at(CODE.bits + 1) < 160) return null;   // guards missing: not a coded frame
  let v = 0;
  for (let i = 1; i <= CODE.bits; i++) v = (v << 1) | (at(i) > 128 ? 1 : 0);
  return v;
}
