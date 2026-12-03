/**
 * Two-annotator agreement report for one video (pure). Describes agreement; applies NO acceptance threshold.
 *
 * Rules (stated in every report):
 *  R1 Comparison window = intersection of both annotators' analysis windows (a set without windows contributes
 *     the whole video and is flagged).
 *  R2 Exclusion = union of both annotators' unobservable intervals, applied with each interval's scope
 *     (event types, left/right, near/far) to the events of BOTH annotators.
 *  R3 Scorable event = inside the comparison window, not excluded by R2, confidence not 'ambiguous'.
 *  R4 Matching per label (event type x anatomical side: L_IC, R_IC, L_TO, R_TO): one-to-one optimal assignment
 *     within ±tolerance frames (maximum number of pairs, then minimum total |difference|).
 *  R5 Leftovers: ambiguous-A vs ambiguous-B = both_ambiguous; ambiguous vs an unmatched scorable event of the
 *     other annotator = certainty_conflict; remaining scorable = only_a / only_b; remaining ambiguous =
 *     ambiguous_one_rater. For only_a/only_b the other annotator's status at that frame is reported
 *     (no_event only if that set is complete).
 *  R6 Differences are A − B, in frames and in ms (from the container timestamps of the two frames).
 */
import { matchSorted } from './review';
import type { AnnotationSet, MediaRecord, Project, TemporalAnnotation } from './schema';
import { coveringIntervals, frameStatus, intervalApplies, windowsOf } from './validate';

export const REPORT_VERSION = 'mas-agreement-report/1.0.0';
export const RULES = [
  'R1 comparison window = intersection of both annotators\' analysis windows',
  'R2 union of both annotators\' unobservable intervals excludes events of both, respecting each interval\'s scope',
  'R3 scorable = in the comparison window, not excluded, confidence not ambiguous',
  'R4 matching per label (L_IC, R_IC, L_TO, R_TO), one-to-one, within ±tolerance frames, maximum pairs then minimum total |difference|',
  'R5 leftovers: both_ambiguous, certainty_conflict, only_a / only_b (with the other annotator\'s frame status), ambiguous_one_rater',
  'R6 differences are A − B in frames and ms (container timestamps)',
];
export const DISCLAIMER = 'Descriptive agreement only. No threshold is applied and nothing here is a research acceptance criterion; criteria must be agreed with the research team before analysis. Human agreement is not accuracy against physical foot contact.';

type Ev = TemporalAnnotation;
export interface Disagreement {
  category: 'one_frame' | 'two_plus_frames' | 'only_a' | 'only_b' | 'certainty_conflict' | 'both_ambiguous' | 'ambiguous_one_rater';
  label: string; frame_a: number | null; frame_b: number | null; d_frames: number | null; d_ms: number | null;
  confidence_a: string | null; confidence_b: string | null; other_status: string | null; a_id: string | null; b_id: string | null; note: string;
}

const intersect = (A: [number, number][], B: [number, number][]) => {
  const out: [number, number][] = [];
  for (const [a0, a1] of A) for (const [b0, b1] of B) { const s = Math.max(a0, b0); const e = Math.min(a1, b1); if (s <= e) out.push([s, e]); }
  return out.sort((x, y) => x[0] - y[0]);
};

function stats(d: number[]) {
  const n = d.length;
  if (!n) return { n: 0 };
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : null;
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { n, bias: r(mean), sd: sd === null ? null : r(sd), mae: r(d.reduce((s, x) => s + Math.abs(x), 0) / n), rmse: r(Math.sqrt(d.reduce((s, x) => s + x * x, 0) / n)),
    loa_low: sd === null ? null : r(mean - 1.96 * sd), loa_high: sd === null ? null : r(mean + 1.96 * sd), max_abs: r(Math.max(...d.map(Math.abs))) };
}

