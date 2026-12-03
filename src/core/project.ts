/**
 * Pure, immutable project operations: annotation sets, temporal events, spatial shapes, freezing,
 * blinded packages and review merges. Every function returns a NEW project; inputs are never mutated.
 */
import {
  ANNOTATION_SCHEMA, APP_NAME, APP_VERSION, COORDINATE_SPACE, DEFAULT_SHORTCUTS, PROJECT_SCHEMA,
  defaultLabels,
  type Annotation, type AnnotationSet, type Annotator, type MediaRecord, type Project, type SpatialAnnotation,
  type TemporalAnnotation,
} from './schema';
import { canonicalJson, sha256Text } from './hash';

export class FrozenSetError extends Error {}
export class BlindingError extends Error {}

export const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

export function createProject(name: string, annotators: Annotator[] = [], at = nowIso()): Project {
  return {
    schema_version: PROJECT_SCHEMA, project_id: newId('prj'), name, created_at: at, updated_at: at,
    app: { name: APP_NAME, version: APP_VERSION }, mode: 'standard', blinding: null, labels: defaultLabels(),
    annotators, media: [], annotation_sets: [],
    settings: { shortcuts: { ...DEFAULT_SHORTCUTS }, near_duplicate_frames: 3 },
    log: [{ at, action: 'create_project', detail: name }],
  };
}

const touch = (p: Project, action?: string, detail = ''): Project => {
  const at = nowIso();
  return { ...p, updated_at: at, log: action ? [...p.log, { at, action, detail }] : p.log };
};

export function addAnnotator(p: Project, a: Annotator): Project {
  if (p.mode === 'blinded_annotator') throw new BlindingError('a blinded annotator package holds exactly one annotator');
  if (p.annotators.some((x) => x.annotator_id === a.annotator_id)) return p;
  return touch({ ...p, annotators: [...p.annotators, a] }, 'add_annotator', a.annotator_id);
}

export function addMedia(p: Project, m: MediaRecord): Project {
  if (p.media.some((x) => x.sha256 === m.sha256)) throw new Error(`this file is already in the project (${m.file_name})`);
  return touch({ ...p, media: [...p.media, m] }, 'import_media', `${m.file_name} sha256=${m.sha256.slice(0, 12)}`);
}

export function removeMedia(p: Project, mediaId: string): Project {
  if (p.annotation_sets.some((s) => s.media_id === mediaId && s.annotations.length > 0))
    throw new Error('media has annotations; delete or export them first');
  return touch(
    { ...p, media: p.media.filter((m) => m.media_id !== mediaId), annotation_sets: p.annotation_sets.filter((s) => s.media_id !== mediaId) },
    'remove_media', mediaId,
  );
}

export function findSet(p: Project, mediaId: string, annotatorId: string): AnnotationSet | undefined {
  return p.annotation_sets.find((s) => s.media_id === mediaId && s.annotator_id === annotatorId);
}

export function ensureSet(p: Project, mediaId: string, annotatorId: string): [Project, AnnotationSet] {
  const ex = findSet(p, mediaId, annotatorId);
  if (ex) return [p, ex];
  if (!p.media.some((m) => m.media_id === mediaId)) throw new Error('unknown media');
  if (!p.annotators.some((a) => a.annotator_id === annotatorId)) throw new Error('unknown annotator');
  if (p.mode === 'blinded_annotator' && p.blinding?.annotator_id !== annotatorId)
    throw new BlindingError('this blinded package belongs to another annotator');
  const s: AnnotationSet = {
    set_id: newId('set'), media_id: mediaId, annotator_id: annotatorId, status: 'in_progress', created_at: nowIso(),
    frozen_at: null, content_sha256: null, blinded_to_algorithm_output: true, annotated_window: null, notes: '', annotations: [],
  };
  return [{ ...p, annotation_sets: [...p.annotation_sets, s] }, s];
}

function replaceSet(p: Project, s: AnnotationSet, action?: string, detail?: string): Project {
  return touch({ ...p, annotation_sets: p.annotation_sets.map((x) => (x.set_id === s.set_id ? s : x)) }, action, detail);
}

function editable(s: AnnotationSet) {
  if (s.status === 'frozen') throw new FrozenSetError('this annotation set is frozen and cannot be changed');
}

