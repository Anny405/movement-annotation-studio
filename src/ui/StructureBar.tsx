import { actions, currentSet, useStore } from '../state/store';

/** Analysis windows and unobservable intervals: start/end marking at the current frame (W / U). */
export function StructureBar() {
  const frame = useStore((s) => s.frame);
  const pw = useStore((s) => s.pendingWindowStart);
  const pi = useStore((s) => s.pendingIntervalStart);
  const d = useStore((s) => s.intervalDraft);
  useStore((s) => s.project);
  const set = currentSet();
  const frozen = set?.status === 'frozen';
  const types = d.event_types.length === 2 ? 'both' : d.event_types[0];
  const scope = d.side ?? d.camera_side ?? 'both';
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs" data-testid="structure-bar">
      <span className="text-zinc-400">Analysis window</span>
      <button className={`btn ${pw !== null ? 'border-sky-400 text-sky-300' : ''}`} disabled={frozen} onClick={actions.markWindow} data-testid="window-mark"
        title="Press at the first frame, then again at the last frame (W)">
        {pw === null ? 'Window start' : `Window end (from ${pw})`} <span className="kbd">W</span>
      </button>
      <span className="mx-1 h-4 w-px bg-zinc-700" />
      <span className="text-zinc-400">Unobservable</span>
      <select className="field !w-32" value={d.reason} onChange={(e) => actions.setIntervalDraft({ reason: e.target.value as never })} data-testid="interval-reason" title="why events cannot be judged">
        {['not_visible', 'out_of_frame', 'not_annotatable', 'turn_or_stop', 'other'].map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <select className="field !w-24" value={types} data-testid="interval-types"
        onChange={(e) => actions.setIntervalDraft({ event_types: e.target.value === 'both' ? ['initial_contact', 'toe_off'] : [e.target.value as never] })}>
        <option value="both">IC + TO</option><option value="initial_contact">IC only</option><option value="toe_off">TO only</option>
      </select>
      <select className="field !w-28" value={scope} data-testid="interval-scope"
        onChange={(e) => { const v = e.target.value; actions.setIntervalDraft({ side: v === 'left' || v === 'right' ? v : null, camera_side: v === 'near' || v === 'far' ? v : null }); }}>
        <option value="both">both sides</option><option value="left">left foot</option><option value="right">right foot</option>
        <option value="near">near limb</option><option value="far">far limb</option>
      </select>
      <button className={`btn ${pi !== null ? 'border-fuchsia-400 text-fuchsia-300' : ''}`} disabled={frozen} onClick={actions.markUnobservable} data-testid="interval-mark"
        title="Press at the first unobservable frame, then at the last (U)">
        {pi === null ? 'Unobservable start' : `Unobservable end (from ${pi})`} <span className="kbd">U</span>
      </button>
      {(pw !== null || pi !== null) && <button className="btn" onClick={actions.cancelPending} title="Esc">Cancel</button>}
      <span className="ml-auto font-mono text-zinc-500">at frame {frame}</span>
    </div>
  );
}
