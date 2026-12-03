import { useRef, useState } from 'react';
import { actions, toast, useStore } from '../state/store';
import { loadSampleVideo, openSampleProject } from './sample';

export function StartScreen() {
  const projects = useStore((s) => s.projects);
  const [name, setName] = useState('X1 pilot');
  const [ann, setAnn] = useState('R1');
  const fileRef = useRef<HTMLInputElement>(null);
  const valid = /^[A-Za-z0-9_-]{1,40}$/.test(ann);
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col justify-center gap-6 p-8">
      <div>
        <h1 className="text-2xl font-semibold">Movement Annotation Studio</h1>
        <p className="mt-1 text-zinc-400">Local-first, frame-indexed annotation of movement video and images. Nothing leaves this browser unless you export it.</p>
      </div>
      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="panel-title mb-3">New project</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-zinc-400">Project name<input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} data-testid="new-project-name" /></label>
          <label className="text-xs text-zinc-400">Annotator ID (pseudonym)<input className="field mt-1" value={ann} onChange={(e) => setAnn(e.target.value)} data-testid="new-project-annotator" /></label>
        </div>
        {!valid && <p className="mt-1 text-xs text-amber-400">Use letters, digits, _ or - (no names).</p>}
        <button className="btn btn-primary mt-3" disabled={!valid || !name.trim()} data-testid="create-project"
          onClick={() => actions.newProject(name.trim(), { annotator_id: ann, display_name: '', role: 'annotator' })}>Create project</button>
      </section>
      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="panel-title mb-3">Open</h2>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => fileRef.current?.click()} data-testid="open-export">Import project file (.mas-export.json)…</button>
          <button className="btn" data-testid="open-sample-project" onClick={() => openSampleProject().catch((e) => toast('error', e.message))}>Open the sample project (demo annotations)</button>
          <button className="btn" data-testid="open-sample" onClick={() => loadSampleVideo('mp4').catch((e) => toast('error', e.message))}>Try the synthetic sample video</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="open-export-input"
            onChange={async (e) => { const f = e.target.files?.[0]; if (f) await actions.importProjectText(await f.text(), 'open'); e.target.value = ''; }} />
        </div>
        {projects.length > 0 && (
          <ul className="mt-3 divide-y divide-zinc-800" data-testid="project-list">
            {projects.map((p) => (
              <li key={p.project_id} className="flex items-center justify-between py-1.5">
                <span>{p.name}</span>
                <span className="flex items-center gap-2 text-xs text-zinc-500">saved {new Date(p.saved_at).toLocaleString()}
                  <button className="btn" onClick={() => actions.openProject(p.project_id)}>Open</button></span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-zinc-500">Projects are autosaved in this browser's local storage (IndexedDB). Clearing site data removes them: export a project file as the durable backup.</p>
    </div>
  );
}
