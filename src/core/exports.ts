/**
 * Export / import.
 *
 *  - Project export (`mas-export/1.0.0`): the whole project document + provenance; NO media bytes.
 *  - CSV: temporal events; spatial annotations (coordinates as JSON in one column).
 *  - Movement Health adapter: one `lowerlimb-gait-annotation/0.1.0` file per (video, annotator) set, the
 *    schema used by the research pipeline (`lowerlimb.gait.bench.annotations`) and the S1 tool. Event
 *    definitions are copied verbatim; nothing in the research pipeline needs to change.
 */
import { canonicalJson, sha256Text } from './hash';
import { verifyFrozenSets } from './project';
import { validateSet, windowsOf } from './validate';
import {
  APP_NAME, APP_VERSION, DEFAULT_SHORTCUTS, EXPORT_SCHEMA, ExportEnvelope, IC_DEFINITION, Project, TO_DEFINITION,
  type AnnotationSet, type MediaRecord, type SpatialAnnotation, type TemporalAnnotation,
} from './schema';

export async function projectContentHash(p: Project): Promise<string> {
  return sha256Text(canonicalJson(p));
}

export async function exportProject(p: Project, at = new Date().toISOString()): Promise<ExportEnvelope> {
  return {
    export_schema: EXPORT_SCHEMA, exported_at: at, exported_by: { app: APP_NAME, version: APP_VERSION },
    provenance: {
      project_id: p.project_id, project_content_sha256: await projectContentHash(p), includes_media_bytes: false,
      note: 'Annotations and media metadata only. Media files are identified by SHA-256 and must be relinked on import.',
    },
    project: p,
  };
}

export interface ImportResult {
  project: Project;
  warnings: string[];
}

/** Parse and validate an export (or a bare project document). Refuses unknown major versions and integrity failures. */
export async function importProject(text: string): Promise<ImportResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`not valid JSON: ${(e as Error).message}`);
  }
  const warnings: string[] = [];
  const obj = raw as Record<string, unknown>;
  let projectRaw: unknown = raw;
  if (obj && typeof obj === 'object' && 'export_schema' in obj) {
    const es = String(obj.export_schema);
    if (!es.startsWith('mas-export/1.')) throw new Error(`unsupported export schema ${es}`);
    const env = ExportEnvelope.safeParse(raw);
    if (!env.success) throw new Error(`invalid export: ${formatZod(env.error)}`);
    const h = await projectContentHash((obj as { project: Project }).project);   // hash the file as written (before defaults are filled in)
    if (h !== env.data.provenance.project_content_sha256) {
      // Possible causes: hand edits, or defaults filled in by a newer schema. Annotations are kept but flagged.
      warnings.push('project content hash differs from the export provenance (file edited after export?)');
    }
    projectRaw = env.data.project;
  } else if (obj && typeof obj === 'object' && 'schema_version' in obj) {
    const v = String(obj.schema_version);
    if (!v.startsWith('mas-project/1.')) throw new Error(`unsupported project schema ${v}`);
  } else {
    throw new Error('not a Movement Annotation Studio export or project');
  }
  const parsed = Project.safeParse(projectRaw);
  if (!parsed.success) throw new Error(`invalid project: ${formatZod(parsed.error)}`);
  if (parsed.data.schema_version !== 'mas-project/1.1.0') warnings.push(`project schema ${parsed.data.schema_version}: upgraded to mas-project/1.1.0 (1.1 fields default; frozen 1.0 sets keep hash v1)`);
  parsed.data.schema_version = 'mas-project/1.1.0';
  parsed.data.settings.shortcuts = { ...DEFAULT_SHORTCUTS, ...parsed.data.settings.shortcuts };   // new actions get their default keys
  const problems = await verifyFrozenSets(parsed.data);
  if (problems.length) throw new Error(`frozen annotation sets failed integrity checks: ${problems.join('; ')}`);
  for (const s of parsed.data.annotation_sets) {
    const m = parsed.data.media.find((x) => x.media_id === s.media_id);
    if (!m) throw new Error(`annotation set ${s.set_id} refers to missing media ${s.media_id}`);
    for (const a of s.annotations) {
      if (a.set_id !== s.set_id || a.media_id !== s.media_id) throw new Error(`annotation ${a.annotation_id} is inconsistent with its set`);
      if (a.frame_index !== null && m.video && a.frame_index >= m.video.frame_count)
        throw new Error(`annotation ${a.annotation_id}: frame ${a.frame_index} outside the video (${m.video.frame_count} frames)`);
    }
  }
  return { project: parsed.data, warnings };
}

