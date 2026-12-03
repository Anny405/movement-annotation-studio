/**
 * Study workflow: study manifest (CSV), eligibility gate, work orders, tasks and task status.
 *
 * The manifest format is the Movement Health X1 manifest (`x1-manifest/0.1`, see the research repository's
 * X1_DATA_MANIFEST_TEMPLATE.csv). Only the columns MAS needs are required; video paths are ignored (media
 * files are matched by SHA-256, never by path). Eligibility applies the same rules as the X1 manifest gate:
 * pseudonymous subject codes, coordinator-entered blocked subject codes (e.g. consent coverage unresolved; never
 * hard-coded here), verified consent (+ coverage and retention for participants),
 * side view, >= 50 fps, a 64-hex video hash, confirmed timestamps, no failed capture validation, no exclusion.
 */
import { sha256Text } from './hash';
import { newId, nowIso } from './project';
import type { MediaRecord, Project, Study, StudyClip, Task } from './schema';

export const MANIFEST_FORMAT = 'x1-manifest/0.1';
export const REQUIRED_COLUMNS = ['clip_id', 'video_sha256', 'subject_pseudonym', 'data_kind', 'consent_verified', 'consent_reference', 'pilot_role'];
const PSEUDONYM = /^(S|NP|SYN)\d{3}$/;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const truthy = (v: string) => ['true', 'yes', '1'].includes(v.trim().toLowerCase());

export interface ManifestOptions {
  allowSynthetic?: boolean;
  today?: string;
  /** subject codes that must not be annotated (checked against subject_pseudonym and source_subject_code) */
  blockedSubjects?: string[] | string;
}

export const normaliseCodes = (codes: string[] | string): string[] =>
  [...new Set((Array.isArray(codes) ? codes : codes.split(/[\s,;]+/)).map((c) => c.trim().toUpperCase()).filter(Boolean))];

export function eligibilityReasons(r: Record<string, string>, opts: ManifestOptions = {}): string[] {
  const out: string[] = [];
  const g = (k: string) => (r[k] ?? '').trim();
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  if (!PSEUDONYM.test(g('subject_pseudonym'))) out.push(`subject ${JSON.stringify(g('subject_pseudonym'))} is not a pseudonym (S###, NP###, SYN###)`);
  const blocked = normaliseCodes(opts.blockedSubjects ?? []);
  for (const code of [g('subject_pseudonym'), g('source_subject_code')]) if (code && blocked.includes(code.toUpperCase())) out.push(`subject ${code} is on the study's blocked list`);
  const kind = g('data_kind');
  if (!['participant', 'non_participant', 'synthetic_test'].includes(kind)) out.push(`data_kind ${JSON.stringify(kind)} unknown`);
  if (kind === 'synthetic_test' && !opts.allowSynthetic) out.push('synthetic_test clip: allowed only when synthetic clips are explicitly allowed');
  if (kind === 'participant' || kind === 'non_participant') {
    if (!truthy(g('consent_verified'))) out.push('consent not verified');
    if (!g('consent_reference')) out.push('no consent reference');
  }
  if (kind === 'participant') {
    if ('consent_covers_annotation_research' in r && !truthy(g('consent_covers_annotation_research'))) out.push('consent does not cover annotation research');
    if (!g('retention_until')) out.push('no retention date');
    else if (g('retention_until') < today) out.push('retention period has ended');
  }
  if (g('view') && g('view') !== 'side') out.push(`view ${g('view')}: the gait-event pilot covers the side view only`);
  if (g('fps_nominal') && Number(g('fps_nominal')) < 50) out.push(`fps_nominal ${g('fps_nominal')} < 50`);
  if (!/^[0-9a-f]{64}$/.test(g('video_sha256').toLowerCase())) out.push('video_sha256 missing or not 64 hex characters');
  if ('timestamp_rule_ok' in r && !truthy(g('timestamp_rule_ok'))) out.push('timestamps not confirmed (timestamp_rule_ok is false)');
  if (g('capture_validator_pass').toLowerCase() === 'false') out.push('capture validator failed');
  if (!['training', 'pilot'].includes(g('pilot_role'))) out.push(`pilot_role ${JSON.stringify(g('pilot_role'))} must be training or pilot`);
  if (g('exclusion_reason')) out.push(`excluded: ${g('exclusion_reason')}`);
  return out;
}

