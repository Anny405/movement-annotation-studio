import { useEffect, useState } from 'react';
import { agreementReport } from '../core/agreementReport';
import { EventFlag, type Annotation } from '../core/schema';
import { validateSet, windowsOf } from '../core/validate';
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
      {found ? <AnnotationEditor key={found.ann.annotation_id} ann={found.ann} frozen={found.set.status === 'frozen'} readOnly={found.set.annotator_id !== useStore.getState().annotatorId} /> : <MediaPanel />}
      <SetPanel />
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
  useEffect(() => setFrameText(String(ann.frame_index ?? '')), [ann.frame_index]);
  const coordsKey = ann.annotation_type === 'spatial' ? JSON.stringify(ann.coordinates) : '';
  useEffect(() => setCoordText(coordsKey), [coordsKey]);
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
      <Row k="Visibility"><Sel value={ann.visibility} options={['visible', 'partially_occluded', 'occluded'] as const} disabled={ro} onChange={(v) => v && upd({ visibility: v })} testid="ann-visibility" /></Row>
      <Row k="Confidence"><Sel value={ann.confidence} options={['certain', 'plus_minus_1_frame', 'plus_minus_2_frames', 'ambiguous'] as const} disabled={ro} onChange={(v) => v && upd({ confidence: v })} testid="ann-confidence" /></Row>
      {ann.annotation_type === 'temporal_event' && <UncertaintyRange ann={ann} ro={ro} />}
      {ann.annotation_type === 'temporal_event' && (
        <Row k="Flags">
          <span className="flex flex-wrap gap-x-2 gap-y-0.5" data-testid="ann-flags">
            {EventFlag.options.map((f) => (
              <label key={f} className="flex items-center gap-1 text-[10px] text-zinc-300">
                <input type="checkbox" disabled={ro} checked={ann.flags.includes(f)} data-testid={`flag-${f}`}
                  onChange={(e) => upd({ flags: e.target.checked ? [...ann.flags, f] : ann.flags.filter((x) => x !== f) } as never)} />{f}
              </label>
            ))}
          </span>
        </Row>
      )}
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

function UncertaintyRange({ ann, ro }: { ann: Extract<Annotation, { annotation_type: 'temporal_event' }>; ro: boolean }) {
  const frame = useStore((s) => s.frame);
  const [lo, setLo] = useState(ann.earliest_frame === null ? '' : String(ann.earliest_frame));
  const [hi, setHi] = useState(ann.latest_frame === null ? '' : String(ann.latest_frame));
  useEffect(() => setLo(ann.earliest_frame === null ? '' : String(ann.earliest_frame)), [ann.earliest_frame]);
  useEffect(() => setHi(ann.latest_frame === null ? '' : String(ann.latest_frame)), [ann.latest_frame]);
  const commitRange = (l: string, h: string) => {
    const v = (x: string) => (x.trim() === '' ? null : Number(x));
    const L = v(l);
    const H = v(h);
    if ((L !== null && !Number.isInteger(L)) || (H !== null && !Number.isInteger(H))) return;
    if (L !== ann.earliest_frame || H !== ann.latest_frame) actions.updateSelected({ earliest_frame: L, latest_frame: H } as never);
    // show what is actually stored (a refused edit snaps back)
    const now = findAnnotation(useStore.getState().project, ann.annotation_id)?.ann as typeof ann | undefined;
    if (now) { setLo(now.earliest_frame === null ? '' : String(now.earliest_frame)); setHi(now.latest_frame === null ? '' : String(now.latest_frame)); }
  };
  return (
    <Row k="Earliest / latest">
      <span className="flex items-center gap-1">
        <input className="field !w-12 font-mono" disabled={ro} value={lo} placeholder="—" onChange={(e) => setLo(e.target.value)} onBlur={() => commitRange(lo, hi)} data-testid="ann-earliest" />
        <button className="btn px-1" disabled={ro} title="use current frame" onClick={() => { setLo(String(frame)); commitRange(String(frame), hi); }} data-testid="ann-earliest-current">⇤</button>
        <input className="field !w-12 font-mono" disabled={ro} value={hi} placeholder="—" onChange={(e) => setHi(e.target.value)} onBlur={() => commitRange(lo, hi)} data-testid="ann-latest" />
        <button className="btn px-1" disabled={ro} title="use current frame" onClick={() => { setHi(String(frame)); commitRange(lo, String(frame)); }} data-testid="ann-latest-current">⇥</button>
      </span>
      <span className="text-[10px] text-zinc-500">plausible frame range when uncertain (inclusive)</span>
    </Row>
  );
}

