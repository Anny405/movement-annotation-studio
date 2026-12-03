/**
 * Frame sources. A FrameSource returns the decoded image of presentation frame k.
 *
 *  - WebCodecsFrameSource: frame-indexed decoding. To show frame k it feeds the decoder from the nearest
 *    preceding sync sample (decode order) through frame k's own sample plus a small lookahead, then
 *    flushes; outputs are identified by their exact chunk timestamp (container cts in microseconds), so
 *    the image returned for k IS sample k. Decoded frames are cached (LRU, pixel budget).
 *  - HtmlVideoFrameSource: fallback for files WebCodecs cannot handle. It seeks an HTMLVideoElement to
 *    the middle of the estimated frame interval; the browser decides which frame is shown, so accuracy
 *    is APPROXIMATE and the UI says so.
 *  - ImageFrameSource: a still image (frame 0).
 */
import type { FrameMap } from '../core/frameMap';
import type { DemuxResult } from './demux';

export interface DecodedFrame {
  bitmap: ImageBitmap;
  index: number;
  exact: boolean;
}

export interface FrameSource {
  readonly kind: 'webcodecs' | 'html-video' | 'image';
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  getFrame(k: number): Promise<DecodedFrame>;
  /** the frame currently on screen: never closed by cache eviction */
  protect?(k: number): void;
  dispose(): void;
}

class Lru {
  private m = new Map<number, ImageBitmap>();
  protectedKey: number | null = null;
  constructor(private cap: number) {}
  get(k: number) {
    const v = this.m.get(k);
    if (v) { this.m.delete(k); this.m.set(k, v); }
    return v;
  }
  set(k: number, v: ImageBitmap) {
    const old = this.m.get(k);
    if (old && old !== v) {
      // keep the bitmap that may already be on screen; the duplicate decode is discarded
      v.close();
      this.m.delete(k);
      this.m.set(k, old);
      return;
    }
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.cap) {
      const victim = [...this.m.keys()].find((key) => key !== this.protectedKey && key !== k);
      if (victim === undefined) break;
      this.m.get(victim)?.close();
      this.m.delete(victim);
    }
  }
  has(k: number) { return this.m.has(k); }
  clear() { this.m.forEach((b) => b.close()); this.m.clear(); }
}

async function rotateBitmap(src: CanvasImageSource, w: number, h: number, deg: number): Promise<ImageBitmap> {
  if (deg === 0) return createImageBitmap(src as ImageBitmapSource);
  const swap = deg === 90 || deg === 270;
  const c = new OffscreenCanvas(swap ? h : w, swap ? w : h);
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(src, -w / 2, -h / 2, w, h);
  return c.transferToImageBitmap();
}

export function webCodecsAvailable(): boolean {
  return typeof (globalThis as any).VideoDecoder === 'function' && typeof (globalThis as any).EncodedVideoChunk === 'function';
}

export async function webCodecsSupports(d: DemuxResult): Promise<{ supported: boolean; reason: string; hardware: string }> {
  if (!webCodecsAvailable()) return { supported: false, reason: 'WebCodecs is not available in this browser', hardware: '' };
  const config: VideoDecoderConfig = { codec: d.codec, codedWidth: d.codedWidth, codedHeight: d.codedHeight, ...(d.description ? { description: d.description } : {}) };
  try {
    const r = await VideoDecoder.isConfigSupported(config);
    return { supported: Boolean(r.supported), reason: r.supported ? '' : `codec ${d.codec} is not supported by this browser's WebCodecs`, hardware: 'no-preference' };
  } catch (e) {
    return { supported: false, reason: `codec check failed: ${(e as Error).message}`, hardware: '' };
  }
}

export class WebCodecsFrameSource implements FrameSource {
  readonly kind = 'webcodecs' as const;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  private cache: Lru;
  private queue: Promise<unknown> = Promise.resolve();
  private usToFrame = new Map<number, number>();
  private disposed = false;
  private readonly lookahead = 12;

  constructor(private blob: Blob, private d: DemuxResult) {
    const swap = d.rotationDeg === 90 || d.rotationDeg === 270;
    this.width = swap ? d.codedHeight : d.codedWidth;
    this.height = swap ? d.codedWidth : d.codedHeight;
    this.frameCount = d.frameMap.ptsTicks.length;
    const budget = 256 * 1024 * 1024;
    this.cache = new Lru(Math.max(8, Math.min(96, Math.floor(budget / (this.width * this.height * 4)))));
    d.frameMap.ptsTicks.forEach((cts, k) => this.usToFrame.set(this.us(cts), k));
  }

  private us(ticks: number) {
    return Math.round((ticks * 1e6) / this.d.timescale);
  }

  get map(): FrameMap { return this.d.frameMap; }

