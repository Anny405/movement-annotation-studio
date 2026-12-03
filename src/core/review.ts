/**
 * Basic two-annotator review: pair events of the same label between two sets by optimal one-to-one
 * matching within a frame tolerance (maximum number of pairs, then minimum total |difference|),
 * the same rule as the research pipeline's matcher. Differences are A - B in frames and milliseconds.
 * This is a review aid, not the pre-registered X1 analysis (which runs in the research repository).
 */
import type { AnnotationSet, TemporalAnnotation } from './schema';

export interface ReviewPair {
  label: string;
  a?: TemporalAnnotation;
  b?: TemporalAnnotation;
  dFrames: number | null;
  dMs: number | null;
}

/** Optimal assignment by exhaustive DP on sorted sequences (order-preserving; events of one label are 1-D). */
export function matchSorted(a: number[], b: number[], tol: number): [number, number][] {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = [pairs, cost] best for prefixes a[:i], b[:j]
  const pairs: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  const cost: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  const better = (p1: number, c1: number, p2: number, c2: number) => p1 > p2 || (p1 === p2 && c1 < c2);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    let bp = pairs[i - 1][j];
    let bc = cost[i - 1][j];
    if (better(pairs[i][j - 1], cost[i][j - 1], bp, bc)) { bp = pairs[i][j - 1]; bc = cost[i][j - 1]; }
    const d = Math.abs(a[i - 1] - b[j - 1]);
    if (d <= tol && better(pairs[i - 1][j - 1] + 1, cost[i - 1][j - 1] + d, bp, bc)) { bp = pairs[i - 1][j - 1] + 1; bc = cost[i - 1][j - 1] + d; }
    pairs[i][j] = bp;
    cost[i][j] = bc;
  }
  const out: [number, number][] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const d = Math.abs(a[i - 1] - b[j - 1]);
    if (d <= tol && pairs[i][j] === pairs[i - 1][j - 1] + 1 && Math.abs(cost[i][j] - (cost[i - 1][j - 1] + d)) < 1e-9) {
      out.push([i - 1, j - 1]); i--; j--;
    } else if (pairs[i][j] === pairs[i - 1][j] && Math.abs(cost[i][j] - cost[i - 1][j]) < 1e-9) i--;
    else j--;
  }
  return out.reverse();
}

export function reviewPairs(a: AnnotationSet, b: AnnotationSet, toleranceFrames = 6): ReviewPair[] {
  const ev = (s: AnnotationSet) => s.annotations.filter((x): x is TemporalAnnotation => x.annotation_type === 'temporal_event');
  const A = ev(a);
  const B = ev(b);
  const labels = [...new Set([...A, ...B].map((e) => e.label))].sort();
  const out: ReviewPair[] = [];
  for (const l of labels) {
    const la = A.filter((e) => e.label === l).sort((x, y) => x.frame_index - y.frame_index);
    const lb = B.filter((e) => e.label === l).sort((x, y) => x.frame_index - y.frame_index);
    const pairs = matchSorted(la.map((e) => e.frame_index), lb.map((e) => e.frame_index), toleranceFrames);
    const ua = new Set(pairs.map((p) => p[0]));
    const ub = new Set(pairs.map((p) => p[1]));
    for (const [i, j] of pairs) out.push({ label: l, a: la[i], b: lb[j], dFrames: la[i].frame_index - lb[j].frame_index, dMs: Math.round((la[i].timestamp_s - lb[j].timestamp_s) * 1e6) / 1e3 });
    la.forEach((e, i) => { if (!ua.has(i)) out.push({ label: l, a: e, dFrames: null, dMs: null }); });
    lb.forEach((e, j) => { if (!ub.has(j)) out.push({ label: l, b: e, dFrames: null, dMs: null }); });
  }
  return out.sort((x, y) => ((x.a ?? x.b)!.frame_index - (y.a ?? y.b)!.frame_index));
}
