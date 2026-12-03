/**
 * Pilot reports (pure): export check, frame-map report.
 * Reports describe the data; they never decide research acceptance.
 */
import { toMovementHealth } from './exports';
import type { Project } from './schema';
import { validateSet, windowsOf, type Issue } from './validate';

export interface SetCheck {
  set_id: string; media_id: string; clip_id: string; annotator_id: string; status: string; completion: string;
  n_events: number; n_windows: number; n_unobservable: number; issues: Issue[]; mh_export: 'ok' | 'warnings' | 'refused' | 'not_applicable'; mh_warnings: string[];
}

export function exportCheck(p: Project): { generated_at: string; project_id: string; study: boolean; sets: SetCheck[]; summary: Record<string, number> } {
  const sets: SetCheck[] = [];
  for (const s of p.annotation_sets) {
    const m = p.media.find((x) => x.media_id === s.media_id)!;
    const issues = validateSet(s, m, { study: Boolean(p.study) });
    let mh: SetCheck['mh_export'] = 'not_applicable';
    let mhw: string[] = [];
    if (m.kind === 'video') {
      try {
        mhw = toMovementHealth(p, s).warnings;
        mh = mhw.length ? 'warnings' : 'ok';
      } catch (e) {
        mh = 'refused';
        mhw = [(e as Error).message];
      }
    }
    sets.push({ set_id: s.set_id, media_id: m.media_id, clip_id: m.clip_id, annotator_id: s.annotator_id, status: s.status, completion: s.completion.status,
      n_events: s.annotations.filter((a) => a.annotation_type === 'temporal_event').length, n_windows: windowsOf(s).length,
      n_unobservable: s.unobservable_intervals.length, issues, mh_export: mh, mh_warnings: mhw });
  }
  const errors = sets.reduce((n, s) => n + s.issues.filter((i) => i.level === 'error').length, 0);
  return {
    generated_at: new Date().toISOString(), project_id: p.project_id, study: Boolean(p.study), sets,
    summary: { sets: sets.length, sets_with_errors: sets.filter((s) => s.issues.some((i) => i.level === 'error')).length, errors,
      frozen: sets.filter((s) => s.status === 'frozen').length, complete: sets.filter((s) => s.completion === 'complete').length,
      mh_refused: sets.filter((s) => s.mh_export === 'refused').length },
  };
}

export function exportCheckMarkdown(r: ReturnType<typeof exportCheck>): string {
  const L = [`# Export check`, '', `Generated ${r.generated_at} · project ${r.project_id}${r.study ? ' · study project' : ''}`, '',
    `Sets: ${r.summary.sets} · with errors: ${r.summary.sets_with_errors} · complete: ${r.summary.complete} · frozen: ${r.summary.frozen} · MH export refused: ${r.summary.mh_refused}`, '',
    '| Clip | Annotator | Status | Completion | Events | Windows | Unobservable | Errors | Warnings | MH export |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const s of r.sets) {
    L.push(`| ${s.clip_id} | ${s.annotator_id} | ${s.status} | ${s.completion} | ${s.n_events} | ${s.n_windows} | ${s.n_unobservable} | ${s.issues.filter((i) => i.level === 'error').length} | ${s.issues.filter((i) => i.level === 'warning').length} | ${s.mh_export} |`);
  }
  for (const s of r.sets) {
    if (!s.issues.length && !s.mh_warnings.length) continue;
    L.push('', `## ${s.clip_id} · ${s.annotator_id}`, '');
    for (const i of s.issues) L.push(`- ${i.level === 'error' ? '**error**' : 'warning'} \`${i.code}\`: ${i.message}`);
    for (const w of s.mh_warnings) L.push(`- MH export: ${w}`);
  }
  return `${L.join('\n')}\n`;
}

export function frameMapReport(p: Project, environment: { user_agent: string }) {
  const media = p.media.filter((m) => m.kind === 'video' && m.video).map((m) => {
    const v = m.video!;
    const t = (k: number) => (v.pts_ticks[k] - v.first_pts_ticks) / v.timescale;
    return {
      media_id: m.media_id, clip_id: m.clip_id, file_name: m.file_name, sha256: m.sha256, width: m.width, height: m.height,
      container: v.container, codec: v.codec, timescale: v.timescale, frame_count: v.frame_count, duration_s: v.duration_s,
      nominal_fps: v.nominal_fps, variable_frame_rate: v.variable_frame_rate, frame_interval_ms: v.frame_interval_ms,
      edit_list: v.edit_list, excluded_samples: v.excluded_samples, frame_timing_source: v.frame_timing_source,
      frame_accuracy: v.frame_accuracy, decoder: v.decoder, first_frames_s: [0, 1, 2, 3, 4].filter((k) => k < v.frame_count).map(t),
      last_frame_s: v.frame_count ? t(v.frame_count - 1) : null, warnings: m.warnings,
      verify_command: `python3 tools/verify_frame_map.py <project>.mas-export.json "${m.file_name}" --opencv`,
    };
  });
  return { generated_at: new Date().toISOString(), project_id: p.project_id, environment, media,
    note: 'frame_index = presentation order with the edit list applied; timestamp_s = (pts - pts of frame 0) / timescale. Verify real recordings against ffprobe/OpenCV with the command shown.' };
}

export function frameMapMarkdown(r: ReturnType<typeof frameMapReport>): string {
  const L = ['# Frame-map report', '', `Generated ${r.generated_at} · ${r.environment.user_agent}`, '', r.note, '',
    '| Clip | Codec | Frames | fps | VFR | Interval ms (min/med/max) | Edit list | Excluded | Frame access | SHA-256 |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const m of r.media) {
    const iv = m.frame_interval_ms ? `${m.frame_interval_ms.min}/${m.frame_interval_ms.median}/${m.frame_interval_ms.max}` : '—';
    L.push(`| ${m.clip_id} | ${m.codec} | ${m.frame_count} | ${m.nominal_fps} | ${m.variable_frame_rate ? 'yes' : 'no'} | ${iv} | ${m.edit_list.length ? JSON.stringify(m.edit_list) : 'none'} | ${m.excluded_samples} | ${m.frame_accuracy} | \`${m.sha256.slice(0, 16)}…\` |`);
  }
  L.push('', 'Verification of each real recording:', '');
  for (const m of r.media) L.push(`- \`${m.verify_command}\``);
  return `${L.join('\n')}\n`;
}

/** Per-frame table (all video media): media_id, clip_id, frame_index, pts_ticks, timescale, timestamp_s. */
export function frameMapCsv(p: Project): string {
  const rows = ['media_id,clip_id,frame_index,pts_ticks,timescale,timestamp_s'];
  for (const m of p.media) {
    if (!m.video) continue;
    const v = m.video;
    v.pts_ticks.forEach((pt, k) => rows.push(`${m.media_id},${m.clip_id},${k},${pt},${v.timescale},${((pt - v.first_pts_ticks) / v.timescale).toFixed(6)}`));
  }
  return `${rows.join('\n')}\n`;
}
