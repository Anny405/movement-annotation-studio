/**
 * Test/diagnostic hook (dev builds, or any build opened with ?debug=1). Lets automated tests read the
 * frame-index code burned into the synthetic sample videos from the image actually displayed.
 * It exposes nothing beyond what is already on screen.
 */
import { readFrameCode } from '../core/frameCode';
import { useStore } from '../state/store';

export function installDebugHook() {
  const on = import.meta.env.DEV || new URLSearchParams(location.search).has('debug');
  if (!on) return;
  (window as any).__mas = {
    state: () => useStore.getState(),
    displayedFrameCode: () => {
      const img = useStore.getState().frameImage;
      if (!img) return null;
      const c = new OffscreenCanvas(img.bitmap.width, img.bitmap.height);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img.bitmap, 0, 0);
      const d = g.getImageData(0, 0, Math.min(320, img.bitmap.width), Math.min(40, img.bitmap.height));
      return { claimedIndex: img.index, code: readFrameCode(d.data, d.width), exact: img.exact };
    },
  };
}
