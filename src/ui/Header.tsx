import { useEffect, useState } from 'react';
import { actions, useStore } from '../state/store';
import { ShortcutsDialog } from './ShortcutsDialog';

const t = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : 'never');

export function Header() {
  const p = useStore((s) => s.project)!;
  const savedAt = useStore((s) => s.savedAt);
  const exportAt = useStore((s) => s.lastExportAt);
  const dirty = useStore((s) => s.dirtySinceExport);
  const saveError = useStore((s) => s.saveError);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const close = () => setMenu(false);
    if (menu) window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);
  return (
    <header className="col-span-3 flex items-center gap-3 border-b border-zinc-800 bg-zinc-900 px-3">
      <span className="font-semibold">MAS</span>
      <span className="truncate text-zinc-300" data-testid="project-name">{p.name}</span>
      {p.mode !== 'standard' && <span className={`rounded px-1.5 py-0.5 text-[10px] ${p.mode === 'blinded_annotator' ? 'bg-violet-800' : 'bg-teal-800'}`} data-testid="project-mode">{p.mode === 'blinded_annotator' ? `BLINDED · ${p.blinding?.annotator_id}` : 'REVIEW'}</span>}
      <div className="ml-auto flex items-center gap-2 text-xs">
        <span className={saveError ? 'text-red-400' : 'text-zinc-400'} data-testid="save-status" title="Temporary local copy in this browser (IndexedDB)">
          {saveError ? `Local save failed: ${saveError}` : `Autosaved locally ${t(savedAt)}`}
        </span>
        <span className={dirty ? 'text-amber-400' : 'text-emerald-400'} data-testid="backup-status" title="Durable backup = exported project file">
          Backup export: {t(exportAt)}{dirty ? ' · unsaved changes' : ''}
        </span>
        <button className="btn" disabled={!canUndo} onClick={actions.undo} title="Undo (Mod+Z)" data-testid="undo">Undo</button>
        <button className="btn" disabled={!canRedo} onClick={actions.redo} title="Redo (Mod+Shift+Z)" data-testid="redo">Redo</button>
        <div className="relative">
          <button className="btn btn-primary" data-testid="export-menu" onClick={(e) => { e.stopPropagation(); setMenu((m) => !m); }}>Export ▾</button>
          {menu && (
            <div className="absolute right-0 z-30 mt-1 w-72 rounded border border-zinc-700 bg-zinc-900 p-1 shadow-xl">
              {[
                ['Project file (JSON, backup)', actions.exportProjectFile, 'export-project'],
                ['Temporal events (CSV)', actions.exportEventsCsv, 'export-events-csv'],
                ['Spatial annotations (CSV)', actions.exportSpatialCsv, 'export-spatial-csv'],
                ['Movement Health gait annotation (current video + annotator)', actions.exportMovementHealth, 'export-mh'],
                ['Export check report (MD + JSON)', actions.exportCheckReport, 'export-check'],
                ['Frame-map report (MD + JSON + CSV)', actions.exportFrameMapReport, 'export-frame-map'],
              ].map(([label, fn, id]) => (
                <button key={id as string} className="block w-full rounded px-2 py-1.5 text-left hover:bg-zinc-800" data-testid={id as string} onClick={() => (fn as () => void)()}>{label as string}</button>
              ))}
              <p className="px-2 py-1 text-[11px] text-zinc-500">Exports never include video or image files.</p>
            </div>
          )}
        </div>
        <button className="btn" onClick={() => setHelp(true)} data-testid="shortcuts-button">Shortcuts</button>
      </div>
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}
    </header>
  );
}
