/**
 * Set validation and absence semantics (pure; depends on the schema only).
 *
 * Absence semantics (docs/PILOT_AUDIT.md §1). For an event type and side at frame f, the set says:
 *   - 'not_applicable'  the media is marked not applicable;
 *   - 'not_annotated'   f lies outside every analysis window, or the set is not marked complete;
 *   - 'unobservable'    f lies in an unobservable interval whose scope covers the type and side;
 *   - 'event'           an event of that type and side is annotated at f;
 *   - 'no_event'        f is inside a window of a COMPLETE set, outside applicable intervals, and no event is there.
 * Only 'no_event' means "the event did not occur at f".
 */
import type { AnnotationSet, MediaRecord, TemporalAnnotation, UnobservableInterval } from './schema';

export interface Issue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  ref?: string;
}

export type FrameStatus = 'not_applicable' | 'not_annotated' | 'unobservable' | 'event' | 'no_event';

const sideOf = (label: string): 'left' | 'right' | null => (label.startsWith('L_') ? 'left' : label.startsWith('R_') ? 'right' : null);

/** Does the interval cover this event type and side? Unknown event sides are treated conservatively (covered). */
export function intervalApplies(iv: UnobservableInterval, eventType: string, side: string | null, cameraSide: string | null): boolean {
  if (!iv.event_types.includes(eventType as never)) return false;
  if (iv.side && side && side !== 'unknown' && iv.side !== side) return false;
  if (iv.camera_side && cameraSide && cameraSide !== 'unknown' && iv.camera_side !== cameraSide) return false;
  return true;
}

export function frameCount(m: MediaRecord): number {
  return m.video ? m.video.frame_count : 1;
}

/** Analysis windows, or null when none are defined (the whole video is NOT implicitly a window). */
export function windowsOf(s: AnnotationSet): [number, number][] {
  if (s.analysis_windows.length) return s.analysis_windows.map((w) => [w.start_frame, w.end_frame]);
  if (s.annotated_window) return [s.annotated_window];
  return [];
}

export const inWindows = (wins: [number, number][], f: number) => wins.some(([a, b]) => f >= a && f <= b);

export function coveringIntervals(s: AnnotationSet, f: number, eventType: string, side: string | null, cameraSide: string | null): UnobservableInterval[] {
  return s.unobservable_intervals.filter((iv) => f >= iv.start_frame && f <= iv.end_frame && intervalApplies(iv, eventType, side, cameraSide));
}

export function frameStatus(s: AnnotationSet, m: MediaRecord, f: number, eventType: string, side: string | null, cameraSide: string | null = null): FrameStatus {
  if (m.applicability.status === 'not_applicable') return 'not_applicable';
  const hit = s.annotations.some((a) => a.annotation_type === 'temporal_event' && a.event_type === eventType && a.frame_index === f && (side === null || a.side === side));
  if (hit) return 'event';
  if (!inWindows(windowsOf(s), f)) return 'not_annotated';
  if (coveringIntervals(s, f, eventType, side, cameraSide).length) return 'unobservable';
  if (s.completion.status !== 'complete') return 'not_annotated';
  return 'no_event';
}

export interface ValidateOptions {
  /** study / X1 mode: camera side required on every event, windows required */
  study?: boolean;
}