export function agreementReport(p: Project, mediaId: string, setA: AnnotationSet, setB: AnnotationSet, toleranceFrames: number) {
  const m: MediaRecord = p.media.find((x) => x.media_id === mediaId)!;
  if (!m.video) throw new Error('agreement reports need a video');
  if (m.applicability.status === 'not_applicable') throw new Error(`media marked not applicable (${m.applicability.reason}): not compared`);
  if (setA.media_id !== mediaId || setB.media_id !== mediaId) throw new Error('both sets must belong to this video');
  if (!(toleranceFrames >= 0)) throw new Error('tolerance must be >= 0 frames');
  const v = m.video;
  const n = v.frame_count;
  const ms = (f: number) => ((v.pts_ticks[f] - v.first_pts_ticks) / v.timescale) * 1000;
  const flags: string[] = [];
  const winA = windowsOf(setA);
  const winB = windowsOf(setB);
  if (!winA.length) flags.push(`${setA.annotator_id} has no analysis window: whole video used`);
  if (!winB.length) flags.push(`${setB.annotator_id} has no analysis window: whole video used`);
  for (const s of [setA, setB]) {
    if (s.status !== 'frozen') flags.push(`${s.annotator_id}'s set is not frozen`);
    if (s.completion.status !== 'complete') flags.push(`${s.annotator_id}'s set is not marked complete: unmatched events of the other annotator cannot be called "no event"`);
  }
  const window = intersect(winA.length ? winA : [[0, n - 1]], winB.length ? winB : [[0, n - 1]]);
  const inWin = (f: number) => window.some(([a, b]) => f >= a && f <= b);
  const excludedBy = (e: Ev): string | null => {
    if (!inWin(e.frame_index)) return 'outside the comparison window';
    for (const s of [setA, setB]) {
      const c = coveringIntervals(s, e.frame_index, e.event_type, e.side, e.camera_side);
      if (c.length) return `inside ${s.annotator_id}'s unobservable interval ${c[0].start_frame}–${c[0].end_frame} (${c[0].reason})`;
    }
    return null;
  };
  const evs = (s: AnnotationSet) => s.annotations.filter((a): a is Ev => a.annotation_type === 'temporal_event' && (a.event_type === 'initial_contact' || a.event_type === 'toe_off'));
  const A = evs(setA);
  const B = evs(setB);
  const excluded: { annotator: string; id: string; label: string; frame: number; reason: string }[] = [];
  const pairs: { label: string; a: Ev; b: Ev; d_frames: number; d_ms: number }[] = [];
  const dis: Disagreement[] = [];
  const labels = ['L_IC', 'R_IC', 'L_TO', 'R_TO', ...new Set([...A, ...B].map((e) => e.label).filter((l) => !['L_IC', 'R_IC', 'L_TO', 'R_TO'].includes(l)))];
  const counts: Record<string, { pairs: number; only_a: number; only_b: number }> = {};
  const otherStatus = (other: AnnotationSet, e: Ev) => frameStatus(other, m, e.frame_index, e.event_type, e.side, e.camera_side);
  for (const label of labels) {
    const split = (list: Ev[], who: string) => {
      const keep: Ev[] = [];
      for (const e of list.filter((x) => x.label === label).sort((x, y) => x.frame_index - y.frame_index)) {
        const why = excludedBy(e);
        if (why) excluded.push({ annotator: who, id: e.annotation_id, label, frame: e.frame_index, reason: why });
        else keep.push(e);
      }
      return { scorable: keep.filter((e) => e.confidence !== 'ambiguous'), ambiguous: keep.filter((e) => e.confidence === 'ambiguous') };
    };
    const a = split(A, setA.annotator_id);
    const b = split(B, setB.annotator_id);
    const match = (x: Ev[], y: Ev[]) => {
      const mm = matchSorted(x.map((e) => e.frame_index), y.map((e) => e.frame_index), toleranceFrames);
      const ux = new Set(mm.map((q) => q[0]));
      const uy = new Set(mm.map((q) => q[1]));
      return { pairs: mm.map(([i, j]) => [x[i], y[j]] as [Ev, Ev]), restX: x.filter((_, i) => !ux.has(i)), restY: y.filter((_, j) => !uy.has(j)) };
    };
    const main = match(a.scorable, b.scorable);
    for (const [ea, eb] of main.pairs) {
      const d = ea.frame_index - eb.frame_index;
      const dm = Math.round((ms(ea.frame_index) - ms(eb.frame_index)) * 1000) / 1000;
      pairs.push({ label, a: ea, b: eb, d_frames: d, d_ms: dm });
      if (d !== 0) dis.push({ category: Math.abs(d) === 1 ? 'one_frame' : 'two_plus_frames', label, frame_a: ea.frame_index, frame_b: eb.frame_index, d_frames: d, d_ms: dm,
        confidence_a: ea.confidence, confidence_b: eb.confidence, other_status: null, a_id: ea.annotation_id, b_id: eb.annotation_id, note: '' });
    }
    const amb = match(a.ambiguous, b.ambiguous);
    for (const [ea, eb] of amb.pairs) dis.push({ category: 'both_ambiguous', label, frame_a: ea.frame_index, frame_b: eb.frame_index, d_frames: ea.frame_index - eb.frame_index, d_ms: null,
      confidence_a: 'ambiguous', confidence_b: 'ambiguous', other_status: null, a_id: ea.annotation_id, b_id: eb.annotation_id, note: '' });
    const c1 = match(amb.restX, main.restY);           // A ambiguous vs B scorable
    const c2 = match(amb.restY, main.restX);           // B ambiguous vs A scorable
    for (const [ea, eb] of c1.pairs) dis.push({ category: 'certainty_conflict', label, frame_a: ea.frame_index, frame_b: eb.frame_index, d_frames: ea.frame_index - eb.frame_index, d_ms: null,
      confidence_a: ea.confidence, confidence_b: eb.confidence, other_status: null, a_id: ea.annotation_id, b_id: eb.annotation_id, note: `${setA.annotator_id} ambiguous, ${setB.annotator_id} scorable` });
    for (const [eb, ea] of c2.pairs) dis.push({ category: 'certainty_conflict', label, frame_a: ea.frame_index, frame_b: eb.frame_index, d_frames: ea.frame_index - eb.frame_index, d_ms: null,
      confidence_a: ea.confidence, confidence_b: eb.confidence, other_status: null, a_id: ea.annotation_id, b_id: eb.annotation_id, note: `${setB.annotator_id} ambiguous, ${setA.annotator_id} scorable` });
    for (const e of c2.restY) dis.push({ category: 'only_a', label, frame_a: e.frame_index, frame_b: null, d_frames: null, d_ms: null, confidence_a: e.confidence, confidence_b: null,
      other_status: otherStatus(setB, e), a_id: e.annotation_id, b_id: null, note: '' });
    for (const e of c1.restY) dis.push({ category: 'only_b', label, frame_a: null, frame_b: e.frame_index, d_frames: null, d_ms: null, confidence_a: null, confidence_b: e.confidence,
      other_status: otherStatus(setA, e), a_id: null, b_id: e.annotation_id, note: '' });
    for (const e of c1.restX) dis.push({ category: 'ambiguous_one_rater', label, frame_a: e.frame_index, frame_b: null, d_frames: null, d_ms: null, confidence_a: 'ambiguous', confidence_b: null, other_status: otherStatus(setB, e), a_id: e.annotation_id, b_id: null, note: '' });
    for (const e of c2.restX) dis.push({ category: 'ambiguous_one_rater', label, frame_a: null, frame_b: e.frame_index, d_frames: null, d_ms: null, confidence_a: null, confidence_b: 'ambiguous', other_status: otherStatus(setA, e), a_id: null, b_id: e.annotation_id, note: '' });
    counts[label] = { pairs: main.pairs.length, only_a: c2.restY.length + c1.pairs.length, only_b: c1.restY.length + c2.pairs.length };   // strict: conflicts count as unmatched
  }
  // ---- how much data is excluded from the comparison (events and frames)
  const frameSet = (ranges: [number, number][]) => { const s = new Set<number>(); for (const [x, y] of ranges) for (let f = Math.max(0, x); f <= Math.min(n - 1, y); f++) s.add(f); return s; };
  const winFramesA = frameSet(winA.length ? winA : [[0, n - 1]]);
  const winFramesB = frameSet(winB.length ? winB : [[0, n - 1]]);
  const cmpFrames = frameSet(window);
  const allIvs = [...setA.unobservable_intervals, ...setB.unobservable_intervals];
  const unobsAny = frameSet(allIvs.map((iv) => [iv.start_frame, iv.end_frame] as [number, number]));
  const near = m.mirror_status !== 'unknown' && (m.near_limb_anatomical === 'left' || m.near_limb_anatomical === 'right') ? m.near_limb_anatomical : null;
  const unobsByLabel: Record<string, number> = {};
  for (const l of ['L_IC', 'R_IC', 'L_TO', 'R_TO']) {
    const type = l.endsWith('IC') ? 'initial_contact' : 'toe_off';
    const side = l.startsWith('L') ? 'left' : 'right';
    const cam = near ? (side === near ? 'near' : 'far') : null;
    let c = 0;
    for (const f of cmpFrames) if (allIvs.some((iv) => f >= iv.start_frame && f <= iv.end_frame && intervalApplies(iv, type, side, cam))) c++;
    unobsByLabel[l] = c;
  }
  const perAnnotator = (s: AnnotationSet, list: Ev[]) => {
    const ex = excluded.filter((e) => e.annotator === s.annotator_id);
    const outside = ex.filter((e) => e.reason.startsWith('outside')).length;
    const unobs = ex.filter((e) => e.reason.startsWith('inside')).length;
    const amb = list.length - ex.length - list.filter((e) => e.confidence !== 'ambiguous' && !ex.some((x) => x.id === e.annotation_id)).length;
    return { events_total: list.length, compared_scorable: list.length - ex.length - amb, ambiguous_not_timed: amb,
      excluded_outside_comparison_window: outside, excluded_unobservable: unobs,
      excluded_pct: list.length ? Math.round((1000 * ex.length) / list.length) / 10 : null };
  };
  const uncertainPairs = pairs.filter((q) => q.a.confidence !== 'certain' || q.b.confidence !== 'certain').length;
  const exclusion_summary = {
    events: { [setA.annotator_id]: perAnnotator(setA, A), [setB.annotator_id]: perAnnotator(setB, B) },
    frames: {
      video: n, comparison_window: cmpFrames.size, [`window_${setA.annotator_id}`]: winFramesA.size, [`window_${setB.annotator_id}`]: winFramesB.size,
      [`dropped_by_intersection_${setA.annotator_id}`]: [...winFramesA].filter((f) => !cmpFrames.has(f)).length,
      [`dropped_by_intersection_${setB.annotator_id}`]: [...winFramesB].filter((f) => !cmpFrames.has(f)).length,
      unobservable_any_scope_in_comparison: [...unobsAny].filter((f) => cmpFrames.has(f)).length,
      unobservable_by_label_in_comparison: unobsByLabel,
    },
    pairs_with_uncertain_confidence: uncertainPairs,
    note: 'Excluded events are not counted as agreement or disagreement. Ambiguous events are listed as disagreements/leftovers, never timed. Unobservable frames are counted per label using each interval\'s scope (near/far mapping only with a verified mirror status).',
  };

  const group = (sel: (lbl: string, e: Ev) => string | null) => {
    const out: Record<string, unknown> = {};
    const keys = new Set<string>();
    pairs.forEach((q) => { const k = sel(q.label, q.a); if (k) keys.add(k); });
    dis.forEach((d) => { const e = (A.find((x) => x.annotation_id === d.a_id) ?? B.find((x) => x.annotation_id === d.b_id))!; const k = e && sel(d.label, e); if (k) keys.add(k); });
    for (const k of [...keys].sort()) {
      const ps = pairs.filter((q) => sel(q.label, q.a) === k);
      const oa = dis.filter((d) => (d.category === 'only_a' || (d.category === 'certainty_conflict' && d.confidence_a !== 'ambiguous')) && sel(d.label, A.find((x) => x.annotation_id === d.a_id)!) === k).length;
      const ob = dis.filter((d) => (d.category === 'only_b' || (d.category === 'certainty_conflict' && d.confidence_b !== 'ambiguous')) && sel(d.label, B.find((x) => x.annotation_id === d.b_id)!) === k).length;
      const df = ps.map((q) => q.d_frames);
      const den = 2 * ps.length + oa + ob;
      const abs = df.map(Math.abs);
      const pct = (c: (x: number) => boolean) => (abs.length ? Math.round((1000 * abs.filter(c).length) / abs.length) / 10 : null);
      out[k] = { n_pairs: ps.length, only_a: oa, only_b: ob, f1: den ? Math.round((2 * ps.length / den) * 10000) / 10000 : null,
        frames: stats(df), ms: stats(ps.map((q) => q.d_ms)), pct_exact: pct((x) => x === 0), pct_1: pct((x) => x === 1), pct_2: pct((x) => x === 2), pct_over_2: pct((x) => x > 2),
        histogram_frames: Object.fromEntries([...new Set(df)].sort((x, y) => x - y).map((d) => [String(d), df.filter((z) => z === d).length])) };
    }
    return out;
  };
  return {
    report_version: REPORT_VERSION, generated_at: new Date().toISOString(), disclaimer: DISCLAIMER, rules: RULES,
    tolerance_frames: toleranceFrames, tolerance_ms_at_median_interval: v.frame_interval_ms ? Math.round(toleranceFrames * v.frame_interval_ms.median * 1000) / 1000 : null,
    media: { media_id: m.media_id, clip_id: m.clip_id, sha256: m.sha256, frame_count: n, nominal_fps: v.nominal_fps, frame_accuracy: v.frame_accuracy },
    sets: [setA, setB].map((s) => ({ annotator_id: s.annotator_id, set_id: s.set_id, status: s.status, completion: s.completion.status, content_sha256: s.content_sha256,
      windows: windowsOf(s), unobservable_intervals: s.unobservable_intervals.length, events: evs(s).length })),
    comparison_window: window, flags, exclusion_summary,
    by_label: group((l) => l), by_event_type: group((_, e) => e.event_type), by_side: group((_, e) => (e.side === 'left' || e.side === 'right' ? e.side : null)),
    by_camera_side: group((_, e) => e.camera_side), overall: group(() => 'all'),
    counts_by_label: counts, pairs: pairs.map((q) => ({ label: q.label, frame_a: q.a.frame_index, frame_b: q.b.frame_index, d_frames: q.d_frames, d_ms: q.d_ms, a_id: q.a.annotation_id, b_id: q.b.annotation_id })),
    disagreements: dis.sort((x, y) => ((x.frame_a ?? x.frame_b)! - (y.frame_a ?? y.frame_b)!)), excluded,
  };
}

