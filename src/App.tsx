import { useEffect } from 'react';
import { actions, currentMedia, currentSet, useStore } from './state/store';
import { eventToShortcut, isTypingTarget } from './ui/keyboard';
import { Header } from './ui/Header';
import { Sidebar } from './ui/Sidebar';
import { Viewer } from './ui/Viewer';
import { Transport } from './ui/Transport';
import { Timeline } from './ui/Timeline';
import { StructureBar } from './ui/StructureBar';
import { Inspector } from './ui/Inspector';
import { Toasts } from './ui/Toasts';
import { StartScreen } from './ui/StartScreen';
import type { TemporalAnnotation } from './core/schema';

function jumpEvent(dir: 1 | -1) {
  const s = currentSet();
  const f = useStore.getState().frame;
  const evs = (s?.annotations ?? []).filter((a): a is TemporalAnnotation => a.annotation_type === 'temporal_event').sort((a, b) => a.frame_index - b.frame_index);
  const t = dir > 0 ? evs.find((e) => e.frame_index > f) : [...evs].reverse().find((e) => e.frame_index < f);
  if (t) { actions.select(t.annotation_id); actions.seek(t.frame_index); }
}

export default function App() {
  const project = useStore((s) => s.project);
  const busy = useStore((s) => s.busy);
  useStore((s) => s.activeMediaId);          // re-render when the active media changes

  useEffect(() => { actions.init(); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const st = useStore.getState();
      if (!st.project) return;
      const sc = st.project.settings.shortcuts;
      const pressed = eventToShortcut(e);
      const pressedNoAlt = eventToShortcut(e, true);
      const action = Object.keys(sc).find((a) => sc[a] === pressed) ?? (e.altKey ? Object.keys(sc).find((a) => a.startsWith('label:') && sc[a] === pressedNoAlt) : undefined);
      if (!action) return;
      e.preventDefault();
      const [kind, arg] = action.split(':');
      if (kind === 'label') return actions.addEvent(arg, e.altKey);
      switch (action) {
        case 'frame:prev': return void actions.step(-1);
        case 'frame:next': return void actions.step(1);
        case 'frame:prev10': return void actions.step(-10);
        case 'frame:next10': return void actions.step(10);
        case 'play:toggle': return actions.togglePlay();
        case 'edit:undo': return actions.undo();
        case 'edit:redo': return actions.redo();
        case 'edit:delete': return actions.deleteSelected();
        case 'draw:cancel':
          if (st.pendingWindowStart !== null || st.pendingIntervalStart !== null) return actions.cancelPending();
          return st.draft ? actions.setDraft(null) : actions.select(null);
        case 'draw:finish': {
          const d = st.draft;
          if (d && st.tool === 'polyline' && d.length >= 2) actions.addSpatial('polyline', d);
          if (d && st.tool === 'polygon' && d.length >= 3) actions.addSpatial('polygon', d);
          return;
        }
        case 'window:mark': return actions.markWindow();
        case 'unobservable:mark': return actions.markUnobservable();
        case 'event:next': return jumpEvent(1);
        case 'event:prev': return jumpEvent(-1);
        default:
          if (kind === 'tool') return actions.setTool(arg as never);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().dirtySinceExport && useStore.getState().project) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  if (!project) return (<><StartScreen /><Toasts /></>);
  const media = currentMedia();
  return (
    <div className="grid h-full grid-cols-[260px_minmax(0,1fr)_300px] grid-rows-[44px_minmax(0,1fr)]">
      <Header />
      <Sidebar />
      <main className="flex min-h-0 min-w-0 flex-col border-x border-zinc-800">
        {media ? (
          <>
            <Viewer />
            <Transport />
            {media.kind === 'video' && <StructureBar />}
            {media.kind === 'video' && <Timeline />}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-zinc-500" data-testid="empty-center">Import a video or image from the left panel to start annotating.</div>
        )}
      </main>
      <Inspector />
      {busy && <div className="fixed bottom-4 left-1/2 -translate-x-1/2 rounded bg-zinc-800 px-3 py-2 text-xs shadow-lg" data-testid="busy">{busy}</div>}
      <Toasts />
    </div>
  );
}