export function mediaById(p: Project, id: string): MediaRecord {
  const m = p.media.find((x) => x.media_id === id);
  if (!m) throw new Error(`unknown media ${id}`);
  return m;
}

export function frameTime(m: MediaRecord, k: number): { timestamp_s: number; pts_ticks: number | null } {
  if (!m.video) return { timestamp_s: 0, pts_ticks: null };
  const v = m.video;
  if (k < 0 || k >= v.frame_count) throw new Error(`frame ${k} outside 0..${v.frame_count - 1}`);
  const pts = v.pts_ticks[k];
  return { timestamp_s: (pts - v.first_pts_ticks) / v.timescale, pts_ticks: pts };
}

export interface AddEventResult {
  project: Project;
  annotation?: TemporalAnnotation;
  duplicate?: TemporalAnnotation;
  nearby: TemporalAnnotation[];
}

/** Create a temporal event at frame k. An identical label at the same frame is refused unless override. */
export function addTemporalEvent(
  p: Project, args: { mediaId: string; annotatorId: string; labelId: string; frameIndex: number; override?: boolean },
): AddEventResult {
  const label = p.labels.find((l) => l.label_id === args.labelId);
  if (!label || label.annotation_type !== 'temporal_event') throw new Error(`not a temporal label: ${args.labelId}`);
  const m = mediaById(p, args.mediaId);
  if (m.kind !== 'video' || !m.video) throw new Error('temporal events need a video');
  const [p1, set] = ensureSet(p, args.mediaId, args.annotatorId);
  editable(set);
  const { timestamp_s, pts_ticks } = frameTime(m, args.frameIndex);
  const events = set.annotations.filter((a): a is TemporalAnnotation => a.annotation_type === 'temporal_event' && a.label === label.label_id);
  const duplicate = events.find((e) => e.frame_index === args.frameIndex);
  const nearby = events.filter((e) => e.frame_index !== args.frameIndex && Math.abs(e.frame_index - args.frameIndex) <= p.settings.near_duplicate_frames);
  if (duplicate && !args.override) return { project: p1, duplicate, nearby };
  const at = nowIso();
  const a: TemporalAnnotation = {
    annotation_id: newId('evt'), schema_version: ANNOTATION_SCHEMA, project_id: p.project_id, media_id: m.media_id,
    set_id: set.set_id, label: label.label_id, annotator_id: args.annotatorId, side: label.side, camera_side: null,
    confidence: 'certain', visibility: 'visible', notes: '', created_at: at, updated_at: at,
    annotation_type: 'temporal_event', event_type: label.event_type ?? 'other', frame_index: args.frameIndex,
    timestamp_s, pts_ticks, frame_accuracy: m.video.frame_accuracy, contact_type: null,
    duplicate_override: Boolean(duplicate && args.override),
  };
  const s2 = { ...set, annotations: sortAnnotations([...set.annotations, a]) };
  return { project: replaceSet(p1, s2), annotation: a, nearby };
}

export function addSpatial(
  p: Project,
  args: { mediaId: string; annotatorId: string; labelId: string; geometry: SpatialAnnotation['geometry_type']; coordinates: [number, number][]; frameIndex: number | null },
): { project: Project; annotation: SpatialAnnotation } {
  const label = p.labels.find((l) => l.label_id === args.labelId);
  if (!label || label.annotation_type !== 'spatial') throw new Error(`not a spatial label: ${args.labelId}`);
  validateGeometry(args.geometry, args.coordinates);
  const m = mediaById(p, args.mediaId);
  for (const [x, y] of args.coordinates) {
    if (!(x >= 0 && y >= 0 && x <= m.width && y <= m.height)) throw new Error(`coordinate (${x}, ${y}) outside the ${m.width}x${m.height} image`);
  }
  const frame = m.kind === 'video' ? args.frameIndex : null;
  if (m.kind === 'video' && frame === null) throw new Error('video spatial annotations need a frame index');
  const [p1, set] = ensureSet(p, args.mediaId, args.annotatorId);
  editable(set);
  const at = nowIso();
  const t = frame === null ? null : frameTime(m, frame).timestamp_s;
  const a: SpatialAnnotation = {
    annotation_id: newId('shp'), schema_version: ANNOTATION_SCHEMA, project_id: p.project_id, media_id: m.media_id,
    set_id: set.set_id, label: label.label_id, annotator_id: args.annotatorId, side: label.side, camera_side: null,
    confidence: 'certain', visibility: 'visible', notes: '', created_at: at, updated_at: at, annotation_type: 'spatial',
    geometry_type: args.geometry, coordinates: args.coordinates.map(([x, y]) => [x, y] as [number, number]),
    coordinate_space: COORDINATE_SPACE, frame_index: frame, timestamp_s: t,
    frame_accuracy: m.video ? m.video.frame_accuracy : 'not_applicable', structure_basis: label.basis ?? 'visible_surface',
  };
  return { project: replaceSet(p1, { ...set, annotations: sortAnnotations([...set.annotations, a]) }), annotation: a };
}