export type AgreementReport = ReturnType<typeof agreementReport>;

export function agreementMarkdown(r: AgreementReport): string {
  const [a, b] = r.sets;
  const L = [`# Agreement report: ${a.annotator_id} vs ${b.annotator_id} · ${r.media.clip_id}`, '', `> ${r.disclaimer}`, '',
    `Report ${r.report_version} · generated ${r.generated_at} · tolerance ±${r.tolerance_frames} frames (≈ ±${r.tolerance_ms_at_median_interval} ms at the median frame interval) · video ${r.media.frame_count} frames, ${r.media.nominal_fps} fps, frame access ${r.media.frame_accuracy}`, '',
    '## Rules', '', ...r.rules.map((x) => `- ${x}`), '', '## Sets', '',
    '| Annotator | Status | Completion | Windows | Unobservable intervals | Events | Content SHA-256 |', '|---|---|---|---|---|---|---|',
    ...r.sets.map((s) => `| ${s.annotator_id} | ${s.status} | ${s.completion} | ${s.windows.map(([x, y]) => `${x}–${y}`).join(', ') || '—'} | ${s.unobservable_intervals} | ${s.events} | ${s.content_sha256 ? `\`${s.content_sha256.slice(0, 16)}…\`` : '—'} |`),
    '', `Comparison window: ${r.comparison_window.map(([x, y]) => `${x}–${y}`).join(', ') || 'none (no overlap)'}`, ''];
  if (r.flags.length) L.push('**Flags:**', '', ...r.flags.map((f) => `- ${f}`), '');
  const table = (title: string, g: Record<string, any>) => {
    L.push(`## ${title}`, '', '| Group | Pairs | Only A | Only B | F1 | Exact % | ±1 % | ±2 % | >2 % | Bias fr | SD fr | MAE fr | RMSE fr | Bias ms | MAE ms | RMSE ms | LoA ms |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const [k, v] of Object.entries(g)) {
      const f = v.frames;
      const s = v.ms;
      const d = (x: unknown) => (x === null || x === undefined ? '—' : String(x));
      L.push(`| ${k} | ${v.n_pairs} | ${v.only_a} | ${v.only_b} | ${d(v.f1)} | ${d(v.pct_exact)} | ${d(v.pct_1)} | ${d(v.pct_2)} | ${d(v.pct_over_2)} | ${d(f.bias)} | ${d(f.sd)} | ${d(f.mae)} | ${d(f.rmse)} | ${d(s.bias)} | ${d(s.mae)} | ${d(s.rmse)} | ${s.loa_low === undefined || s.loa_low === null ? '—' : `[${s.loa_low}, ${s.loa_high}]`} |`);
    }
    L.push('');
  };
  table('Overall', r.overall);
  table('By label (event type × foot)', r.by_label);
  table('By foot (left / right)', r.by_side);
  table('By event type', r.by_event_type);
  table('By camera side (A\'s value)', r.by_camera_side);
  L.push('## Disagreements', '', '| Category | Label | Frame A | Frame B | Δ frames | Δ ms | Conf. A | Conf. B | Other annotator at that frame | Note |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const d of r.disagreements) L.push(`| ${d.category} | ${d.label} | ${d.frame_a ?? '—'} | ${d.frame_b ?? '—'} | ${d.d_frames ?? '—'} | ${d.d_ms ?? '—'} | ${d.confidence_a ?? '—'} | ${d.confidence_b ?? '—'} | ${d.other_status ?? '—'} | ${d.note} |`);
  const xs = r.exclusion_summary;
  L.push('', '## Data excluded from the comparison', '', `> ${xs.note}`, '', '| Annotator | Events | Compared (scorable) | Ambiguous (not timed) | Excluded: outside comparison window | Excluded: unobservable | Excluded % |', '|---|---|---|---|---|---|---|');
  for (const [k, v] of Object.entries(xs.events)) L.push(`| ${k} | ${v.events_total} | ${v.compared_scorable} | ${v.ambiguous_not_timed} | ${v.excluded_outside_comparison_window} | ${v.excluded_unobservable} | ${v.excluded_pct ?? '—'} |`);
  L.push('', '| Frames | Count |', '|---|---|', ...Object.entries(xs.frames).filter(([, v]) => typeof v === 'number').map(([k, v]) => `| ${k} | ${v} |`),
    ...Object.entries(xs.frames.unobservable_by_label_in_comparison).map(([k, v]) => `| unobservable in comparison window, ${k} | ${v} |`), '',
    `Pairs involving an uncertain (±1/±2 frame) confidence: ${xs.pairs_with_uncertain_confidence}`);
  L.push('', `## Excluded events (${r.excluded.length})`, '');
  for (const e of r.excluded) L.push(`- ${e.annotator} ${e.label} @ ${e.frame}: ${e.reason}`);
  return `${L.join('\n')}\n`;
}

export function disagreementsCsv(r: AgreementReport): string {
  const cols = ['category', 'label', 'frame_a', 'frame_b', 'd_frames', 'd_ms', 'confidence_a', 'confidence_b', 'other_status', 'a_id', 'b_id', 'note'] as const;
  const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `${['clip_id', 'annotator_a', 'annotator_b', 'tolerance_frames', ...cols].join(',')}\n${r.disagreements.map((d) => [r.media.clip_id, r.sets[0].annotator_id, r.sets[1].annotator_id, r.tolerance_frames, ...cols.map((c) => d[c])].map(esc).join(',')).join('\n')}\n`;
}