export async function parseManifest(text: string, fileName: string, opts: ManifestOptions = {}): Promise<{ study: Study; errors: string[] }> {
  const rows = parseCsv(text);
  const errors: string[] = [];
  if (!rows.length) throw new Error('empty manifest');
  const header = rows[0].map((h) => h.trim());
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`manifest is missing columns: ${missing.join(', ')}`);
  const clips: StudyClip[] = [];
  const seen = new Set<string>();
  const shas = new Set<string>();
  for (const cells of rows.slice(1)) {
    const r: Record<string, string> = {};
    header.forEach((h, i) => { r[h] = (cells[i] ?? '').trim(); });
    if (!r.clip_id) { errors.push('row without clip_id'); continue; }
    if (seen.has(r.clip_id)) { errors.push(`duplicate clip_id ${r.clip_id}`); continue; }
    seen.add(r.clip_id);
    const sha = r.video_sha256.toLowerCase();
    if (sha && shas.has(sha)) errors.push(`two clips share video_sha256 ${sha.slice(0, 12)}…`);
    shas.add(sha);
    const reasons = eligibilityReasons(r, opts);
    const side = (v: string) => (v === 'left' || v === 'right' ? v : null);
    const mirror = ['confirmed_unmirrored', 'confirmed_mirrored'].includes(r.mirror_status) ? (r.mirror_status as StudyClip['mirror_status']) : 'unknown';
    clips.push({
      clip_id: r.clip_id, video_sha256: sha, subject: r.subject_pseudonym, data_kind: r.data_kind, session_id: r.session_id ?? '',
      pass_index: Number.parseInt(r.pass_index ?? '0', 10) || 0, direction: r.direction ?? '', near_limb_anatomical: side(r.near_limb_anatomical ?? ''),
      mirror_status: mirror, mirror_verification: r.mirror_verification ?? '',
      consent_reference: r.consent_reference || (r.data_kind === 'synthetic_test' ? 'synthetic test data' : ''),
      role: r.pilot_role === 'training' ? 'training' : 'pilot', eligible: reasons.length === 0, reasons, notes: r.notes ?? '',
    });
  }
  const study: Study = { study_id: newId('std'), manifest_file_name: fileName, manifest_sha256: await sha256Text(text), manifest_format: MANIFEST_FORMAT, imported_at: nowIso(),
    blocked_subject_codes: normaliseCodes(opts.blockedSubjects ?? []), allow_synthetic: Boolean(opts.allowSynthetic), clips };
  return { study, errors };
}

/** Copy study metadata onto a media record whose SHA-256 is in the manifest. */
export function linkMedia(m: MediaRecord, study: Study | null): MediaRecord {
  const c = study?.clips.find((x) => x.video_sha256 === m.sha256);
  if (!c) return m;
  return {
    ...m, clip_id: c.clip_id, study_clip_id: c.clip_id, near_limb_anatomical: c.near_limb_anatomical, consent_reference: c.consent_reference,
    mirror_status: c.mirror_status !== 'unknown' ? c.mirror_status : m.mirror_status,
    mirror_verification: c.mirror_verification || m.mirror_verification,
  };
}

export function applyStudy(p: Project, study: Study): Project {
  if (p.annotation_sets.some((s) => s.annotations.length > 0) && p.study) throw new Error('this project already has a study with annotations; start a new project for a new manifest');
  const at = nowIso();
  return {
    ...p, study, media: p.media.map((m) => linkMedia(m, study)), updated_at: at,
    log: [...p.log, { at, action: 'import_study_manifest', detail: `${study.manifest_file_name} sha256=${study.manifest_sha256} clips=${study.clips.length} eligible=${study.clips.filter((c) => c.eligible).length}` }],
  };
}

interface WorkItem { clip_id: string; video_sha256?: string; rater_id: string }