export function validateGeometry(g: SpatialAnnotation['geometry_type'], c: [number, number][]) {
  const n = c.length;
  const ok = g === 'point' ? n === 1 : g === 'polyline' ? n >= 2 : g === 'polygon' ? n >= 3 : n === 2;
  if (!ok) throw new Error(`${g} needs ${g === 'point' ? '1' : g === 'polyline' ? '>= 2' : g === 'polygon' ? '>= 3' : '2 (opposite corners)'} points, got ${n}`);
  if (c.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) throw new Error('non-finite coordinate');
}

const EDITABLE = new Set(['label', 'side', 'camera_side', 'confidence', 'visibility', 'notes', 'frame_index', 'contact_type', 'coordinates', 'structure_basis']);

export function updateAnnotation(p: Project, setId: string, annotationId: string, patch: Partial<Annotation>): Project {
  const set = p.annotation_sets.find((s) => s.set_id === setId);
  if (!set) throw new Error('unknown set');
  editable(set);
  for (const k of Object.keys(patch)) if (!EDITABLE.has(k)) throw new Error(`field ${k} is not editable`);
  const m = mediaById(p, set.media_id);
  const annotations = set.annotations.map((a) => {
    if (a.annotation_id !== annotationId) return a;
    let next = { ...a, ...patch, updated_at: nowIso() } as Annotation;
    if (patch.label !== undefined) {
      const l = p.labels.find((x) => x.label_id === patch.label);
      if (!l || l.annotation_type !== a.annotation_type) throw new Error('label type mismatch');
      if (next.annotation_type === 'temporal_event') next = { ...next, event_type: l.event_type ?? 'other', side: l.side } as Annotation;
    }
    if (patch.frame_index !== undefined && patch.frame_index !== null && m.video) {
      const ft = frameTime(m, patch.frame_index);
      next = next.annotation_type === 'temporal_event'
        ? { ...next, timestamp_s: ft.timestamp_s, pts_ticks: ft.pts_ticks }
        : { ...next, timestamp_s: ft.timestamp_s };
    }
    if (next.annotation_type === 'spatial') {
      validateGeometry(next.geometry_type, next.coordinates);
    }
    return next;
  });
  if (annotations === set.annotations) return p;
  return replaceSet(p, { ...set, annotations: sortAnnotations(annotations) });
}

export function deleteAnnotation(p: Project, setId: string, annotationId: string): Project {
  const set = p.annotation_sets.find((s) => s.set_id === setId);
  if (!set) throw new Error('unknown set');
  editable(set);
  return replaceSet(p, { ...set, annotations: set.annotations.filter((a) => a.annotation_id !== annotationId) });
}

export function sortAnnotations(a: Annotation[]): Annotation[] {
  return [...a].sort((x, y) => (x.frame_index ?? -1) - (y.frame_index ?? -1) || x.label.localeCompare(y.label) || x.annotation_id.localeCompare(y.annotation_id));
}

/**
 * Content hash of a set: canonical JSON of the annotator, window, notes, blinding flag and annotations,
 * with container identifiers (project_id, media_id, set_id) removed so that a review merge which
 * re-maps media ids does not invalidate the hash. The media itself is bound by its SHA-256 in the export.
 */
export function setHashPayload(s: AnnotationSet) {
  const { annotator_id, annotated_window, notes, blinded_to_algorithm_output } = s;
  const annotations = s.annotations.map((a) => {
    const { project_id: _p, media_id: _m, set_id: _s, ...rest } = a;
    return rest;
  });
  return { annotator_id, annotated_window, notes, blinded_to_algorithm_output, annotations };
}

