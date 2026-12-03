/** Shortcut strings: modifiers in the order Mod (Cmd on macOS, Ctrl elsewhere), Alt, Shift, then the key. */
export function eventToShortcut(e: KeyboardEvent, ignoreAlt = false): string {
  const mods: string[] = [];
  if (e.metaKey || e.ctrlKey) mods.push('Mod');
  if (e.altKey && !ignoreAlt) mods.push('Alt');
  if (e.shiftKey && e.key.length !== 1) mods.push('Shift');
  if (e.shiftKey && e.key.length === 1 && /[a-z]/i.test(e.key)) mods.push('Shift');
  let key = e.key;
  if (e.altKey && e.code.startsWith('Digit')) key = e.code.slice(5);      // Alt+1 on macOS types '¡'
  else if (e.altKey && e.code.startsWith('Key')) key = e.code.slice(3).toLowerCase();
  if (key.length === 1) key = key.toLowerCase();
  if (key === 'Backspace') key = 'Delete';
  return [...mods, key].join('+');
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export const ACTION_TITLES: Record<string, string> = {
  'label:L_IC': 'Left Initial Contact', 'label:R_IC': 'Right Initial Contact', 'label:L_TO': 'Left Toe-Off', 'label:R_TO': 'Right Toe-Off',
  'frame:prev': 'Previous frame', 'frame:next': 'Next frame', 'frame:prev10': 'Back 10 frames', 'frame:next10': 'Forward 10 frames',
  'play:toggle': 'Play / pause', 'edit:undo': 'Undo', 'edit:redo': 'Redo', 'edit:delete': 'Delete selected',
  'tool:select': 'Select tool', 'tool:point': 'Point tool', 'tool:polyline': 'Polyline tool', 'tool:polygon': 'Polygon tool', 'tool:bbox': 'Box tool',
  'draw:finish': 'Finish polyline/polygon', 'draw:cancel': 'Cancel drawing / deselect', 'event:next': 'Next event', 'event:prev': 'Previous event',
  'window:mark': 'Analysis window start / end', 'unobservable:mark': 'Unobservable interval start / end',
};
