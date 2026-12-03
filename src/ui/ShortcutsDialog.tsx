import { useState } from 'react';
import { actions, useStore } from '../state/store';
import { ACTION_TITLES, eventToShortcut } from './keyboard';

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const sc = useStore((s) => s.project!.settings.shortcuts);
  const [capturing, setCapturing] = useState<string | null>(null);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="max-h-[80vh] w-[520px] overflow-auto rounded-lg border border-zinc-700 bg-zinc-900 p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center"><h2 className="panel-title">Keyboard shortcuts</h2><button className="btn ml-auto" onClick={onClose}>Close</button></div>
        <p className="mb-2 text-xs text-zinc-400">Click a key to change it, then press the new combination. Hold <span className="kbd">Alt</span> with an event key to add an intentional duplicate.</p>
        <table className="w-full text-xs">
          <tbody>
            {Object.keys(ACTION_TITLES).map((a) => (
              <tr key={a} className="border-t border-zinc-800">
                <td className="py-1">{ACTION_TITLES[a]}</td>
                <td className="py-1 text-right">
                  <button className={`kbd ${capturing === a ? 'border-sky-400 text-sky-300' : ''}`} data-testid={`shortcut-${a}`}
                    onClick={() => setCapturing(a)}
                    onKeyDown={(e) => {
                      if (capturing !== a) return;
                      e.preventDefault(); e.stopPropagation();
                      if (['Shift', 'Alt', 'Meta', 'Control'].includes(e.key)) return;
                      actions.setShortcut(a, eventToShortcut(e.nativeEvent));
                      setCapturing(null);
                    }}>
                    {capturing === a ? 'press keys…' : sc[a] === ' ' ? 'Space' : sc[a] ?? '—'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