export async function setContentHash(s: AnnotationSet): Promise<string> {
  return sha256Text(canonicalJson(setHashPayload(s)));
}

export async function freezeSet(p: Project, setId: string): Promise<Project> {
  const set = p.annotation_sets.find((s) => s.set_id === setId);
  if (!set) throw new Error('unknown set');
  editable(set);
  const h = await setContentHash(set);
  return replaceSet(p, { ...set, status: 'frozen', frozen_at: nowIso(), content_sha256: h }, 'freeze_set', `${set.annotator_id} ${set.media_id} sha256=${h}`);
}

export async function verifyFrozenSets(p: Project): Promise<string[]> {
  const out: string[] = [];
  for (const s of p.annotation_sets) {
    if (s.status !== 'frozen') continue;
    if (!s.content_sha256) out.push(`${s.set_id}: frozen without a content hash`);
    else if ((await setContentHash(s)) !== s.content_sha256) out.push(`${s.set_id} (${s.annotator_id}): content changed after freezing`);
  }
  return out;
}

/**
 * A blinded package for one annotator: same media metadata and labels, ONLY that annotator's own sets.
 * Other annotators' data are not present in the file at all (the boundary is the data, not the UI).
 */
export function makeBlindedPackage(p: Project, annotatorId: string): Project {
  const a = p.annotators.find((x) => x.annotator_id === annotatorId);
  if (!a) throw new Error('unknown annotator');
  const at = nowIso();
  return {
    ...p, project_id: newId('prj'), name: `${p.name} — blinded package ${annotatorId}`, created_at: at, updated_at: at,
    mode: 'blinded_annotator', annotators: [a],
    blinding: { annotator_id: annotatorId, source_project_id: p.project_id, created_at: at, note: 'Contains only this annotator\'s sets; other annotators\' data are not included.' },
    annotation_sets: p.annotation_sets.filter((s) => s.annotator_id === annotatorId),
    log: [{ at, action: 'create_blinded_package', detail: `from ${p.project_id} for ${annotatorId}` }],
  };
}

/** Merge annotation sets of another project (e.g. a returned blinded package) into a review project. */
export async function mergeForReview(p: Project, other: Project): Promise<{ project: Project; report: string[] }> {
  if (p.mode === 'blinded_annotator') throw new BlindingError('cannot import other annotation sets into a blinded package');
  const report: string[] = [];
  const problems = await verifyFrozenSets(other);
  if (problems.length) throw new Error(`integrity check failed: ${problems.join('; ')}`);
  let out: Project = { ...p, mode: 'review' };
  for (const s of other.annotation_sets) {
    const om = other.media.find((m) => m.media_id === s.media_id);
    const mine = om && out.media.find((m) => m.sha256 === om.sha256);
    if (!mine) { report.push(`skipped set ${s.set_id}: media ${om?.file_name ?? s.media_id} not in this project (sha256 mismatch)`); continue; }
    if (out.annotation_sets.some((x) => x.set_id === s.set_id)) { report.push(`skipped set ${s.set_id}: already present`); continue; }
    if (out.annotation_sets.some((x) => x.media_id === mine.media_id && x.annotator_id === s.annotator_id)) {
      report.push(`skipped set ${s.set_id}: ${s.annotator_id} already has a set for ${mine.file_name}`); continue;
    }
    const ann = other.annotators.find((a) => a.annotator_id === s.annotator_id) ?? { annotator_id: s.annotator_id, display_name: '', role: 'annotator' as const };
    if (!out.annotators.some((a) => a.annotator_id === ann.annotator_id)) out = { ...out, annotators: [...out.annotators, ann] };
    const moved: AnnotationSet = { ...s, media_id: mine.media_id, annotations: s.annotations.map((a) => ({ ...a, media_id: mine.media_id, set_id: s.set_id })) };
    out = { ...out, annotation_sets: [...out.annotation_sets, moved] };
    report.push(`imported ${s.annotator_id} set for ${mine.file_name} (${s.annotations.length} annotations, ${s.status})`);
  }
  return { project: touch(out, 'merge_for_review', report.join(' | ')), report };
}