export function validateSet(s: AnnotationSet, m: MediaRecord, opts: ValidateOptions = {}): Issue[] {
  const out: Issue[] = [];
  const n = frameCount(m);
  const err = (code: string, message: string, ref?: string) => out.push({ level: 'error', code, message, ref });
  const warn = (code: string, message: string, ref?: string) => out.push({ level: 'warning', code, message, ref });
  if (m.applicability.status === 'not_applicable') {
    if (s.annotations.length) warn('media_not_applicable', `media is marked not applicable (${m.applicability.reason}) but has annotations`);
    else warn('media_not_applicable', `media is marked not applicable: ${m.applicability.reason}`);
  }
  const wins = windowsOf(s);
  if (m.kind === 'video') {
    if (!wins.length) (opts.study ? err : warn)('no_window', 'no analysis window: absence of events cannot be interpreted');
    const sorted = [...s.analysis_windows].sort((a, b) => a.start_frame - b.start_frame);
    for (const w of sorted) {
      if (w.start_frame > w.end_frame) err('window_order', `window ${w.window_id}: start ${w.start_frame} > end ${w.end_frame}`, w.window_id);
      if (w.end_frame >= n) err('window_range', `window ${w.window_id}: end ${w.end_frame} outside 0..${n - 1}`, w.window_id);
    }
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].start_frame <= sorted[i - 1].end_frame) err('window_overlap', `windows ${sorted[i - 1].window_id} and ${sorted[i].window_id} overlap`, sorted[i].window_id);
    }
    for (const iv of s.unobservable_intervals) {
      if (iv.start_frame > iv.end_frame) err('interval_order', `unobservable interval ${iv.interval_id}: start > end`, iv.interval_id);
      if (iv.end_frame >= n) err('interval_range', `unobservable interval ${iv.interval_id}: end ${iv.end_frame} outside 0..${n - 1}`, iv.interval_id);
      if (wins.length && !wins.some(([a, b]) => iv.end_frame >= a && iv.start_frame <= b))
        warn('interval_outside_windows', `unobservable interval ${iv.interval_id} lies outside every analysis window (no effect)`, iv.interval_id);
      if ((iv.reason === 'other' || iv.reason === 'not_annotatable') && !iv.note.trim())
        warn('interval_note', `unobservable interval ${iv.interval_id}: reason '${iv.reason}' should have a note`, iv.interval_id);
    }
    const ivs = s.unobservable_intervals;
    for (let i = 0; i < ivs.length; i++) for (let j = i + 1; j < ivs.length; j++) {
      const a = ivs[i];
      const b = ivs[j];
      const overlap = a.start_frame <= b.end_frame && b.start_frame <= a.end_frame;
      const sameScope = a.event_types.some((t) => b.event_types.includes(t)) && (a.side === null || b.side === null || a.side === b.side)
        && (a.camera_side === null || b.camera_side === null || a.camera_side === b.camera_side);
      if (overlap && sameScope) err('interval_overlap', `unobservable intervals ${a.interval_id} and ${b.interval_id} overlap with overlapping scope (merge them)`, b.interval_id);
    }
  }
  const events = s.annotations.filter((a): a is TemporalAnnotation => a.annotation_type === 'temporal_event');
  for (const e of events) {
    const id = e.annotation_id;
    if (e.frame_index >= n) err('event_range', `${id}: frame ${e.frame_index} outside 0..${n - 1}`, id);
    if (wins.length && !inWindows(wins, e.frame_index)) err('event_outside_window', `${id} (${e.label} @ ${e.frame_index}) lies outside every analysis window`, id);
    const cov = coveringIntervals(s, e.frame_index, e.event_type, e.side, e.camera_side);
    if (cov.length) err('event_in_unobservable', `${id} (${e.label} @ ${e.frame_index}) lies inside unobservable interval ${cov[0].interval_id}`, id);
    if (e.visibility === 'not_observable') err('event_not_observable', `${id}: an unobservable event cannot have a frame; mark an unobservable interval instead`, id);
    const lo = e.earliest_frame;
    const hi = e.latest_frame;
    if ((lo !== null && lo > e.frame_index) || (hi !== null && hi < e.frame_index)) err('range_bracket', `${id}: earliest/latest frame must bracket frame ${e.frame_index}`, id);
    if ((lo !== null && lo >= n) || (hi !== null && hi >= n)) err('range_outside', `${id}: uncertainty range outside the video`, id);
    if (e.confidence === 'certain' && (lo !== null || hi !== null) && (lo !== e.frame_index || hi !== e.frame_index))
      warn('range_with_certain', `${id}: an uncertainty range is set but confidence is 'certain'`, id);
    if (e.confidence === 'plus_minus_1_frame' && lo !== null && hi !== null && (e.frame_index - lo > 1 || hi - e.frame_index > 1))
      warn('range_vs_confidence', `${id}: range wider than ±1 frame`, id);
    if (e.confidence === 'plus_minus_2_frames' && lo !== null && hi !== null && (e.frame_index - lo > 2 || hi - e.frame_index > 2))
      warn('range_vs_confidence', `${id}: range wider than ±2 frames`, id);
    if (e.confidence === 'ambiguous' && e.flags.length === 0 && !e.notes.trim()) err('ambiguous_needs_reason', `${id}: an ambiguous event needs a flag or a note`, id);
    if (opts.study && !(e.camera_side === 'near' || e.camera_side === 'far')) err('camera_side_required', `${id}: camera side (near/far) is required in study mode`, id);
    if (e.event_type === 'initial_contact' && !e.contact_type) warn('contact_type', `${id}: IC without contact type`, id);
    if (e.side === 'left' || e.side === 'right') {
      if (sideOf(e.label) && sideOf(e.label) !== e.side) err('label_side', `${id}: side ${e.side} contradicts label ${e.label}`, id);
    }
    if (opts.study && m.near_limb_anatomical && m.near_limb_anatomical !== 'unknown' && (e.side === 'left' || e.side === 'right') && (e.camera_side === 'near' || e.camera_side === 'far')) {
      if ((e.side === m.near_limb_anatomical) !== (e.camera_side === 'near'))
        err('side_vs_camera', `${id}: ${e.side} is the ${e.side === m.near_limb_anatomical ? 'near' : 'far'} limb in this clip, but the event says ${e.camera_side}`, id);
    }
  }
  // alternation per side inside windows (S1 warning rule)
  for (const side of ['left', 'right'] as const) {
    const ev = events.filter((e) => e.side === side).sort((a, b) => a.frame_index - b.frame_index);
    for (let i = 1; i < ev.length; i++) {
      const a = ev[i - 1];
      const b = ev[i];
      if (a.event_type !== b.event_type) continue;
      const gap = s.unobservable_intervals.some((iv) => iv.start_frame <= b.frame_index && iv.end_frame >= a.frame_index && (iv.side === null || iv.side === side));
      const crossesWindow = wins.length > 1 && !wins.some(([x, y]) => a.frame_index >= x && b.frame_index <= y);
      if (!gap && !crossesWindow) warn('alternation', `${side}: ${a.label} @ ${a.frame_index} and ${b.label} @ ${b.frame_index} without the other event type or an unobservable interval between`, b.annotation_id);
    }
  }
  return out;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === 'error');
