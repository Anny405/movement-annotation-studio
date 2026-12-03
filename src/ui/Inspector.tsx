import { useEffect, useState } from 'react';
import { reviewPairs } from '../core/review';
import type { Annotation } from '../core/schema';
import { actions, currentMedia, currentSet, findAnnotation, useStore } from '../state/store';

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <label className="grid grid-cols-[96px_1fr] items-center gap-2 py-0.5 text-xs"><span className="text-zinc-400">{k}</span><span className="min-w-0">{children}</span></label>
);

function Sel<T extends string>({ value, options, onChange, disabled, testid }: { value: T | null; options: readonly T[]; onChange: (v: T | null) => void; disabled?: boolean; testid?: string }) {
  return (
    <select className="field" value={value ?? ''} disabled={disabled} onChange={(e) => onChange((e.target.value || null) as T | null)} data-testid={testid}>
      <option value="">—</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

export function Inspector() {
  const project = useStore((s) => s.project)!;
  const selectedId = useStore((s) => s.selectedId);
  useStore((s) => s.activeMediaId);
  useStore((s) => s.annotatorId);
  const found = findAnnotation(project, selectedId);
  return (
    <aside className="min-h-0 overflow-y-auto bg-zinc-900/40" data-testid="inspector">
      {found ? <AnnotationEditor key={found.ann.annotation_id + found.ann.updated_at} ann={found.ann} frozen={found.set.status === 'frozen'} readOnly={found.set.annotator_id !== useStore.getState().annotatorId} /> : <MediaPanel />}
      <AnnotationList />
      {project.mode === 'review' && <ReviewPanel />}
    </aside>
  );
}

function AnnotationEditor({ ann, frozen, readOnly }: { ann: Annotation; frozen: boolean; readOnly: boolean }) {
  const project = useStore((s) => s.project)!;
  const media = project.media.find((m) => m.media_id === ann.media_id)!;
  const ro = frozen || readOnly;
  const [notes, setNotes] = useState(ann.notes);
  const [frameText, setFrameText] = useState(String(ann.frame_index ?? ''));
  const [coordText, setCoordText] = useState(ann.annotation_type === 'spatial' ? JSON.stringify(ann.coordinates) : '');
  useEffect(() => setNotes(ann.notes), [ann.notes]);
  const upd = (patch: Partial<Annotation>) => actions.updateSelected(patch);
  const labels = project.labels.filter((l) => l.annotation_type === ann.annotation_type);
  const ts = ann.timestamp_s;
  return (
    <section className="border-b border-zinc-800 p-3" data-testid="annotation-editor">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="panel-title">{ann.annotation_type === 'temporal_event' ? 'Temporal event' : `Spatial · ${ann.geometry_type}`}</h3>
        {frozen && <span className="rounded bg-violet-800 px-1 text-[10px]">frozen</span>}
        {readOnly && !frozen && <span className="rounded bg-zinc-700 px-1 text-[10px]">other annotator</span>}
        <button className="btn btn-danger ml-auto" disabled={ro} onClick={actions.deleteSelected} data-testid="delete-annotation">Delete</button>
      </div>
      <Row k="ID"><span className="font-mono text-[10px] text-zinc-300" data-testid="ann-id">{ann.annotation_id}</span></Row>
      <Row k="Label">
        <select className="field" value={ann.label} disabled={ro} onChange={(e) => upd({ label: e.target.value })} data-testid="ann-label">
          {labels.map((l) => <option key={l.label_id} value={l.label_id}>{l.name}</option>)}
        </select>
      </Row>
      {ann.frame_index !== null && (
        <Row k="Frame index">
          <form onSubmit={(e) => { e.preventDefault(); const k = Number(frameText); if (Number.isInteger(k)) upd({ frame_index: k }); }}>
            <input className="field font-mono" value={frameText} disabled={ro} onChange={(e) => setFrameText(e.target.value)} onBlur={() => { const k = Number(frameText); if (Number.isInteger(k) && k !== ann.frame_index) upd({ frame_index: k }); }} data-testid="ann-frame" />
          </form>
        </Row>
      )}
      {ts !== null && <Row k="Timestamp"><span className="font-mono" data-testid="ann-timestamp">{ts.toFixed(6)} s</span>{ann.annotation_type === 'temporal_event' && ann.pts_ticks !== null && <span className="ml-1 text-[10px] text-zinc-500">pts {ann.pts_ticks}/{media.video?.timescale}</span>}</Row>}
      <Row k="Frame access"><span className={ann.frame_accuracy === 'exact_decode' ? 'text-emerald-400' : 'text-amber-400'}>{ann.frame_accuracy}</span></Row>
      <Row k="Anatomical side"><Sel value={ann.side} options={['left', 'right', 'unknown'] as const} disabled={ro} onChange={(v) => upd({ side: v })} testid="ann-side" /></Row>
      <Row k="Camera side"><Sel value={ann.camera_side} options={['near', 'far', 'unknown'] as const} disabled={ro} onChange={(v) => upd({ camera_side: v })} testid="ann-camera-side" /></Row>
      <Row k="Visibility"><Sel value={ann.visibility} options={['visible', 'partially_occluded', 'occluded', 'not_observable'] as const} disabled={ro} onChange={(v) => v && upd({ visibility: v })} testid="ann-visibility" /></Row>
      <Row k="Confidence"><Sel value={ann.confidence} options={['certain', 'plus_minus_1_frame', 'plus_minus_2_frames', 'ambiguous'] as const} disabled={ro} onChange={(v) => v && upd({ confidence: v })} testid="ann-confidence" /></Row>
      {ann.annotation_type === 'temporal_event' && ann.event_type === 'initial_contact' && (
        <Row k="Contact type"><Sel value={ann.contact_type} options={['heel', 'flat', 'forefoot', 'unclear'] as const} disabled={ro} onChange={(v) => upd({ contact_type: v } as never)} /></Row>
      )}
      {ann.annotation_type === 'spatial' && (
        <>
          <Row k="Basis"><Sel value={ann.structure_basis} options={['visible_surface', 'visible_landmark', 'estimated_joint_center', 'inferred_internal'] as const} disabled={ro} onChange={(v) => v && upd({ structure_basis: v } as never)} /></Row>
          <Row k="Coordinates">
            <textarea className="field h-20 font-mono text-[10px]" value={coordText} disabled={ro} onChange={(e) => setCoordText(e.target.value)} data-testid="ann-coords"
              onBlur={() => { try { const c = JSON.parse(coordText); if (JSON.stringify(c) !== JSON.stringify(ann.coordinates)) upd({ coordinates: c } as never); } catch { setCoordText(JSON.stringify(ann.coordinates)); } }} />
            <span className="text-[10px] text-zinc-500">source pixels (x→, y↓), image {media.width}×{media.height}</span>
          </Row>
        </>
      )}
      <Row k="Annotator"><span data-testid="ann-annotator">{ann.annotator_id}</span></Row>
      <Row k="Notes"><textarea className="field h-14" value={notes} disabled={ro} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== ann.notes && upd({ notes })} data-testid="ann-notes" /></Row>
      <Row k="Created"><span className="text-[10px] text-zinc-500">{ann.created_at}</span></Row>
      <Row k="Updated"><span className="text-[10px] text-zinc-500">{ann.updated_at}</span></Row>
      {ann.annotation_type === 'temporal_event' && ann.duplicate_override && <p className="text-[10px] text-amber-400">Intentional duplicate (override).</p>}
    </section>
  );
}

function MediaPanel() {
  useStore((s) => s.project);
  useStore((s) => s.activeMediaId);
  const media = currentMedia();
  if (!media) return <section className="border-b border-zinc-800 p-3 text-xs text-zinc-500">Select an annotation to edit it.</section>;
  const v = media.video;
  return (
    <section className="border-b border-zinc-800 p-3 text-xs" data-testid="media-panel">
      <h3 className="panel-title mb-2">Media</h3>
      <Row k="File"><span className="break-all">{media.file_name}</span></Row>
      <Row k="Clip ID"><input className="field" defaultValue={media.clip_id} onBlur={(e) => e.target.value && e.target.value !== media.clip_id && actions.setMediaField(media.media_id, { clip_id: e.target.value })} /></Row>
      <Row k="SHA-256"><span className="font-mono text-[10px] break-all text-zinc-400">{media.sha256}</span></Row>
      <Row k="Resolution">{media.width}×{media.height}</Row>
      {v && (
        <>
          <Row k="Codec">{v.codec} · {v.container}</Row>
          <Row k="Frames">{v.frame_count} · {v.nominal_fps} fps{v.variable_frame_rate ? ' · VARIABLE' : ''}</Row>
          {v.frame_interval_ms && <Row k="Interval ms">{v.frame_interval_ms.min} / {v.frame_interval_ms.median} / {v.frame_interval_ms.max}</Row>}
          <Row k="Timing">{v.frame_timing_source} · timescale {v.timescale}</Row>
          <Row k="Frame access"><span className={v.frame_accuracy === 'exact_decode' ? 'text-emerald-400' : 'text-amber-400'} data-testid="media-accuracy">{v.frame_accuracy}</span> · {v.decoder}</Row>
          {v.edit_list.length > 0 && <Row k="Edit list"><span className="font-mono text-[10px]">{JSON.stringify(v.edit_list)}{v.excluded_samples ? ` · ${v.excluded_samples} excluded` : ''}</span></Row>}
        </>
      )}
      <Row k="Mirror status">
        <select className="field" value={media.mirror_status} onChange={(e) => actions.setMediaField(media.media_id, { mirror_status: e.target.value as never })} data-testid="mirror-status">
          <option value="unknown">unknown</option><option value="confirmed_unmirrored">confirmed unmirrored</option><option value="confirmed_mirrored">confirmed mirrored</option>
        </select>
      </Row>
      <Row k="Verified how"><input className="field" defaultValue={media.mirror_verification} onBlur={(e) => actions.setMediaField(media.media_id, { mirror_verification: e.target.value })} /></Row>
      {media.warnings.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-amber-300">{media.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      <button className="btn mt-2" onClick={() => actions.exportMedia(media.media_id)} title="Saves a copy of the original file; only when you choose to">Export original media file…</button>
    </section>
  );
}

function AnnotationList() {
  const set = currentSet();
  const selectedId = useStore((s) => s.selectedId);
  useStore((s) => s.project);
  useStore((s) => s.activeMediaId);
  useStore((s) => s.annotatorId);
  if (!set) return null;
  return (
    <section className="p-3" data-testid="annotation-list">
      <h3 className="panel-title mb-2">My annotations ({set.annotations.length}){set.status === 'frozen' ? ' · frozen' : ''}</h3>
      {set.content_sha256 && <p className="mb-1 font-mono text-[10px] text-zinc-500">sha256 {set.content_sha256.slice(0, 24)}…</p>}
      <ul className="space-y-0.5 text-xs">
        {set.annotations.map((a) => (
          <li key={a.annotation_id}>
            <button className={`flex w-full gap-2 rounded px-1 py-0.5 text-left ${a.annotation_id === selectedId ? 'bg-sky-900/50' : 'hover:bg-zinc-800'}`}
              onClick={() => { actions.select(a.annotation_id); if (a.frame_index !== null) actions.seek(a.frame_index); }} data-testid={`list-${a.annotation_id}`}>
              <span className="w-12 font-mono text-zinc-400">{a.frame_index ?? '—'}</span>
              <span className="truncate">{a.label}</span>
              <span className="ml-auto text-[10px] text-zinc-500">{a.annotation_type === 'spatial' ? a.geometry_type : a.confidence}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReviewPanel() {
  const project = useStore((s) => s.project)!;
  const media = currentMedia();
  const sets = project.annotation_sets.filter((s) => s.media_id === media?.media_id);
  const [ia, setA] = useState(0);
  const [ib, setB] = useState(1);
  const [tol, setTol] = useState(6);
  if (sets.length < 2) return <section className="border-t border-zinc-800 p-3 text-xs text-zinc-500">Review: import at least two annotators’ packages for this media.</section>;
  const A = sets[Math.min(ia, sets.length - 1)];
  const B = sets[Math.min(ib, sets.length - 1)];
  const pairs = reviewPairs(A, B, tol);
  return (
    <section className="border-t border-zinc-800 p-3 text-xs" data-testid="review-panel">
      <h3 className="panel-title mb-2">Review (A − B)</h3>
      <div className="mb-2 flex gap-1">
        <select className="field" value={ia} onChange={(e) => setA(Number(e.target.value))}>{sets.map((s, i) => <option key={s.set_id} value={i}>{s.annotator_id}{s.status === 'frozen' ? ' 🔒' : ''}</option>)}</select>
        <select className="field" value={ib} onChange={(e) => setB(Number(e.target.value))}>{sets.map((s, i) => <option key={s.set_id} value={i}>{s.annotator_id}{s.status === 'frozen' ? ' 🔒' : ''}</option>)}</select>
        <input className="field w-14" type="number" min={0} value={tol} onChange={(e) => setTol(Number(e.target.value))} title="match tolerance (frames)" />
      </div>
      <table className="w-full font-mono text-[11px]">
        <thead><tr className="text-zinc-500"><th className="text-left">label</th><th>A</th><th>B</th><th>Δfr</th><th>Δms</th></tr></thead>
        <tbody>
          {pairs.map((r, i) => (
            <tr key={i} className={`cursor-pointer border-t border-zinc-800 ${r.dFrames === null ? 'text-amber-400' : Math.abs(r.dFrames) >= 2 ? 'text-orange-300' : ''}`}
              onClick={() => actions.seek((r.a ?? r.b)!.frame_index)}>
              <td>{r.label}</td><td className="text-center">{r.a?.frame_index ?? '—'}</td><td className="text-center">{r.b?.frame_index ?? '—'}</td>
              <td className="text-center">{r.dFrames ?? ''}</td><td className="text-center">{r.dMs ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-zinc-500">Review aid only. The pre-registered X1 statistics run in the research pipeline on the Movement Health export.</p>
    </section>
  );
}