function formatZod(err: { issues: { path: (string | number)[]; message: string }[] }): string {
  return err.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

export const EVENT_CSV_COLUMNS = [
  'annotation_id', 'project_id', 'media_id', 'clip_id', 'media_sha256', 'set_id', 'set_status', 'annotator_id', 'label',
  'event_type', 'side', 'camera_side', 'frame_index', 'timestamp_s', 'pts_ticks', 'timescale', 'frame_accuracy',
  'confidence', 'visibility', 'contact_type', 'duplicate_override', 'notes', 'created_at', 'updated_at', 'schema_version',
];

export function eventsCsv(p: Project): string {
  const rows: unknown[][] = [EVENT_CSV_COLUMNS];
  for (const s of p.annotation_sets) {
    const m = p.media.find((x) => x.media_id === s.media_id)!;
    for (const a of s.annotations) {
      if (a.annotation_type !== 'temporal_event') continue;
      rows.push([a.annotation_id, a.project_id, a.media_id, m.clip_id, m.sha256, s.set_id, s.status, a.annotator_id, a.label,
        a.event_type, a.side, a.camera_side, a.frame_index, a.timestamp_s.toFixed(6), a.pts_ticks, m.video?.timescale ?? '',
        a.frame_accuracy, a.confidence, a.visibility, a.contact_type, a.duplicate_override, a.notes, a.created_at, a.updated_at,
        a.schema_version]);
    }
  }
  return csv(rows);
}

export const SPATIAL_CSV_COLUMNS = [
  'annotation_id', 'project_id', 'media_id', 'clip_id', 'media_sha256', 'set_id', 'annotator_id', 'label', 'geometry_type',
  'coordinate_space', 'coordinates_json', 'frame_index', 'timestamp_s', 'source_width', 'source_height', 'structure_basis',
  'side', 'camera_side', 'confidence', 'visibility', 'notes', 'created_at', 'updated_at', 'schema_version',
];

export function spatialCsv(p: Project): string {
  const rows: unknown[][] = [SPATIAL_CSV_COLUMNS];
  for (const s of p.annotation_sets) {
    const m = p.media.find((x) => x.media_id === s.media_id)!;
    for (const a of s.annotations) {
      if (a.annotation_type !== 'spatial') continue;
      rows.push([a.annotation_id, a.project_id, a.media_id, m.clip_id, m.sha256, s.set_id, a.annotator_id, a.label, a.geometry_type,
        a.coordinate_space, JSON.stringify(a.coordinates), a.frame_index, a.timestamp_s, m.width, m.height, a.structure_basis,
        a.side, a.camera_side, a.confidence, a.visibility, a.notes, a.created_at, a.updated_at, a.schema_version]);
    }
  }
  return csv(rows);
}

// ------------------------------------------------------------------ Movement Health adapter

export const MH_SCHEMA = 'lowerlimb-gait-annotation/0.1.0';
export const MH_PROTOCOL = 'gait-ic-to-video-protocol/0.1';
export const MH_EVENT_DEFINITIONS = { initial_contact: IC_DEFINITION, toe_off: TO_DEFINITION };
export const MH_VIDEO_CONTACT_NOTE =
  'Video-observed contact is a visual judgement; it is not equivalent to force-plate events defined by a loading threshold.';

export interface MhExportOptions {
  /** include t_s (container PTS, seconds from frame 0, rounded to 0.1 ms). Default false: the pipeline resolves frames itself. */
  includeTimestamps?: boolean;
}

export interface MhExportResult {
  fileName: string;
  document: Record<string, unknown>;
  warnings: string[];
}

/** Map one annotation set to the Movement Health gait annotation schema (0.1.0). See docs/INTEROPERABILITY.md. */
export function toMovementHealth(p: Project, s: AnnotationSet, opts: MhExportOptions = {}): MhExportResult {
  const m: MediaRecord | undefined = p.media.find((x) => x.media_id === s.media_id);
  if (!m || m.kind !== 'video' || !m.video) throw new Error('Movement Health gait annotations need a video');
  if (m.applicability.status === 'not_applicable') throw new Error(`media marked not applicable (${m.applicability.reason}): not exported`);
  const warnings: string[] = [];
  const n = m.video.frame_count;
  const mirrorVerified = m.mirror_status !== 'unknown';
  const near = m.near_limb_anatomical === 'left' || m.near_limb_anatomical === 'right' ? m.near_limb_anatomical : null;
  if (!mirrorVerified) warnings.push('mirror status unverified: anatomical sides are NOT exported (labels kept in event notes); set it in the media panel');
  if (m.video.frame_accuracy !== 'exact_decode') warnings.push(`frame accuracy is ${m.video.frame_accuracy}: frame indices may not match the pipeline`);
  if (m.video.excluded_samples > 0 || m.video.edit_list.length > 1) warnings.push('edit list present: verify frame indexing against the pipeline (tools/verify_frame_map.py)');
  if (s.completion.status !== 'complete') warnings.push('set is not marked complete: the absence of an event is not interpretable as "no event"');
  const issues = validateSet(s, m, { study: Boolean(p.study) });
  for (const i of issues.filter((x) => x.level === 'error')) warnings.push(`validation error: ${i.message}`);
  // derive a camera side from the anatomical side when the near limb is known (and vice versa)
  const cameraFor = (side: string | null) => (near && (side === 'left' || side === 'right') ? (side === near ? 'near' : 'far') : null);

  const events: Record<string, unknown>[] = [];
  for (const a of s.annotations) {
    if (a.annotation_type !== 'temporal_event') continue;
    const e = a as TemporalAnnotation;
    if (e.event_type !== 'initial_contact' && e.event_type !== 'toe_off') { warnings.push(`${e.annotation_id}: label ${e.label} is not IC/TO; skipped`); continue; }
    if (e.visibility === 'not_observable') { warnings.push(`${e.annotation_id}: not_observable events are not exported; use an unobservable interval`); continue; }
    const anatomical = mirrorVerified && (e.side === 'left' || e.side === 'right') ? e.side : null;
    const camera = e.camera_side === 'near' || e.camera_side === 'far' ? e.camera_side : (mirrorVerified ? cameraFor(e.side) : null);
    if (!anatomical && !camera) { warnings.push(`${e.annotation_id}: no verifiable side (set camera side near/far, or verify the mirror status); skipped`); continue; }
    const flags = new Set<string>(e.flags);
    if (e.visibility === 'partially_occluded') flags.add('partially_occluded');
    if (e.visibility === 'occluded') flags.add('occluded');
    if (e.confidence === 'ambiguous' && flags.size === 0 && !e.notes.trim()) flags.add('other');
    const note = [e.notes.trim(), `MAS label ${e.label}`, e.frame_accuracy !== 'exact_decode' ? `frame_accuracy=${e.frame_accuracy}` : '']
      .filter(Boolean).join('; ');
    const ev: Record<string, unknown> = {
      id: e.annotation_id, type: e.event_type, frame: e.frame_index, anatomical_side: anatomical, camera_side: camera,
      certainty: e.confidence, earliest_frame: e.earliest_frame, latest_frame: e.latest_frame,
      contact_type: e.event_type === 'initial_contact' ? e.contact_type : null, flags: [...flags].sort(), note,
    };
    if (opts.includeTimestamps) ev.t_s = Math.round(e.timestamp_s * 1e4) / 1e4;
    events.push(ev);
  }
  events.sort((a, b) => (a.frame as number) - (b.frame as number));

  // windows: one envelope window; gaps between several windows become don't-care (not_annotatable)
  let wins = windowsOf(s);
  if (!wins.length) {
    wins = [[0, n - 1]];
    warnings.push('no analysis window: the whole video is exported as the annotated window');
  }
  wins = [...wins].sort((a, b) => a[0] - b[0]);
  const window: [number, number] = [wins[0][0], wins[wins.length - 1][1]];
  const dontCare: Record<string, unknown>[] = [];
  for (let i = 1; i < wins.length; i++) {
    if (wins[i][0] > wins[i - 1][1] + 1) dontCare.push({ start_frame: wins[i - 1][1] + 1, end_frame: wins[i][0] - 1, reason: 'not_annotatable',
      event_types: ['initial_contact', 'toe_off'], anatomical_side: null, camera_side: null, label_side: null, note: 'between MAS analysis windows (not annotated)' });
  }
  for (const iv of s.unobservable_intervals) {
    let anatomical: string | null = null;
    let camera: string | null = iv.camera_side;
    if (iv.side) {
      if (mirrorVerified) {
        anatomical = iv.side;
        if (!camera) camera = cameraFor(iv.side);
      } else if (!camera) {
        // without a verified mirror status a left/right scope (and its near/far mapping) may be mirrored
        warnings.push(`unobservable interval ${iv.interval_id}: ${iv.side}-side scope cannot be verified (mirror status unknown); exported for BOTH sides (conservative)`);
      }
    }
    dontCare.push({ start_frame: iv.start_frame, end_frame: iv.end_frame, reason: iv.reason, event_types: [...iv.event_types],
      anatomical_side: anatomical, camera_side: camera, label_side: null, note: [iv.note.trim(), `MAS interval ${iv.interval_id}`].filter(Boolean).join('; ') });
  }
  dontCare.sort((a, b) => (a.start_frame as number) - (b.start_frame as number));
  const document = {
    schema_version: MH_SCHEMA, protocol_version: MH_PROTOCOL, event_definitions: { ...MH_EVENT_DEFINITIONS },
    video_contact_note: MH_VIDEO_CONTACT_NOTE, source: 'human', clip_id: m.clip_id, video_sha256: m.sha256,
    rater_id: s.annotator_id, blinded_to_algorithm_output: s.blinded_to_algorithm_output, consensus_of: [],
    annotated_at: s.frozen_at ?? new Date().toISOString(), tool: `${APP_NAME} ${APP_VERSION}`,
    annotated_window_s: null, annotated_window_frames: window, events, dont_care: dontCare,
    notes: masNotes({
      mas_notes_version: '1', mas_set_id: s.set_id, mas_set_status: s.status, mas_content_sha256: s.content_sha256 ?? '',
      mas_completion_status: s.completion.status, mas_completed_at: s.completion.completed_at ?? '',
      mas_analysis_windows: JSON.stringify(windowsOf(s)), mas_unobservable_intervals: String(s.unobservable_intervals.length),
      mas_mirror_status: m.mirror_status, mas_near_limb: m.near_limb_anatomical ?? 'unknown', mas_frame_accuracy: m.video.frame_accuracy,
      consent_reference: m.consent_reference, frame_timing: `${m.video.frame_timing_source}; timescale ${m.video.timescale}`,
    }, s.notes),
  };
  if (n - 1 < window[1]) warnings.push('window exceeds the video');
  return { fileName: `${m.clip_id}.${s.annotator_id}.gait-annotation.json`, document, warnings };
}

/**
 * Machine-readable block in the Movement Health `notes` field (the MH schema has no fields for these):
 *   [movement-annotation-studio]
 *   key: value            (one per line; keys below; values never contain newlines)
 *   [rater notes]
 *   free text
 * Keys (mas_notes_version 1): mas_set_id, mas_set_status (in_progress|frozen), mas_content_sha256,
 * mas_completion_status (in_progress|complete), mas_completed_at, mas_analysis_windows (JSON [[start,end],...]),
 * mas_unobservable_intervals (count; the intervals themselves are the file's dont_care entries),
 * mas_mirror_status, mas_near_limb, mas_frame_accuracy, consent_reference, frame_timing.
 */
export function masNotes(fields: Record<string, string>, raterNotes: string): string {
  const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  return [`[${APP_NAME}]`, ...Object.entries(fields).map(([k, v]) => `${k}: ${clean(v)}`), '[rater notes]', raterNotes, ''].join('\n');
}

export function parseMasNotes(notes: string): Record<string, string> | null {
  const head = `[${APP_NAME}]`;
  if (!notes.startsWith(head)) return null;
  const block = notes.slice(head.length).split('[rater notes]')[0];
  const out: Record<string, string> = {};
  for (const line of block.split('\n')) {
    const i = line.indexOf(': ');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 2).trim();
  }
  return out;
}

export function spatialSummary(a: SpatialAnnotation): string {
  return `${a.geometry_type} ${a.coordinates.map(([x, y]) => `(${x.toFixed(1)}, ${y.toFixed(1)})`).join(' ')}`;
}
