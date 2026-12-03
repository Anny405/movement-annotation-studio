import { expect, test } from '@playwright/test';

test('@chromium codec probe (informational)', async ({ page }, info) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const out: Record<string, unknown> = { webcodecs: typeof (window as any).VideoDecoder === 'function' };
    if (out.webcodecs) {
      for (const codec of ['avc1.64001f', 'vp09.00.21.08']) {
        out[codec] = (await (window as any).VideoDecoder.isConfigSupported({ codec, codedWidth: 640, codedHeight: 360 })).supported;
      }
    }
    const v = document.createElement('video');
    out.canPlayMp4H264 = v.canPlayType('video/mp4; codecs="avc1.64001f"');
    out.canPlayMov = v.canPlayType('video/quicktime');
    out.ua = navigator.userAgent;
    return out;
  });
  console.log(info.project.name, JSON.stringify(r));
  expect(r.webcodecs).toBe(true);
});
