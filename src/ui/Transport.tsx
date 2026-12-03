import { useState } from 'react';
import { actions, currentMedia, useStore } from '../state/store';

export function Transport() {
  const media = currentMedia()!;
  const p = useStore((s) => s.project)!;
  const frame = useStore((s) => s.frame);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const [goto, setGoto] = useState('');
  if (media.kind !== 'video' || !media.video) {
    return <div className="border-t border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">Image · {media.width}×{media.height} px · coordinates are stored in source pixels.</div>;
  }
  const v = media.video;
  const ts = (v.pts_ticks[frame] - v.first_pts_ticks) / v.timescale;
  const temporal = p.labels.filter((l) => l.annotation_type === 'temporal_event');
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-3 py-2 text-xs">
      <div className="flex items-center gap-1">
        <button className="btn" onClick={() => actions.step(-frame)} title="First frame" data-testid="first-frame">⏮</button>
        <button className="btn" onClick={() => actions.step(-10)} title="Back 10 (Shift+←)" data-testid="back10">−10</button>
        <button className="btn" onClick={() => actions.step(-1)} title="Previous frame (←)" data-testid="prev-frame">◀ 1</button>
        <button className="btn btn-primary w-16" onClick={actions.togglePlay} data-testid="play">{playing ? 'Pause' : 'Play'}</button>
        <button className="btn" onClick={() => actions.step(1)} title="Next frame (→)" data-testid="next-frame">1 ▶</button>
        <button className="btn" onClick={() => actions.step(10)} title="Forward 10 (Shift+→)" data-testid="fwd10">+10</button>
        <button className="btn" onClick={() => actions.step(v.frame_count - 1 - frame)} title="Last frame" data-testid="last-frame">⏭</button>
        <select className="field w-20" value={speed} onChange={(e) => actions.setSpeed(Number(e.target.value))} data-testid="speed">
          {[0.1, 0.25, 0.5, 1, 1.5, 2].map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </div>
      <div className="font-mono" data-testid="frame-readout">
        <span className="text-zinc-400">frame</span> <span data-testid="frame-index">{frame}</span>/{v.frame_count - 1}
        <span className="ml-2 text-zinc-400">t</span> <span data-testid="frame-time">{ts.toFixed(6)}</span> s
        <span className="ml-2 text-zinc-500" title="raw presentation timestamp (ticks) / timescale">pts {v.pts_ticks[frame]}/{v.timescale}</span>
      </div>
      <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); const k = Number(goto); if (Number.isInteger(k)) actions.seek(k); setGoto(''); }}>
        <input className="field w-20" placeholder="go to frame" value={goto} onChange={(e) => setGoto(e.target.value)} data-testid="goto-frame" />
      </form>
      <div className="ml-auto flex items-center gap-1">
        {temporal.map((l) => (
          <button key={l.label_id} className="btn font-semibold" style={{ borderColor: l.color }} onClick={(e) => actions.addEvent(l.label_id, e.altKey)}
            title={`${l.name} at the current frame (${p.settings.shortcuts[`label:${l.label_id}`] ?? 'no key'}; Alt = intentional duplicate)`} data-testid={`event-${l.label_id}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: l.color }} />{l.label_id.replace('_', '-')}
            <span className="kbd">{p.settings.shortcuts[`label:${l.label_id}`] ?? ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
