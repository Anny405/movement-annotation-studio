import { useRef, useState } from 'react';
import { taskStatus, type TaskState } from '../core/study';
import { actions, toast, useStore } from '../state/store';

const CHIP: Record<TaskState, string> = {
  media_missing: 'bg-zinc-700 text-zinc-300', not_eligible: 'bg-red-900 text-red-200', not_started: 'bg-zinc-700', in_progress: 'bg-sky-900',
  complete: 'bg-emerald-800', frozen: 'bg-violet-800',
};

/** Study manifest, work orders and the current annotator's task list. */
export function StudyPanel() {
  const p = useStore((s) => s.project)!;
  const annotatorId = useStore((s) => s.annotatorId);
  const activeMediaId = useStore((s) => s.activeMediaId);
  const mediaStatus = useStore((s) => s.mediaStatus);
  const manifestRef = useRef<HTMLInputElement>(null);
  const woRef = useRef<HTMLInputElement>(null);
  const [allowSynthetic, setAllowSynthetic] = useState(false);
  const [blocked, setBlocked] = useState('');
  const blinded = p.mode === 'blinded_annotator';
  const tasks = p.tasks.filter((t) => t.annotator_id === annotatorId).sort((a, b) => ['training', 'main', 'repeat'].indexOf(a.block) - ['training', 'main', 'repeat'].indexOf(b.block) || a.order - b.order);
  const st = p.study;
  return (
    <section className="border-b border-zinc-800 p-3" data-testid="study-panel">
      <div className="mb-2 flex items-center"><h3 className="panel-title">Study &amp; tasks</h3></div>
      {st ? (
        <div className="mb-2 text-[11px] text-zinc-400" data-testid="study-summary">
          <div className="truncate" title={st.manifest_sha256}>{st.manifest_file_name}</div>
          {st.blocked_subject_codes.length > 0 && <div data-testid="blocked-summary">blocked codes: {st.blocked_subject_codes.join(', ')}</div>}
          {st.clips.length} clips · <span className="text-emerald-400">{st.clips.filter((c) => c.eligible).length} eligible</span>
          {st.clips.some((c) => !c.eligible) && <> · <span className="text-red-400">{st.clips.filter((c) => !c.eligible).length} not eligible</span></>}
          <details className="mt-1">
            <summary className="cursor-pointer">clips</summary>
            <ul className="mt-1 space-y-0.5">
              {st.clips.map((c) => (
                <li key={c.clip_id} className={c.eligible ? '' : 'text-red-300'} title={c.reasons.join('\n')}>{c.eligible ? '✓' : '✕'} {c.clip_id} · {c.role}{c.eligible ? '' : ` — ${c.reasons[0]}`}</li>
              ))}
            </ul>
          </details>
        </div>
      ) : <p className="mb-2 text-[11px] text-zinc-500">No study manifest. Import one to restrict annotation to eligible, consent-verified clips.</p>}
      {!blinded && (
        <div className="flex flex-col gap-1">
          <label className="text-[10px] text-zinc-400">Blocked subject codes (comma-separated; e.g. consent coverage unresolved)
            <input className="field mt-0.5" value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder="from the study's consent register" data-testid="blocked-codes" />
          </label>
          <button className="btn" onClick={() => manifestRef.current?.click()} data-testid="import-manifest">Import study manifest (CSV)…</button>
          <label className="flex items-center gap-1 text-[10px] text-zinc-500"><input type="checkbox" checked={allowSynthetic} onChange={(e) => setAllowSynthetic(e.target.checked)} data-testid="allow-synthetic" />allow synthetic test clips (software tests only)</label>
          <button className="btn" disabled={!st} onClick={() => woRef.current?.click()} data-testid="import-work-order">Import X1 work order (JSON)…</button>
          <button className="btn" disabled={!st} onClick={actions.tasksFromManifest} data-testid="tasks-from-manifest">Tasks in manifest order (all annotators)</button>
        </div>
      )}
      <input ref={manifestRef} type="file" accept=".csv,text/csv" hidden data-testid="manifest-input"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) actions.importManifest(f, allowSynthetic, blocked); }} />
      <input ref={woRef} type="file" accept=".json,application/json" hidden data-testid="work-order-input"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) actions.importWorkOrder(f); }} />
      {tasks.length > 0 && (
        <>
          <div className="mb-1 mt-3 text-[11px] text-zinc-400">Tasks for {annotatorId} ({tasks.filter((t) => ['complete', 'frozen'].includes(taskStatus(p, t).state)).length}/{tasks.length} done)</div>
          <ol className="space-y-0.5 text-xs" data-testid="task-list">
            {tasks.map((t, i) => {
              const s0 = taskStatus(p, t);
              const bytesMissing = s0.mediaId && ['missing', 'error'].includes(mediaStatus[s0.mediaId]?.state ?? '');
              const s = bytesMissing ? { ...s0, state: 'media_missing' as const, detail: 'relink the original video in the Media panel (verified by SHA-256)' } : s0;
              const active = s.mediaId && s.mediaId === activeMediaId;
              return (
                <li key={t.task_id}>
                  <button className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left ${active ? 'bg-sky-950 ring-1 ring-sky-600' : 'hover:bg-zinc-800'}`} data-testid={`task-${t.clip_id}`}
                    title={s.detail} onClick={() => (s.mediaId ? actions.selectMedia(s.mediaId) : toast('info', `${t.clip_id}: ${s.detail || 'not available'}`))}>
                    <span className="w-5 text-right text-zinc-500">{i + 1}</span>
                    <span className="truncate">{t.clip_id}</span>
                    {t.block !== 'main' && <span className="text-[10px] text-zinc-500">{t.block}</span>}
                    <span className={`ml-auto rounded px-1 text-[10px] ${CHIP[s.state]}`} data-testid={`task-state-${t.clip_id}`}>{s.state.replace('_', ' ')}{s.reviewed ? ' · reviewed' : ''}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
