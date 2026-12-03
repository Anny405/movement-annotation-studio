import { useEffect, useRef, useState } from 'react';
import type { TemporalAnnotation } from '../core/schema';
import { intervalApplies, windowsOf } from '../core/validate';
import { actions, currentMedia, useStore } from '../state/store';

const ROW_H = 18;
const AXIS_H = 22;

/** Frame-indexed timeline: zoomable range, playhead, event markers per label row, spatial keyframe ticks. */
export function Timeline() {
  const media = currentMedia()!;
  const v = media.video!;
  const p = useStore((s) => s.project)!;
  const frame = useStore((s) => s.frame);
  const selectedId = useStore((s) => s.selectedId);
  const annotatorId = useStore((s) => s.annotatorId);
  const pendingW = useStore((s) => s.pendingWindowStart);
  const pendingI = useStore((s) => s.pendingIntervalStart);
  const n = v.frame_count;
  const [range, setRange] = useState<[number, number]>([0, n - 1]);
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const drag = useRef(false);
  useEffect(() => setRange([0, n - 1]), [media.media_id, n]);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // keep the playhead visible
  useEffect(() => {
    const [a, b] = range;
    if (frame < a || frame > b) {
      const span = b - a;
      const s = Math.max(0, Math.min(n - 1 - span, frame - Math.floor(span / 2)));
      setRange([s, s + span]);
    }
  }, [frame]); // eslint-disable-line react-hooks/exhaustive-deps

  const sets = p.annotation_sets.filter((s) => s.media_id === media.media_id && (s.annotator_id === annotatorId || p.mode === 'review'));
  const temporalLabels = p.labels.filter((l) => l.annotation_type === 'temporal_event');
  const rows = sets.flatMap((s) => temporalLabels.map((l) => ({ set: s, label: l })));
  const height = AXIS_H + Math.max(1, rows.length) * ROW_H + 10;
  const [a, b] = range;
  const span = Math.max(1, b - a);
  const pad = 8;
  const x = (f: number) => pad + ((f - a) / span) * (w - 2 * pad);
  const fAt = (px: number) => Math.round(a + ((px - pad) / (w - 2 * pad)) * span);
  const tickStep = [1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200].find((s) => (span / s) * 40 < w) ?? 3000;
  const ticks: number[] = [];
  for (let f = Math.ceil(a / tickStep) * tickStep; f <= b; f += tickStep) ticks.push(f);
  const tsec = (f: number) => (v.pts_ticks[f] - v.first_pts_ticks) / v.timescale;

  const zoom = (factor: number, center = frame) => {
    const ns = Math.max(10, Math.min(n - 1, Math.round(span * factor)));
    let s = Math.round(center - ns / 2);
    s = Math.max(0, Math.min(n - 1 - ns, s));
    setRange([s, s + ns]);
  };
  const seekFromEvent = (e: React.MouseEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    actions.pause();
    actions.seek(Math.max(0, Math.min(n - 1, fAt(e.clientX - r.left))));
  };

  return (
    <div className="border-t border-zinc-800 bg-zinc-925 bg-zinc-900/60 px-2 py-1">
      <div className="mb-1 flex items-center gap-2 text-[11px] text-zinc-400">
        <span>Timeline</span>
        <button className="btn" onClick={() => zoom(0.5)} data-testid="timeline-zoom-in">Zoom in</button>
        <button className="btn" onClick={() => zoom(2)} data-testid="timeline-zoom-out">Zoom out</button>
        <button className="btn" onClick={() => setRange([0, n - 1])}>All</button>
        <span className="font-mono" data-testid="timeline-range">frames {a}–{b}</span>
        <span className="ml-auto">Click to seek · drag to scrub · Ctrl+wheel to zoom · click a marker to select it</span>
      </div>
      <div ref={ref} className="w-full">
        <svg width={w} height={height} className="select-none" data-testid="timeline"
          onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); zoom(e.deltaY > 0 ? 1.25 : 0.8, fAt(e.clientX - r.left)); } }}
          onMouseDown={(e) => { drag.current = true; seekFromEvent(e); }}
          onMouseMove={(e) => { if (drag.current) seekFromEvent(e); }}
          onMouseUp={() => { drag.current = false; }} onMouseLeave={() => { drag.current = false; }}>
          <defs>
            <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#4a044e" /><line x1="0" y1="0" x2="0" y2="6" stroke="#e879f9" strokeWidth="2" />
            </pattern>
          </defs>
          <rect x={0} y={0} width={w} height={height} fill="#0b0b0e" />
          {(() => {
            const mine = sets.find((st) => st.annotator_id === annotatorId);
            if (!mine) return null;
            const wins = windowsOf(mine).sort((p1, p2) => p1[0] - p2[0]);
            if (!wins.length) return <text x={w - 260} y={AXIS_H - 3} fontSize={9} fill="#f59e0b" data-testid="no-window-hint">no analysis window: absence is not interpretable</text>;
            const gaps: [number, number][] = [];
            let cur = 0;
            for (const [s0, e0] of wins) { if (s0 > cur) gaps.push([cur, s0 - 1]); cur = e0 + 1; }
            if (cur <= n - 1) gaps.push([cur, n - 1]);
            const cx = (f: number) => Math.max(pad, Math.min(w - pad, x(f)));
            return (
              <g>
                {gaps.filter(([g0, g1]) => g1 >= a && g0 <= b).map(([g0, g1]) => (
                  <rect key={`g${g0}`} x={cx(g0 - 0.5)} y={AXIS_H} width={Math.max(0, cx(g1 + 0.5) - cx(g0 - 0.5))} height={height - AXIS_H} fill="#000" opacity={0.55} />
                ))}
                {wins.filter(([s0, e0]) => e0 >= a && s0 <= b).map(([s0, e0]) => (
                  <rect key={`w${s0}`} data-testid={`window-${s0}-${e0}`} x={cx(s0 - 0.5)} y={AXIS_H - 5} width={Math.max(2, cx(e0 + 0.5) - cx(s0 - 0.5))} height={4} fill="#14b8a6">
                    <title>{`analysis window ${s0}–${e0}`}</title>
                  </rect>
                ))}
              </g>
            );
          })()}
          {ticks.map((f) => (
            <g key={f}>
              <line x1={x(f)} x2={x(f)} y1={AXIS_H - 6} y2={height} stroke="#27272a" />
              <text x={x(f) + 2} y={10} fontSize={10} fill="#a1a1aa">{f}</text>
              <text x={x(f) + 2} y={AXIS_H - 3} fontSize={9} fill="#52525b">{tsec(f).toFixed(3)}s</text>
            </g>
          ))}
          {rows.map(({ set, label }, i) => {
            const y = AXIS_H + i * ROW_H;
            const evs = set.annotations.filter((e): e is TemporalAnnotation => e.annotation_type === 'temporal_event' && e.label === label.label_id && e.frame_index >= a && e.frame_index <= b);
            const mine = set.annotator_id === annotatorId;
            const media0 = p.media.find((mm) => mm.media_id === set.media_id)!;
            const near = media0.near_limb_anatomical;
            const rowCamera = media0.mirror_status !== 'unknown' && (near === 'left' || near === 'right') ? (label.side === near ? 'near' : 'far') : null;
            const ivs = set.unobservable_intervals.filter((iv) => iv.end_frame >= a && iv.start_frame <= b && intervalApplies(iv, label.event_type ?? '', label.side, rowCamera));
            return (
              <g key={`${set.set_id}-${label.label_id}`}>
                {ivs.map((iv) => (
                  <rect key={iv.interval_id} data-testid={`interval-${iv.start_frame}-${iv.end_frame}-${label.label_id}`}
                    x={Math.max(pad, x(iv.start_frame - 0.5))} y={y + 3} width={Math.max(2, Math.min(w - pad, x(iv.end_frame + 0.5)) - Math.max(pad, x(iv.start_frame - 0.5)))}
                    height={ROW_H - 6} fill="url(#hatch)" opacity={mine ? 0.9 : 0.45} stroke={iv.camera_side && !rowCamera ? '#f0abfc' : 'none'} strokeDasharray="3 2">
                    <title>{`unobservable ${iv.start_frame}–${iv.end_frame}: ${iv.reason}${iv.side ? ` · ${iv.side}` : ''}${iv.camera_side ? ` · ${iv.camera_side}` : ''}${iv.note ? ` · ${iv.note}` : ''}`}</title>
                  </rect>
                ))}
                <text x={2} y={y + 13} fontSize={9} fill={label.color} opacity={0.8}>{p.mode === 'review' ? `${set.annotator_id} ` : ''}{label.label_id.replace('_', '-')}</text>
                <line x1={pad} x2={w - pad} y1={y + ROW_H / 2} y2={y + ROW_H / 2} stroke="#18181b" />
                {evs.map((e) => {
                  const sel = e.annotation_id === selectedId;
                  return (
                    <g key={e.annotation_id} data-testid={`marker-${e.label}-${e.frame_index}${mine ? '' : `-${set.annotator_id}`}`} style={{ cursor: 'pointer' }}
                      onMouseDown={(ev) => { ev.stopPropagation(); actions.pause(); actions.select(e.annotation_id); actions.seek(e.frame_index); }}>
                      <rect x={x(e.frame_index) - 4} y={y + 2} width={8} height={ROW_H - 4} rx={2} fill={label.color} opacity={mine ? 1 : 0.5}
                        stroke={sel ? '#fff' : e.confidence !== 'certain' ? '#000' : 'none'} strokeWidth={sel ? 2 : 1} strokeDasharray={e.confidence === 'ambiguous' ? '2 1' : undefined} />
                      <title>{`${e.label} frame ${e.frame_index} (${e.timestamp_s.toFixed(4)} s) ${set.annotator_id} ${e.confidence}`}</title>
                    </g>
                  );
                })}
              </g>
            );
          })}
          {/* spatial keyframes */}
          {sets.flatMap((s) => s.annotations.filter((q) => q.annotation_type === 'spatial' && q.frame_index !== null && q.frame_index >= a && q.frame_index <= b)).map((q) => (
            <circle key={q.annotation_id} cx={x(q.frame_index!)} cy={AXIS_H - 2} r={2.5} fill="#e4e4e7" />
          ))}
          {pendingW !== null && pendingW >= a && pendingW <= b && <line x1={x(pendingW)} x2={x(pendingW)} y1={0} y2={height} stroke="#14b8a6" strokeDasharray="4 3" data-testid="pending-window" />}
          {pendingI !== null && pendingI >= a && pendingI <= b && <line x1={x(pendingI)} x2={x(pendingI)} y1={0} y2={height} stroke="#e879f9" strokeDasharray="4 3" data-testid="pending-interval" />}
          <line x1={x(frame)} x2={x(frame)} y1={0} y2={height} stroke="#f43f5e" strokeWidth={1.5} data-testid="playhead" />
        </svg>
      </div>
    </div>
  );
}
