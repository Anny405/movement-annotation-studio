import { useStore } from '../state/store';

const COLORS = { info: 'border-zinc-600', warn: 'border-amber-500', error: 'border-red-500', ok: 'border-emerald-500' };

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-96 flex-col gap-2" data-testid="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`pointer-events-auto rounded border-l-4 bg-zinc-900/95 px-3 py-2 text-xs shadow-lg ${COLORS[t.kind]}`} data-testid={`toast-${t.kind}`}>
          <div>{t.text}</div>
          {t.action && <button className="btn mt-1" onClick={t.action.run} data-testid="toast-action">{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}
