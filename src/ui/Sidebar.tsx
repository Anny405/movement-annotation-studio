import { useEffect, useRef, useState } from 'react';
import { findSet } from '../core/project';
import type { LabelDef } from '../core/schema';
import * as db from '../storage/db';
import { actions, toast, useStore } from '../state/store';
import { StudyPanel } from './StudyPanel';

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="border-b border-zinc-800 p-3">
      <div className="mb-2 flex items-center"><h3 className="panel-title">{title}</h3><div className="ml-auto">{right}</div></div>
      {children}
    </section>
  );
}

export function Sidebar() {
  const p = useStore((s) => s.project)!;
  const annotatorId = useStore((s) => s.annotatorId);
  const activeMediaId = useStore((s) => s.activeMediaId);
  const status = useStore((s) => s.mediaStatus);
  const spatialLabel = useStore((s) => s.spatialLabel);
  const mediaInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const mergeInput = useRef<HTMLInputElement>(null);
  const relinkInput = useRef<HTMLInputElement>(null);
  const [relinkId, setRelinkId] = useState<string | null>(null);
  const [newAnn, setNewAnn] = useState('');
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof db.storageEstimate>>>(null);
  const [labelForm, setLabelForm] = useState(false);
  useEffect(() => { db.storageEstimate().then(setStorage); }, [p.media.length]);

  const blinded = p.mode === 'blinded_annotator';
  return (
    <aside className="min-h-0 overflow-y-auto bg-zinc-925 bg-zinc-900/40" data-testid="sidebar">
      <Section title="Project" right={<button className="btn" onClick={() => useStore.setState({ project: null })} data-testid="close-project">Close</button>}>
        <div className="flex flex-wrap gap-1">
          <button className="btn" onClick={() => projectInput.current?.click()}>Open file…</button>
          <input ref={projectInput} type="file" accept=".json,application/json" hidden data-testid="project-import-input"
            onChange={async (e) => { const f = e.target.files?.[0]; if (f) await actions.importProjectText(await f.text(), 'open'); e.target.value = ''; }} />
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">ID {p.project_id.slice(0, 16)}… · schema {p.schema_version}</p>
      </Section>

      <Section title="Annotator">
        <select className="field" value={annotatorId ?? ''} onChange={(e) => actions.setAnnotator(e.target.value)} data-testid="annotator-select">
          {p.annotators.map((a) => <option key={a.annotator_id} value={a.annotator_id}>{a.annotator_id}{a.role !== 'annotator' ? ` (${a.role})` : ''}</option>)}
        </select>
        {!blinded && (
          <div className="mt-2 flex gap-1">
            <input className="field" placeholder="new pseudonymous ID" value={newAnn} onChange={(e) => setNewAnn(e.target.value)} data-testid="new-annotator" />
            <button className="btn" disabled={!/^[A-Za-z0-9_-]{1,40}$/.test(newAnn)} data-testid="add-annotator"
              onClick={() => { actions.addAnnotator({ annotator_id: newAnn, display_name: '', role: 'annotator' }); setNewAnn(''); }}>Add</button>
          </div>
        )}
        <p className="mt-2 text-[11px] text-zinc-500">
          {blinded ? 'Blinded package: other annotators’ data are not in this file.' : 'Switching annotator only changes which set you edit. For independent study annotation, give each annotator a blinded package (Study section).'}
        </p>
      </Section>

      <StudyPanel />

      <Section title="Media" right={<button className="btn" onClick={() => mediaInput.current?.click()} data-testid="import-media">Import…</button>}>
        <input ref={mediaInput} type="file" multiple accept="video/*,image/*,.mov,.mp4,.m4v" hidden data-testid="media-input"
          onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ''; actions.importFiles(fs); }} />
        <input ref={relinkInput} type="file" accept="video/*,image/*,.mov,.mp4,.m4v" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && relinkId) actions.relinkMedia(relinkId, f); }} />
        {p.media.length === 0 && <p className="text-xs text-zinc-500">No media yet.</p>}
        <ul className="space-y-1" data-testid="media-list">
          {p.media.map((m) => {
            const s = annotatorId ? findSet(p, m.media_id, annotatorId) : undefined;
            const st = status[m.media_id]?.state ?? 'loading';
            const acc = m.video?.frame_accuracy;
            return (
              <li key={m.media_id}>
                <button className={`w-full rounded border px-2 py-1.5 text-left ${m.media_id === activeMediaId ? 'border-sky-500 bg-sky-950/40' : 'border-zinc-800 hover:bg-zinc-800'}`}
                  onClick={() => actions.selectMedia(m.media_id)} data-testid={`media-item-${m.clip_id}`}>
                  <div className="truncate">{m.kind === 'video' ? '🎞' : '🖼'} {m.file_name}</div>
                  <div className="flex flex-wrap gap-x-2 text-[10px] text-zinc-400">
                    <span>{m.width}×{m.height}</span>
                    {m.video && <span>{m.video.frame_count} fr · {m.video.nominal_fps} fps{m.video.variable_frame_rate ? ' · VFR' : ''}</span>}
                    {acc && <span className={acc === 'exact_decode' ? 'text-emerald-400' : 'text-amber-400'}>{acc === 'exact_decode' ? 'frame-exact' : 'APPROXIMATE'}</span>}
                    <span>{s ? `${s.annotations.length} ann · ${s.status === 'frozen' ? '🔒 frozen' : 'in progress'}` : 'not started'}</span>
                    {st !== 'ready' && <span className={st === 'error' ? 'text-red-400' : 'text-amber-400'}>{st}</span>}
                  </div>
                </button>
                {(st === 'missing' || st === 'error') && (
                  <button className="btn mt-1 w-full" onClick={() => { setRelinkId(m.media_id); relinkInput.current?.click(); }}>Relink original file…</button>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Labels" right={<button className="btn" onClick={() => setLabelForm((v) => !v)} data-testid="add-label-toggle">+ Label</button>}>
        <ul className="space-y-0.5 text-xs">
          {p.labels.map((l) => (
            <li key={l.label_id}>
              <button className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left ${spatialLabel === l.label_id ? 'bg-zinc-800 ring-1 ring-sky-500' : 'hover:bg-zinc-800'}`}
                onClick={() => l.annotation_type === 'temporal_event' ? actions.addEvent(l.label_id) : actions.setSpatialLabel(l.label_id)}
                title={l.description} data-testid={`label-${l.label_id}`}>
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: l.color }} />
                <span className="truncate">{l.name}</span>
                <span className="ml-auto text-[10px] text-zinc-500">{l.annotation_type === 'temporal_event' ? `event · ${p.settings.shortcuts[`label:${l.label_id}`] ?? ''}` : l.geometry_types.join('/')}</span>
              </button>
            </li>
          ))}
        </ul>
        {labelForm && <LabelForm onDone={() => setLabelForm(false)} />}
        <p className="mt-2 text-[11px] text-zinc-500">Spatial labels describe what is visible (or explicitly estimated); they are not claims about internal anatomy.</p>
      </Section>

      <Section title="Study workflow">
        <div className="flex flex-col gap-1">
          <button className="btn" onClick={actions.freezeActiveSet} data-testid="freeze-set">Freeze my set for this media…</button>
          {!blinded && p.annotators.map((a) => (
            <button key={a.annotator_id} className="btn" onClick={() => actions.exportBlindedPackage(a.annotator_id)} data-testid={`blinded-${a.annotator_id}`}>Export blinded package for {a.annotator_id}</button>
          ))}
          {!blinded && <button className="btn" onClick={() => mergeInput.current?.click()} data-testid="merge-review">Import annotator package for review…</button>}
          <input ref={mergeInput} type="file" accept=".json,application/json" hidden data-testid="merge-input"
            onChange={async (e) => { const f = e.target.files?.[0]; if (f) await actions.importProjectText(await f.text(), 'merge'); e.target.value = ''; }} />
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">Frozen sets cannot be edited; their SHA-256 is verified on every import.</p>
      </Section>

      <Section title="Local storage">
        {storage ? (
          <p className="text-[11px] text-zinc-400">{(storage.usage / 1e6).toFixed(1)} MB used of ~{(storage.quota / 1e9).toFixed(1)} GB · {storage.persisted ? 'persistent' : 'may be evicted by the browser'}</p>
        ) : <p className="text-[11px] text-zinc-500">Storage estimate unavailable.</p>}
        {storage && !storage.persisted && <button className="btn mt-1" onClick={async () => toast(await db.requestPersistence() ? 'ok' : 'warn', 'Persistent storage ' + ((await db.storageEstimate())?.persisted ? 'granted' : 'not granted by the browser'))}>Request persistent storage</button>}
        <p className="mt-1 text-[11px] text-zinc-500">Local copies disappear if site data is cleared. Export a project file regularly.</p>
      </Section>
    </aside>
  );
}

function LabelForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'spatial' | 'temporal_event'>('spatial');
  const [geom, setGeom] = useState<'point' | 'polyline' | 'polygon' | 'bbox'>('polygon');
  const [basis, setBasis] = useState<NonNullable<LabelDef['basis']>>('visible_surface');
  const [color, setColor] = useState('#14b8a6');
  const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return (
    <div className="mt-2 space-y-1 rounded border border-zinc-700 p-2" data-testid="label-form">
      <input className="field" placeholder="Label name, e.g. Navicular (apparent)" value={name} onChange={(e) => setName(e.target.value)} data-testid="label-name" />
      <div className="flex gap-1">
        <select className="field" value={kind} onChange={(e) => setKind(e.target.value as never)}><option value="spatial">spatial</option><option value="temporal_event">temporal event</option></select>
        {kind === 'spatial' && <select className="field" value={geom} onChange={(e) => setGeom(e.target.value as never)} data-testid="label-geometry">{['point', 'polyline', 'polygon', 'bbox'].map((g) => <option key={g}>{g}</option>)}</select>}
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-6 w-8 bg-transparent" />
      </div>
      {kind === 'spatial' && (
        <select className="field" value={basis} onChange={(e) => setBasis(e.target.value as never)}>
          <option value="visible_surface">visible surface / contour</option><option value="visible_landmark">visible landmark</option>
          <option value="estimated_joint_center">estimated joint centre</option><option value="inferred_internal">inferred internal structure</option>
        </select>
      )}
      <button className="btn btn-primary" disabled={!id} data-testid="label-save" onClick={() => {
        actions.addLabel({ label_id: id, name: name.trim(), annotation_type: kind, color, shortcut: null, event_type: kind === 'temporal_event' ? 'other' : null,
          side: null, geometry_types: kind === 'spatial' ? [geom] : [], basis: kind === 'spatial' ? basis : null, description: '' });
        if (kind === 'spatial') actions.setSpatialLabel(id);
        onDone();
      }}>Add label</button>
    </div>
  );
}