/** Tasks from an X1 work order (`x1-assignment/0.1`, one rater) or a full assignment (all raters). */
export function parseWorkOrder(json: unknown): { tasks: Task[]; source: string } {
  const d = json as Record<string, any>;
  if (!d || typeof d !== 'object' || !String(d.schema ?? '').startsWith('x1-assignment/')) throw new Error('not an X1 work order (schema x1-assignment/…)');
  const orders: Record<string, any>[] = d.raters ? Object.values(d.raters) : [d];
  const tasks: Task[] = [];
  const source = `${d.schema}${d.seed !== undefined ? ` seed=${d.seed}` : ''}`;
  for (const o of orders) {
    for (const block of ['training', 'main', 'repeat'] as const) {
      (o[block] ?? []).forEach((it: WorkItem, i: number) => {
        if (!it.clip_id || !it.rater_id) throw new Error(`work order item without clip_id/rater_id in ${block}`);
        tasks.push({ task_id: `${it.rater_id}:${block}:${i}:${it.clip_id}`, annotator_id: it.rater_id, clip_id: it.clip_id,
          video_sha256: (it.video_sha256 ?? '').toLowerCase(), block, order: i, source });
      });
    }
  }
  return { tasks, source };
}

/** Replace the tasks of the annotators covered by `tasks`; add those annotators if missing. */
export function applyTasks(p: Project, tasks: Task[]): { project: Project; warnings: string[] } {
  const warnings: string[] = [];
  const ids = [...new Set(tasks.map((t) => t.annotator_id))];
  if (p.mode === 'blinded_annotator' && ids.some((i) => i !== p.blinding?.annotator_id)) throw new Error('this blinded package belongs to one annotator only');
  for (const t of tasks) {
    const c = p.study?.clips.find((x) => x.clip_id === t.clip_id);
    if (!c) warnings.push(`task clip ${t.clip_id} is not in the study manifest`);
    else {
      if (t.video_sha256 && c.video_sha256 !== t.video_sha256) warnings.push(`task clip ${t.clip_id}: video hash differs from the manifest`);
      if (!t.video_sha256) t.video_sha256 = c.video_sha256;
      if (!c.eligible) warnings.push(`task clip ${t.clip_id} is not eligible: ${c.reasons.join('; ')}`);
    }
  }
  const annotators = [...p.annotators];
  for (const id of ids) if (!annotators.some((a) => a.annotator_id === id)) annotators.push({ annotator_id: id, display_name: '', role: 'annotator' });
  const at = nowIso();
  return {
    project: { ...p, annotators, tasks: [...p.tasks.filter((t) => !ids.includes(t.annotator_id)), ...tasks], updated_at: at,
      log: [...p.log, { at, action: 'import_tasks', detail: `${tasks.length} tasks for ${ids.join(', ')} (${tasks[0]?.source ?? ''})` }] },
    warnings,
  };
}

/** Tasks in manifest order for each annotator (eligible pilot clips), when no work order is used. */
export function tasksFromManifest(p: Project, annotatorIds: string[]): Task[] {
  if (!p.study) throw new Error('import a study manifest first');
  return annotatorIds.flatMap((a) => p.study!.clips.filter((c) => c.role === 'pilot' && c.eligible).map((c, i) => ({
    task_id: `${a}:main:${i}:${c.clip_id}`, annotator_id: a, clip_id: c.clip_id, video_sha256: c.video_sha256, block: 'main' as const, order: i, source: 'manifest order',
  })));
}

export type TaskState = 'media_missing' | 'not_eligible' | 'not_started' | 'in_progress' | 'complete' | 'frozen';

export function taskStatus(p: Project, t: Task): { state: TaskState; mediaId: string | null; reviewed: boolean; detail: string } {
  const c = p.study?.clips.find((x) => x.clip_id === t.clip_id);
  if (c && !c.eligible) return { state: 'not_eligible', mediaId: null, reviewed: false, detail: c.reasons.join('; ') };
  const m = p.media.find((x) => x.sha256 === t.video_sha256);
  if (!m) return { state: 'media_missing', mediaId: null, reviewed: false, detail: 'import the original video (matched by SHA-256)' };
  const s = p.annotation_sets.find((x) => x.media_id === m.media_id && x.annotator_id === t.annotator_id);
  if (!s) return { state: 'not_started', mediaId: m.media_id, reviewed: false, detail: '' };
  const reviewed = s.review?.status === 'reviewed';
  if (s.status === 'frozen') return { state: 'frozen', mediaId: m.media_id, reviewed, detail: s.content_sha256 ?? '' };
  return { state: s.completion.status === 'complete' ? 'complete' : 'in_progress', mediaId: m.media_id, reviewed, detail: `${s.annotations.length} annotations` };
}