  protect(k: number) { this.cache.protectedKey = k; }

  getFrame(k: number): Promise<DecodedFrame> {
    if (k < 0 || k >= this.frameCount) return Promise.reject(new Error(`frame ${k} outside 0..${this.frameCount - 1}`));
    const hit = this.cache.get(k);
    if (hit) return Promise.resolve({ bitmap: hit, index: k, exact: true });
    const job = this.queue.then(() => this.decodeAround(k));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async decodeAround(k: number): Promise<DecodedFrame> {
    const again = this.cache.get(k);
    if (again) return { bitmap: again, index: k, exact: true };
    if (this.disposed) throw new Error('frame source disposed');
    const m = this.d.frameMap;
    const start = m.syncDecodeIndex[k];
    if (start < 0) throw new Error(`frame ${k} has no preceding sync sample`);
    // feed through frame k's sample plus a lookahead, but not past the next sync sample's GOP end
    let end = Math.min(this.d.samples.length - 1, m.decodeIndex[k] + this.lookahead);
    for (let i = m.decodeIndex[k] + 1; i <= end; i++) if (this.d.samples[i].is_sync) { end = i - 1; break; }
    const pending: Promise<void>[] = [];
    let decodeError: Error | null = null;
    const decoder = new VideoDecoder({
      output: (frame) => {
        const idx = this.usToFrame.get(frame.timestamp);
        if (idx === undefined) { frame.close(); return; }       // not presented (edit list) or unknown
        const w = frame.displayWidth;
        const h = frame.displayHeight;
        pending.push(rotateBitmap(frame as unknown as CanvasImageSource, w, h, this.d.rotationDeg).then((bmp) => {
          frame.close();
          this.cache.set(idx, bmp);
        }, (e) => { frame.close(); throw e; }));
      },
      error: (e) => { decodeError = e instanceof Error ? e : new Error(String(e)); },
    });
    decoder.configure({
      codec: this.d.codec, codedWidth: this.d.codedWidth, codedHeight: this.d.codedHeight,
      ...(this.d.description ? { description: this.d.description } : {}), optimizeForLatency: true,
    });
    try {
      for (let i = start; i <= end; i++) {
        const s = this.d.samples[i];
        const data = new Uint8Array(await this.blob.slice(s.offset, s.offset + s.size).arrayBuffer());
        decoder.decode(new EncodedVideoChunk({ type: s.is_sync ? 'key' : 'delta', timestamp: this.us(s.cts), duration: this.us(s.duration), data }));
      }
      await decoder.flush();
      await Promise.all(pending);
    } finally {
      if (decoder.state !== 'closed') decoder.close();
    }
    if (decodeError) throw decodeError;
    const got = this.cache.get(k);
    if (!got) throw new Error(`decoder produced no image for frame ${k}`);
    return { bitmap: got, index: k, exact: true };
  }

  dispose() {
    this.disposed = true;
    this.cache.clear();
  }
}

export class HtmlVideoFrameSource implements FrameSource {
  readonly kind = 'html-video' as const;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  private video: HTMLVideoElement;
  private url: string;

  constructor(video: HTMLVideoElement, url: string, private fps: number) {
    this.video = video;
    this.url = url;
    this.width = video.videoWidth;
    this.height = video.videoHeight;
    this.frameCount = Math.max(1, Math.floor(video.duration * fps + 1e-6));
  }

  static async open(blob: Blob, assumedFps: number): Promise<HtmlVideoFrameSource> {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error('this browser cannot play the file'));
    });
    return new HtmlVideoFrameSource(v, url, assumedFps);
  }

  async getFrame(k: number): Promise<DecodedFrame> {
    const t = (k + 0.5) / this.fps;
    await new Promise<void>((res) => {
      const done = () => { this.video.removeEventListener('seeked', done); res(); };
      this.video.addEventListener('seeked', done);
      this.video.currentTime = Math.min(t, Math.max(0, this.video.duration - 1e-3));
    });
    return { bitmap: await createImageBitmap(this.video), index: k, exact: false };
  }

  dispose() {
    URL.revokeObjectURL(this.url);
    this.video.removeAttribute('src');
  }
}

export class ImageFrameSource implements FrameSource {
  readonly kind = 'image' as const;
  readonly frameCount = 1;
  constructor(private bitmap: ImageBitmap) {}
  get width() { return this.bitmap.width; }
  get height() { return this.bitmap.height; }
  static async open(blob: Blob) {
    return new ImageFrameSource(await createImageBitmap(blob, { imageOrientation: 'from-image' }));
  }
  async getFrame(): Promise<DecodedFrame> {
    return { bitmap: this.bitmap, index: 0, exact: true };
  }
  dispose() { this.bitmap.close(); }
}
