/**
 * ISO-BMFF (.mp4 / .mov / .m4v) demuxing with mp4box.js, reading the file in chunks.
 * Returns the video track's codec configuration, sample table (decode order, with byte offsets so sample
 * data can be read lazily from the Blob), edit list and display rotation. Works in browsers and Node.
 */
import MP4Box from 'mp4box';
import { buildFrameMap, type EditEntry, type FrameMap, type SampleInfo } from '../core/frameMap';

export interface DemuxSample extends SampleInfo {
  offset: number;
  size: number;
}

export interface DemuxResult {
  container: string;
  codec: string;
  codedWidth: number;
  codedHeight: number;
  timescale: number;
  movieTimescale: number;
  samples: DemuxSample[];
  description: Uint8Array | null;
  editList: EditEntry[];
  rotationDeg: 0 | 90 | 180 | 270;
  frameMap: FrameMap;
  brands: string[];
}

export class DemuxError extends Error {}

function descriptionOf(trak: any): Uint8Array | null {
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
    if (box) {
      const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer, 8); // strip the box header
    }
  }
  return null;
}

function rotationOf(matrix: ArrayLike<number> | undefined): 0 | 90 | 180 | 270 {
  if (!matrix || matrix.length < 4) return 0;
  const a = matrix[0] / 65536;
  const b = matrix[1] / 65536;
  const deg = ((Math.round((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360;
  return ([0, 90, 180, 270] as const).find((d) => Math.abs(d - deg) < 1) ?? 0;
}

export async function demux(blob: Blob, chunkSize = 4 * 1024 * 1024): Promise<DemuxResult> {
  MP4Box.Log?.setLogLevel?.(MP4Box.Log.error);
  const file = MP4Box.createFile();
  let info: any = null;
  let error: string | null = null;
  file.onReady = (i: any) => { info = i; };
  file.onError = (e: string) => { error = e; };
  let pos = 0;
  let guard = 0;
  while (pos < blob.size && !info && !error && guard++ < 100000) {
    const buf = (await blob.slice(pos, pos + chunkSize).arrayBuffer()) as ArrayBuffer & { fileStart: number };
    buf.fileStart = pos;
    const next = file.appendBuffer(buf);
    pos = typeof next === 'number' && next > pos ? next : pos + buf.byteLength;
  }
  file.flush();
  if (error) throw new DemuxError(`container parse error: ${error}`);
  if (!info) throw new DemuxError('no movie header (moov) found: not an MP4/MOV file, or the file is truncated');
  const tr = info.videoTracks?.[0];
  if (!tr) throw new DemuxError('no video track');
  const trak = file.getTrackById(tr.id);
  const raw: any[] = trak.samples ?? [];
  if (!raw.length) throw new DemuxError('video track has no samples (fragmented MP4 is not supported yet)');
  const samples: DemuxSample[] = raw.map((s: any, i: number) => ({
    index: i, cts: s.cts, dts: s.dts, duration: s.duration, is_sync: Boolean(s.is_sync), offset: s.offset, size: s.size,
  }));
  const editList: EditEntry[] = (trak.edts?.elst?.entries ?? []).map((e: any) => ({
    segment_duration: Number(e.segment_duration), media_time: Number(e.media_time),
    media_rate: Number(e.media_rate_integer) + Number(e.media_rate_fraction ?? 0) / 65536,
  }));
  const timescale = Number(tr.timescale);
  const movieTimescale = Number(info.timescale) || timescale;
  const frameMap = buildFrameMap(samples, timescale, editList, movieTimescale);
  return {
    container: (info.brands ?? []).includes('qt  ') ? 'quicktime' : 'iso-bmff',
    codec: String(tr.codec), codedWidth: Number(tr.video?.width ?? tr.track_width), codedHeight: Number(tr.video?.height ?? tr.track_height),
    timescale, movieTimescale, samples, description: descriptionOf(trak), editList, rotationDeg: rotationOf(tr.matrix),
    frameMap, brands: info.brands ?? [],
  };
}