function SetPanel() {
  const project = useStore((s) => s.project)!;
  useStore((s) => s.activeMediaId);
  useStore((s) => s.annotatorId);
  const set = currentSet();
  const media = currentMedia();
  if (!set || !media || media.kind !== 'video') return null;
  const ro = set.status === 'frozen';
  const issues = validateSet(set, media, { study: Boolean(project.study) });
  const errors = issues.filter((i) => i.level === 'error');
  const status = set.status === 'frozen' ? 'frozen' : set.completion.status;
  const n = media.video!.frame_count;
  const num = (v: number, f: (x: number) => void) => (
    <input className="field !w-14 font-mono" defaultValue={v} disabled={ro} onBlur={(e) => { const k = Number(e.target.value); if (Number.isInteger(k) && k !== v) f(k); }} />
  );
  return (
    <section className="border-b border-zinc-800 p-3 text-xs" data-testid="set-panel">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="panel-title">My set</h3>
        <span className={`rounded px-1.5 py-0.5 text-[10px] ${status === 'frozen' ? 'bg-violet-800' : status === 'complete' ? 'bg-emerald-800' : 'bg-zinc-700'}`} data-testid="set-status">{status}</span>
        {set.status !== 'frozen' && (set.completion.status === 'complete'
          ? <button className="btn ml-auto" onClick={actions.reopenSet} data-testid="reopen-set">Re-open</button>
          : <button className="btn btn-primary ml-auto" disabled={errors.length > 0 || !windowsOf(set).length} onClick={actions.markComplete} data-testid="mark-complete"
              title="Declare: all observable events inside the windows are annotated">Mark complete</button>)}
      </div>
      <p className="mb-2 text-[10px] text-zinc-500">
        {set.completion.status === 'complete' ? 'Inside the windows (outside unobservable intervals) a missing event means it did not occur.'
          : 'Not complete: a missing event means “not yet annotated”, never “did not occur”.'}
      </p>
      <div className="mb-1 text-zinc-400">Analysis windows (frames, inclusive)</div>
      {set.analysis_windows.length === 0 && <p className="text-amber-400" data-testid="no-windows">none — press W at the first and last frame</p>}
      <ul className="space-y-1" data-testid="window-list">
        {set.analysis_windows.map((w) => (
          <li key={w.window_id} className="flex items-center gap-1">
            {num(w.start_frame, (k) => actions.updateWindow(set.set_id, w.window_id, { start_frame: k }))}–
            {num(w.end_frame, (k) => actions.updateWindow(set.set_id, w.window_id, { end_frame: k }))}
            <span className="text-zinc-500">/{n - 1}</span>
            <button className="btn px-1" onClick={() => actions.seek(w.start_frame)}>go</button>
            <button className="btn btn-danger ml-auto px-1" disabled={ro} onClick={() => actions.deleteWindow(set.set_id, w.window_id)}>✕</button>
          </li>
        ))}
      </ul>
      <div className="mb-1 mt-2 text-zinc-400">Unobservable intervals</div>
      {set.unobservable_intervals.length === 0 && <p className="text-zinc-500">none</p>}
      <ul className="space-y-1" data-testid="interval-list">
        {set.unobservable_intervals.map((iv) => (
          <li key={iv.interval_id} className="rounded border border-zinc-800 p-1">
            <div className="flex items-center gap-1">
              {num(iv.start_frame, (k) => actions.updateInterval(set.set_id, iv.interval_id, { start_frame: k }))}–
              {num(iv.end_frame, (k) => actions.updateInterval(set.set_id, iv.interval_id, { end_frame: k }))}
              <select className="field" disabled={ro} value={iv.reason} onChange={(e) => actions.updateInterval(set.set_id, iv.interval_id, { reason: e.target.value as never })}>
                {['not_visible', 'out_of_frame', 'not_annotatable', 'turn_or_stop', 'other'].map((r) => <option key={r}>{r}</option>)}
              </select>
              <button className="btn btn-danger px-1" disabled={ro} onClick={() => actions.deleteInterval(set.set_id, iv.interval_id)}>✕</button>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-400">
              {iv.event_types.map((t) => (t === 'initial_contact' ? 'IC' : 'TO')).join('+')} · {iv.side ?? iv.camera_side ?? 'both sides'}
              <input className="field ml-1" placeholder="note" defaultValue={iv.note} disabled={ro} onBlur={(e) => e.target.value !== iv.note && actions.updateInterval(set.set_id, iv.interval_id, { note: e.target.value })} />
            </div>
          </li>
        ))}
      </ul>
      <div className="mb-1 mt-2 text-zinc-400">Checks ({errors.length} error{errors.length === 1 ? '' : 's'}, {issues.length - errors.length} warning{issues.length - errors.length === 1 ? '' : 's'})</div>
      <ul className="max-h-32 space-y-0.5 overflow-y-auto" data-testid="set-issues">
        {issues.map((i, k) => (
          <li key={k} className={i.level === 'error' ? 'text-red-400' : 'text-amber-300'} data-testid={`issue-${i.code}`}>
            {i.level === 'error' ? '✕' : '!'} {i.message}
          </li>
        ))}
        {issues.length === 0 && <li className="text-emerald-400">no issues</li>}
      </ul>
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
      <Row k="Near limb">
        <select className="field" value={media.near_limb_anatomical ?? ''} onChange={(e) => actions.setMediaNearLimb(media.media_id, (e.target.value || null) as never)} data-testid="near-limb">
          <option value="">unknown</option><option value="left">left foot is nearer the camera</option><option value="right">right foot is nearer the camera</option>
        </select>
      </Row>
      <Row k="Applicability">
        <select className="field" value={media.applicability.status} data-testid="applicability"
          onChange={(e) => { const st = e.target.value as 'applicable' | 'not_applicable'; const r = st === 'not_applicable' ? window.prompt('Why is this video not applicable? (e.g. wrong view, person turns, out of frame)') ?? '' : ''; actions.setApplicability(media.media_id, st, r); }}>
          <option value="applicable">applicable</option><option value="not_applicable">not applicable</option>
        </select>
        {media.applicability.status === 'not_applicable' && <span className="text-[10px] text-amber-400">{media.applicability.reason}</span>}
      </Row>
      {media.consent_reference && <Row k="Consent ref."><span className="text-[10px]">{media.consent_reference}</span></Row>}
      {media.study_clip_id && <Row k="Study clip"><span className="font-mono text-[10px]">{media.study_clip_id}</span></Row>}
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
  let rep: ReturnType<typeof agreementReport> | null = null;
  let err = '';
  try {
    rep = agreementReport(project, A.media_id, A, B, tol);
  } catch (e) {
    err = (e as Error).message;
  }
  const rows = rep ? [
    ...rep.pairs.map((q) => ({ key: `p${q.a_id}`, label: q.label, a: q.frame_a as number | null, b: q.frame_b as number | null, d: q.d_frames as number | null, ms: q.d_ms as number | null, kind: q.d_frames === 0 ? 'exact' : 'pair' })),
    ...rep.disagreements.filter((d) => d.category !== 'one_frame' && d.category !== 'two_plus_frames').map((d, i) => ({ key: `d${i}`, label: d.label, a: d.frame_a, b: d.frame_b, d: null, ms: null, kind: d.category })),
  ].sort((x, y) => ((x.a ?? x.b)! - (y.a ?? y.b)!)) : [];
  const xs = rep?.exclusion_summary;
  return (
    <section className="border-t border-zinc-800 p-3 text-xs" data-testid="review-panel">
      <h3 className="panel-title mb-2">Review (A − B)</h3>
      <div className="mb-2 flex gap-1">
        <select className="field" value={ia} onChange={(e) => setA(Number(e.target.value))}>{sets.map((s, i) => <option key={s.set_id} value={i}>{s.annotator_id}{s.status === 'frozen' ? ' 🔒' : ''}</option>)}</select>
        <select className="field" value={ib} onChange={(e) => setB(Number(e.target.value))}>{sets.map((s, i) => <option key={s.set_id} value={i}>{s.annotator_id}{s.status === 'frozen' ? ' 🔒' : ''}</option>)}</select>
        <input className="field !w-14" type="number" min={0} value={tol} onChange={(e) => setTol(Number(e.target.value))} title="matching tolerance (frames)" data-testid="review-tolerance" />
      </div>
      {err && <p className="text-amber-400">{err}</p>}
      <p className="mb-1 text-[10px] text-zinc-500">Same rules as the agreement report: comparison window = window intersection; events in either rater's unobservable intervals are excluded; ambiguous events are listed, not timed.</p>
      <table className="w-full font-mono text-[11px]" data-testid="review-table">
        <thead><tr className="text-zinc-500"><th className="text-left">label</th><th>A</th><th>B</th><th>Δfr</th><th>Δms</th><th className="text-left">kind</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`cursor-pointer border-t border-zinc-800 ${r.kind === 'pair' ? 'text-orange-300' : r.kind === 'exact' ? '' : 'text-amber-400'}`}
              onClick={() => actions.seek((r.a ?? r.b)!)}>
              <td>{r.label}</td><td className="text-center">{r.a ?? '—'}</td><td className="text-center">{r.b ?? '—'}</td>
              <td className="text-center">{r.d ?? ''}</td><td className="text-center">{r.ms ?? ''}</td><td className="text-[10px]">{r.kind}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {xs && (
        <p className="mt-1 text-[10px] text-zinc-400" data-testid="review-excluded">
          Excluded: {Object.entries(xs.events).map(([k, v]) => `${k} ${v.excluded_outside_comparison_window + v.excluded_unobservable}/${v.events_total} events`).join(' · ')}
          {' · '}comparison window {xs.frames.comparison_window} frames, {xs.frames.unobservable_any_scope_in_comparison} unobservable
        </p>
      )}
      <div className="mt-2 flex items-center gap-1">
        <button className="btn btn-primary" onClick={() => actions.exportAgreementReport(A.set_id, B.set_id, tol)} data-testid="export-agreement">Agreement report (MD + JSON + CSV)</button>
      </div>
      <div className="mt-2 space-y-1" data-testid="review-status">
        {sets.map((s) => (
          <div key={s.set_id} className="flex items-center gap-1">
            <span className="w-20 truncate">{s.annotator_id}</span>
            <span className="text-[10px] text-zinc-500">{s.status}{s.completion.status === 'complete' ? ' · complete' : ''}</span>
            <select className="field ml-auto !w-28" value={s.review?.status ?? 'not_reviewed'} onChange={(e) => actions.setReview(s.set_id, e.target.value as never)} data-testid={`review-${s.annotator_id}`}>
              <option value="not_reviewed">not reviewed</option><option value="in_review">in review</option><option value="reviewed">reviewed</option>
            </select>
          </div>
        ))}
      </div>
      <p className="mt-1 text-[10px] text-zinc-500">Review aid only; no acceptance threshold is applied. The pre-registered X1 statistics run in the research pipeline on the Movement Health exports.</p>
    </section>
  );
}
