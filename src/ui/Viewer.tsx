import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, Group, Image as KImage, Layer, Line, Rect, Stage, Text } from 'react-konva';
import type Konva from 'konva';
import { bboxNormalize, clampToImage, fitView, roundCoord, toImage, zoomAt, type View } from '../core/geometry';
import type { SpatialAnnotation, TemporalAnnotation } from '../core/schema';
import { actions, currentMedia, currentSet, useStore, type Tool } from '../state/store';

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'V' }, { id: 'point', label: 'Point', key: 'P' }, { id: 'polyline', label: 'Polyline', key: 'L' },
  { id: 'polygon', label: 'Polygon', key: 'G' }, { id: 'bbox', label: 'Box', key: 'B' },
];

export function Viewer() {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const media = currentMedia()!;
  const project = useStore((s) => s.project)!;
  const frame = useStore((s) => s.frame);
  const img = useStore((s) => s.frameImage);
  const loading = useStore((s) => s.frameLoading);
  const tool = useStore((s) => s.tool);
  const draft = useStore((s) => s.draft);
  const selectedId = useStore((s) => s.selectedId);
  const annotatorId = useStore((s) => s.annotatorId);
  const spatialLabel = useStore((s) => s.spatialLabel);
  const [view, setView] = useState<View>({ scale: 1, offsetX: 0, offsetY: 0 });
  const [edit, setEdit] = useState<{ id: string; coords: [number, number][] } | null>(null);
  const pan = useRef<{ x: number; y: number; v: View } | null>(null);
  const mySet = currentSet();
  const frozen = mySet?.status === 'frozen';

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { setView(fitView(media.width, media.height, size.w, size.h)); }, [media.media_id, media.width, media.height, size.w, size.h]);

  const showImage = img && img.mediaId === media.media_id ? img : null;
  const frameIdx = media.kind === 'video' ? frame : null;
  const visibleSets = project.annotation_sets.filter((s) => s.media_id === media.media_id && (s.annotator_id === annotatorId || project.mode === 'review'));
  const shapes = useMemo(() => visibleSets.flatMap((s) => s.annotations
    .filter((a): a is SpatialAnnotation => a.annotation_type === 'spatial' && a.frame_index === frameIdx)
    .map((a) => ({ a, mine: s.annotator_id === annotatorId && s.status !== 'frozen' }))), [visibleSets, frameIdx, annotatorId]);
  const eventsHere = (mySet?.annotations ?? []).filter((a): a is TemporalAnnotation => a.annotation_type === 'temporal_event' && a.frame_index === frame);
  const labelOf = (id: string) => project.labels.find((l) => l.label_id === id);

  const pointer = (stage: Konva.Stage | null): [number, number] | null => {
    const pos = stage?.getPointerPosition();
    if (!pos) return null;
    const [x, y] = toImage(view, pos.x, pos.y);
    if (x < 0 || y < 0 || x > media.width || y > media.height) return null;
    const [cx, cy] = clampToImage(x, y, media.width, media.height);
    return [roundCoord(cx), roundCoord(cy)];
  };

  const onDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = e.target.getStage();
    const isBg = e.target === stage || e.target.name() === 'frame-image';
    if (e.evt.button === 1 || e.evt.button === 2 || (tool === 'select' && isBg) || e.evt.shiftKey) {
      const pos = stage!.getPointerPosition()!;
      pan.current = { x: pos.x, y: pos.y, v: view };
      if (tool === 'select' && isBg && e.evt.button === 0) actions.select(null);
      return;
    }
    if (frozen) return;
    const p = pointer(stage);
    if (!p) return;
    if (tool === 'bbox') actions.setDraft([p, p]);
  };
  const onMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = e.target.getStage();
    if (pan.current) {
      const pos = stage!.getPointerPosition()!;
      const { x, y, v } = pan.current;
      setView({ ...v, offsetX: v.offsetX + pos.x - x, offsetY: v.offsetY + pos.y - y });
      return;
    }
    if (tool === 'bbox' && draft) {
      const pos = stage!.getPointerPosition()!;
      const [x, y] = toImage(view, pos.x, pos.y);
      const [cx, cy] = clampToImage(x, y, media.width, media.height);
      actions.setDraft([draft[0], [roundCoord(cx), roundCoord(cy)]]);
    }
  };
  const onUp = () => {
    if (pan.current) { pan.current = null; return; }
    if (tool === 'bbox' && draft) {
      const [[x0, y0], [x1, y1]] = draft;
      if (Math.abs(x1 - x0) > 1 && Math.abs(y1 - y0) > 1) actions.addSpatial('bbox', bboxNormalize(draft));
      else actions.setDraft(null);
    }
  };
  const onClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0 || frozen || e.evt.shiftKey) return;
    const p = pointer(e.target.getStage());
    if (!p) return;
    if (tool === 'point') actions.addSpatial('point', [p]);
    if (tool === 'polyline' || tool === 'polygon') {
      if (e.evt.detail >= 2) return;                       // second click of a double-click
      actions.setDraft([...(draft ?? []), p]);
    }
  };
  const onDbl = () => {
    if (!draft) return;
    if (tool === 'polyline' && draft.length >= 2) actions.addSpatial('polyline', draft);
    if (tool === 'polygon' && draft.length >= 3) actions.addSpatial('polygon', draft);
  };
  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const pos = e.target.getStage()!.getPointerPosition();
    if (!pos) return;
    setView((v) => zoomAt(v, Math.exp(-e.evt.deltaY * 0.0015), pos.x, pos.y));
  };

  const sw = 2 / view.scale;
  const r = 5 / view.scale;
  const fs = 12 / view.scale;
  const flat = (c: [number, number][]) => c.flat();
  const activeLabel = spatialLabel ? labelOf(spatialLabel) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-900 px-2 py-1 text-xs">
        {TOOLS.map((t) => (
          <button key={t.id} className={`btn ${tool === t.id ? 'btn-primary' : ''}`} onClick={() => actions.setTool(t.id)} data-testid={`tool-${t.id}`} title={`${t.label} (${t.key})`}>
            {t.label} <span className="kbd">{t.key}</span>
          </button>
        ))}
        <span className="ml-2 text-zinc-400">Label:</span>
        <select className="field !w-56" value={spatialLabel ?? ''} onChange={(e) => actions.setSpatialLabel(e.target.value || null)} data-testid="spatial-label-select">
          <option value="">(choose a spatial label)</option>
          {project.labels.filter((l) => l.annotation_type === 'spatial').map((l) => <option key={l.label_id} value={l.label_id}>{l.name} [{l.geometry_types.join('/')}]</option>)}
        </select>
        {activeLabel && tool !== 'select' && !activeLabel.geometry_types.includes(tool as never) && <span className="text-amber-400">label is usually a {activeLabel.geometry_types.join('/')}</span>}
        <button className="btn ml-auto" onClick={() => setView(fitView(media.width, media.height, size.w, size.h))} data-testid="zoom-fit">Fit</button>
        <span className="w-14 text-right font-mono text-zinc-400" data-testid="zoom-level">{Math.round(view.scale * 100)}%</span>
      </div>
      <div ref={wrap} className="relative min-h-0 flex-1 overflow-hidden bg-black" data-testid="viewer" onContextMenu={(e) => e.preventDefault()}>
        <Stage width={size.w} height={size.h} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onClick={onClick} onDblClick={onDbl} onWheel={onWheel}
          style={{ cursor: tool === 'select' ? 'grab' : 'crosshair' }}>
          <Layer>
            <Group x={view.offsetX} y={view.offsetY} scaleX={view.scale} scaleY={view.scale}>
              {showImage && <KImage name="frame-image" image={showImage.bitmap as unknown as HTMLImageElement} x={0} y={0} width={media.width} height={media.height} imageSmoothingEnabled={view.scale < 2} />}
              <Rect x={0} y={0} width={media.width} height={media.height} stroke="#3f3f46" strokeWidth={sw} listening={false} />
              {shapes.map(({ a, mine }) => {
                const l = labelOf(a.label);
                const color = l?.color ?? '#ffffff';
                const sel = a.annotation_id === selectedId;
                const coords = edit?.id === a.annotation_id ? edit.coords : a.coordinates;
                const common = {
                  stroke: color, strokeWidth: sel ? sw * 1.8 : sw, opacity: mine ? 1 : 0.55, dash: mine ? undefined : [6 / view.scale, 4 / view.scale],
                  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => { if (tool === 'select') { e.cancelBubble = true; actions.select(a.annotation_id); } },
                };
                return (
                  <Group key={a.annotation_id}>
                    {a.geometry_type === 'point' && <Circle x={coords[0][0]} y={coords[0][1]} radius={r * 1.2} fill={color} {...common} />}
                    {a.geometry_type === 'polyline' && <Line points={flat(coords)} {...common} hitStrokeWidth={10 / view.scale} />}
                    {a.geometry_type === 'polygon' && <Line points={flat(coords)} closed fill={`${color}33`} {...common} />}
                    {a.geometry_type === 'bbox' && <Rect x={coords[0][0]} y={coords[0][1]} width={coords[1][0] - coords[0][0]} height={coords[1][1] - coords[0][1]} fill={`${color}22`} {...common} />}
                    <Text x={coords[0][0] + r * 1.5} y={coords[0][1] - fs * 1.4} text={l?.name ?? a.label} fontSize={fs} fill={color} listening={false} />
                    {sel && mine && tool === 'select' && coords.map(([x, y], i) => (
                      <Circle key={i} x={x} y={y} radius={r} fill="#fff" stroke={color} strokeWidth={sw} draggable
                        onDragMove={(e) => {
                          const [cx, cy] = clampToImage(e.target.x(), e.target.y(), media.width, media.height);
                          const next = coords.map((c, j) => (j === i ? [roundCoord(cx), roundCoord(cy)] : c)) as [number, number][];
                          setEdit({ id: a.annotation_id, coords: next });
                        }}
                        onDragEnd={() => {
                          if (edit && edit.id === a.annotation_id) actions.updateSelected({ coordinates: a.geometry_type === 'bbox' ? bboxNormalize(edit.coords) : edit.coords } as never);
                          setEdit(null);
                        }} />
                    ))}
                  </Group>
                );
              })}
              {draft && (tool === 'polyline' || tool === 'polygon') && (
                <>
                  <Line points={flat(draft)} stroke="#38bdf8" strokeWidth={sw} closed={false} dash={[6 / view.scale, 4 / view.scale]} listening={false} />
                  {draft.map(([x, y], i) => <Circle key={i} x={x} y={y} radius={r * 0.8} fill="#38bdf8" listening={false} />)}
                </>
              )}
              {draft && tool === 'bbox' && (
                <Rect x={Math.min(draft[0][0], draft[1][0])} y={Math.min(draft[0][1], draft[1][1])} width={Math.abs(draft[1][0] - draft[0][0])} height={Math.abs(draft[1][1] - draft[0][1])} stroke="#38bdf8" strokeWidth={sw} dash={[6 / view.scale, 4 / view.scale]} listening={false} />
              )}
            </Group>
          </Layer>
        </Stage>
        <div className="pointer-events-none absolute left-2 top-2 flex flex-col gap-1 text-xs">
          {media.kind === 'video' && (
            <span className={`rounded px-2 py-0.5 font-mono ${showImage?.exact ? 'bg-emerald-900/80' : 'bg-amber-700/90'}`} data-testid="frame-badge">
              frame {showImage ? showImage.index : '…'}{loading ? ' · decoding' : ''} · {showImage?.exact ? 'EXACT (WebCodecs)' : 'APPROXIMATE'}
            </span>
          )}
          {eventsHere.map((e) => (
            <span key={e.annotation_id} className="rounded px-2 py-0.5 font-semibold text-black" style={{ background: labelOf(e.label)?.color }}>{e.label.replace('_', '-')} here</span>
          ))}
          {frozen && <span className="rounded bg-violet-800 px-2 py-0.5">🔒 set frozen: read-only</span>}
          {draft && (tool === 'polyline' || tool === 'polygon') && <span className="rounded bg-zinc-800/90 px-2 py-0.5">click to add vertices · double-click or Enter to finish · Esc cancels</span>}
        </div>
        {media.video?.frame_accuracy === 'approximate' && (
          <div className="absolute bottom-2 left-2 right-2 rounded border border-amber-500 bg-amber-950/90 p-2 text-xs" data-testid="approx-warning">
            ⚠ Frame-level accuracy is NOT guaranteed for this file: the browser’s video element chooses the displayed frame. Create a frame-indexable copy (see docs/MEDIA_PREPROCESSING.md) before scientific annotation.
          </div>
        )}
      </div>
    </div>
  );
}
