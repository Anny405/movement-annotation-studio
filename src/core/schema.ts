/**
 * Versioned data model of Movement Annotation Studio (MAS).
 *
 *  - mas-project/1.0.0     the project document (labels, annotators, media metadata, annotation sets)
 *  - mas-annotation/1.0.0  each temporal or spatial annotation
 *  - mas-export/1.0.0      the export envelope (provenance; never contains media bytes)
 *
 * Coordinate convention (spatial, `source_pixels_v1`): continuous pixel coordinates in the UPRIGHT source
 * frame at its native resolution; origin at the top-left corner of the top-left pixel; x to the right,
 * y downward; the centre of pixel (i, j) is (i + 0.5, j + 0.5). Zoom, pan and display size never change
 * stored coordinates.
 *
 * Time convention (video): `frame_index` is the 0-based index in PRESENTATION order of the frames that a
 * player presents (container edit list applied). `timestamp_s` = (pts - pts of frame 0) / timescale, from
 * the container sample table; `pts_ticks` keeps the raw composition time for traceability.
 */
import { z } from 'zod';

export const PROJECT_SCHEMA = 'mas-project/1.1.0' as const;
export const ANNOTATION_SCHEMA = 'mas-annotation/1.1.0' as const;
/** Older versions accepted on import (no information is lost; 1.0.0 lacks the 1.1 fields, which default). */
export const PROJECT_SCHEMAS = ['mas-project/1.0.0', 'mas-project/1.1.0'] as const;
export const ANNOTATION_SCHEMAS = ['mas-annotation/1.0.0', 'mas-annotation/1.1.0'] as const;
export const EXPORT_SCHEMA = 'mas-export/1.0.0' as const;
export const COORDINATE_SPACE = 'source_pixels_v1' as const;
export const APP_NAME = 'movement-annotation-studio';
export const APP_VERSION = '0.2.0';

export const Confidence = z.enum(['certain', 'plus_minus_1_frame', 'plus_minus_2_frames', 'ambiguous']);
export const Visibility = z.enum(['visible', 'partially_occluded', 'occluded', 'not_observable']);
export const Side = z.enum(['left', 'right', 'unknown']);
export const CameraSide = z.enum(['near', 'far', 'unknown']);
export const GeometryType = z.enum(['point', 'polyline', 'polygon', 'bbox']);
export const EventType = z.enum(['initial_contact', 'toe_off', 'other']);
export const StructureBasis = z.enum(['visible_surface', 'visible_landmark', 'estimated_joint_center', 'inferred_internal']);
export const FrameAccuracy = z.enum(['exact_decode', 'approximate', 'not_applicable']);
export const MirrorStatus = z.enum(['unknown', 'confirmed_unmirrored', 'confirmed_mirrored']);
/** Movement Health flag vocabulary (lowerlimb-gait-annotation/0.1.0). */
export const EventFlag = z.enum(['occluded', 'partially_occluded', 'truncated_at_image_edge', 'motion_blur', 'scuff', 'sliding',
  'flat_foot_contact', 'forefoot_contact', 'partial_step', 'turn_or_stop', 'low_light', 'other']);
/** Movement Health DontCareReason vocabulary. */
export const UnobservableReason = z.enum(['not_visible', 'out_of_frame', 'not_annotatable', 'turn_or_stop', 'other']);

export const LabelDef = z.object({
  label_id: z.string().min(1),
  name: z.string().min(1),
  annotation_type: z.enum(['temporal_event', 'spatial']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  shortcut: z.string().nullable().default(null),
  event_type: EventType.nullable().default(null),
  side: Side.nullable().default(null),
  geometry_types: z.array(GeometryType).default([]),
  basis: StructureBasis.nullable().default(null),
  description: z.string().default(''),
});
export type LabelDef = z.infer<typeof LabelDef>;

export const Annotator = z.object({
  annotator_id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'pseudonymous id: letters, digits, _ or -'),
  display_name: z.string().default(''),
  role: z.enum(['annotator', 'reviewer', 'adjudicator']).default('annotator'),
});
export type Annotator = z.infer<typeof Annotator>;

export const VideoTiming = z.object({
  container: z.string(),
  codec: z.string(),
  timescale: z.number().int().positive(),
  frame_count: z.number().int().nonnegative(),
  pts_ticks: z.array(z.number().int()),          // presentation order, raw composition time (ticks)
  first_pts_ticks: z.number().int(),
  timestamp_origin: z.literal('first_presented_frame'),
  duration_s: z.number().nonnegative(),
  nominal_fps: z.number().nonnegative(),
  variable_frame_rate: z.boolean(),
  frame_interval_ms: z.object({ min: z.number(), median: z.number(), max: z.number() }).nullable(),
  edit_list: z.array(z.object({ segment_duration: z.number(), media_time: z.number(), media_rate: z.number() })).default([]),
  excluded_samples: z.number().int().nonnegative().default(0),
  frame_timing_source: z.enum(['container_sample_table', 'html_video_estimate']),
  frame_accuracy: FrameAccuracy,
  decoder: z.string().default(''),
});
export type VideoTiming = z.infer<typeof VideoTiming>;

export const MediaRecord = z.object({
  media_id: z.string().min(1),
  kind: z.enum(['video', 'image']),
  clip_id: z.string().min(1),
  file_name: z.string(),
  mime: z.string(),
  byte_size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  video: VideoTiming.nullable().default(null),
  mirror_status: MirrorStatus.default('unknown'),
  mirror_verification: z.string().default(''),
  near_limb_anatomical: Side.nullable().default(null),
  applicability: z
    .object({ status: z.enum(['applicable', 'not_applicable']), reason: z.string(), note: z.string() })
    .default({ status: 'applicable', reason: '', note: '' }),
  study_clip_id: z.string().nullable().default(null),
  consent_reference: z.string().default(''),
  conversion: z
    .object({ original_file_name: z.string(), original_sha256: z.string(), tool: z.string(), notes: z.string() })
    .nullable()
    .default(null),
  imported_at: z.string(),
  warnings: z.array(z.string()).default([]),
});
export type MediaRecord = z.infer<typeof MediaRecord>;

const base = {
  annotation_id: z.string().min(1),
  schema_version: z.enum(ANNOTATION_SCHEMAS),
  project_id: z.string().min(1),
  media_id: z.string().min(1),
  set_id: z.string().min(1),
  label: z.string().min(1),
  annotator_id: z.string().min(1),
  side: Side.nullable().default(null),
  camera_side: CameraSide.nullable().default(null),
  confidence: Confidence.default('certain'),
  visibility: Visibility.default('visible'),
  notes: z.string().default(''),
  created_at: z.string(),
  updated_at: z.string(),
};

export const TemporalAnnotation = z.object({
  ...base,
  annotation_type: z.literal('temporal_event'),
  event_type: EventType,
  frame_index: z.number().int().nonnegative(),
  timestamp_s: z.number().nonnegative(),
  pts_ticks: z.number().int().nullable(),
  frame_accuracy: FrameAccuracy,
  contact_type: z.enum(['heel', 'flat', 'forefoot', 'unclear']).nullable().default(null),
  duplicate_override: z.boolean().default(false),
  /** uncertainty range (inclusive) when confidence is not 'certain'; must bracket frame_index */
  earliest_frame: z.number().int().nonnegative().nullable().default(null),
  latest_frame: z.number().int().nonnegative().nullable().default(null),
  flags: z.array(EventFlag).default([]),
});
export type TemporalAnnotation = z.infer<typeof TemporalAnnotation>;

export const SpatialAnnotation = z.object({
  ...base,
  annotation_type: z.literal('spatial'),
  geometry_type: GeometryType,
  coordinates: z.array(z.tuple([z.number(), z.number()])).min(1),
  coordinate_space: z.literal(COORDINATE_SPACE),
  frame_index: z.number().int().nonnegative().nullable(),
  timestamp_s: z.number().nonnegative().nullable(),
  frame_accuracy: FrameAccuracy,
  structure_basis: StructureBasis.default('visible_surface'),
});
export type SpatialAnnotation = z.infer<typeof SpatialAnnotation>;

export const Annotation = z.discriminatedUnion('annotation_type', [TemporalAnnotation, SpatialAnnotation]);
export type Annotation = z.infer<typeof Annotation>;

/** A frame range the annotator has committed to annotate exhaustively (inclusive). */
export const AnalysisWindow = z.object({
  window_id: z.string().min(1),
  start_frame: z.number().int().nonnegative(),
  end_frame: z.number().int().nonnegative(),
  note: z.string().default(''),
});
export type AnalysisWindow = z.infer<typeof AnalysisWindow>;

/**
 * A frame range in which events of the given types (and side scope) MAY have occurred but cannot be judged.
 * Maps to Movement Health `dont_care`. side/camera_side null = both sides.
 */
export const UnobservableInterval = z.object({
  interval_id: z.string().min(1),
  start_frame: z.number().int().nonnegative(),
  end_frame: z.number().int().nonnegative(),
  reason: UnobservableReason,
  event_types: z.array(z.enum(['initial_contact', 'toe_off'])).min(1).default(['initial_contact', 'toe_off']),
  side: z.enum(['left', 'right']).nullable().default(null),
  camera_side: z.enum(['near', 'far']).nullable().default(null),
  note: z.string().default(''),
});
export type UnobservableInterval = z.infer<typeof UnobservableInterval>;

export const COMPLETION_STATEMENT =
  'All observable IC/TO events inside the analysis windows are annotated; periods where events could not be judged are marked as unobservable intervals.';

export const AnnotationSet = z.object({
  set_id: z.string().min(1),
  media_id: z.string().min(1),
  annotator_id: z.string().min(1),
  status: z.enum(['in_progress', 'frozen']),
  created_at: z.string(),
  frozen_at: z.string().nullable().default(null),
  content_sha256: z.string().nullable().default(null),
  blinded_to_algorithm_output: z.boolean().default(true),
  annotated_window: z.tuple([z.number().int(), z.number().int()]).nullable().default(null),   // legacy (1.0.0)
  notes: z.string().default(''),
  annotations: z.array(Annotation),
  analysis_windows: z.array(AnalysisWindow).default([]),
  unobservable_intervals: z.array(UnobservableInterval).default([]),
  completion: z
    .object({ status: z.enum(['in_progress', 'complete']), completed_at: z.string().nullable(), statement: z.string() })
    .default({ status: 'in_progress', completed_at: null, statement: '' }),
  review: z
    .object({ status: z.enum(['not_reviewed', 'in_review', 'reviewed']), reviewed_at: z.string().nullable(), reviewer_id: z.string(), note: z.string() })
    .nullable()
    .default(null),
  /** 1 = v0.1 payload (annotations only); 2 = adds windows, intervals and completion */
  content_hash_version: z.union([z.literal(1), z.literal(2)]).default(1),
});
export type AnnotationSet = z.infer<typeof AnnotationSet>;

export const ShortcutMap = z.record(z.string(), z.string());

export const StudyClip = z.object({
  clip_id: z.string().min(1),
  video_sha256: z.string(),
  subject: z.string(),
  data_kind: z.string(),
  session_id: z.string().default(''),
  pass_index: z.number().int().default(0),
  direction: z.string().default(''),
  near_limb_anatomical: Side.nullable().default(null),
  mirror_status: MirrorStatus.default('unknown'),
  mirror_verification: z.string().default(''),
  consent_reference: z.string().default(''),
  role: z.enum(['training', 'pilot']),
  eligible: z.boolean(),
  reasons: z.array(z.string()).default([]),
  notes: z.string().default(''),
});
export type StudyClip = z.infer<typeof StudyClip>;

export const Study = z.object({
  study_id: z.string(),
  manifest_file_name: z.string(),
  manifest_sha256: z.string(),
  manifest_format: z.string(),
  imported_at: z.string(),
  /** coordinator-entered subject codes that must not be annotated (stored with the study, never in code) */
  blocked_subject_codes: z.array(z.string()).default([]),
  allow_synthetic: z.boolean().default(false),
  clips: z.array(StudyClip),
});
export type Study = z.infer<typeof Study>;

export const Task = z.object({
  task_id: z.string(),
  annotator_id: z.string(),
  clip_id: z.string(),
  video_sha256: z.string(),
  block: z.enum(['training', 'main', 'repeat']),
  order: z.number().int(),
  source: z.string(),
});
export type Task = z.infer<typeof Task>;

export const Project = z.object({
  schema_version: z.enum(PROJECT_SCHEMAS),
  project_id: z.string().min(1),
  name: z.string().min(1),
  created_at: z.string(),
  updated_at: z.string(),
  app: z.object({ name: z.string(), version: z.string() }),
  mode: z.enum(['standard', 'blinded_annotator', 'review']).default('standard'),
  blinding: z
    .object({ annotator_id: z.string(), source_project_id: z.string(), created_at: z.string(), note: z.string() })
    .nullable()
    .default(null),
  labels: z.array(LabelDef),
  annotators: z.array(Annotator),
  media: z.array(MediaRecord),
  annotation_sets: z.array(AnnotationSet),
  settings: z.object({ shortcuts: ShortcutMap, near_duplicate_frames: z.number().int().nonnegative().default(3) }),
  log: z.array(z.object({ at: z.string(), action: z.string(), detail: z.string() })).default([]),
  study: Study.nullable().default(null),
  tasks: z.array(Task).default([]),
});
export type Project = z.infer<typeof Project>;

export const ExportEnvelope = z.object({
  export_schema: z.literal(EXPORT_SCHEMA),
  exported_at: z.string(),
  exported_by: z.object({ app: z.string(), version: z.string() }),
  provenance: z.object({
    project_id: z.string(),
    project_content_sha256: z.string(),
    includes_media_bytes: z.literal(false),
    note: z.string(),
  }),
  project: Project,
});
export type ExportEnvelope = z.infer<typeof ExportEnvelope>;

/** Default gait-event labels: Movement Health operational definitions (gait-ic-to-video-protocol/0.1). */
export const IC_DEFINITION = 'first video frame in which contact between the foot and the floor is observable';
export const TO_DEFINITION =
  'first video frame after the final observable contact between the foot and the floor (the foot has fully lost contact)';

export function defaultLabels(): LabelDef[] {
  const t = (id: string, name: string, color: string, key: string, ev: 'initial_contact' | 'toe_off', side: 'left' | 'right'): LabelDef => ({
    label_id: id, name, annotation_type: 'temporal_event', color, shortcut: key, event_type: ev, side,
    geometry_types: [], basis: null,
    description: `${ev === 'initial_contact' ? IC_DEFINITION : TO_DEFINITION}. Operational video definition, not a physical contact measurement.`,
  });
  const s = (id: string, name: string, color: string, geoms: ('point' | 'polyline' | 'polygon' | 'bbox')[], basis: z.infer<typeof StructureBasis>, desc: string): LabelDef => ({
    label_id: id, name, annotation_type: 'spatial', color, shortcut: null, event_type: null, side: null,
    geometry_types: geoms, basis, description: desc,
  });
  return [
    t('L_IC', 'Left Initial Contact', '#22c55e', '1', 'initial_contact', 'left'),
    t('R_IC', 'Right Initial Contact', '#3b82f6', '2', 'initial_contact', 'right'),
    t('L_TO', 'Left Toe-Off', '#f59e0b', '3', 'toe_off', 'left'),
    t('R_TO', 'Right Toe-Off', '#ef4444', '4', 'toe_off', 'right'),
    s('heel', 'Heel', '#e879f9', ['point'], 'visible_landmark', 'Most posterior visible point of the heel'),
    s('toe', 'Toe tip', '#fb7185', ['point'], 'visible_landmark', 'Most anterior visible point of the toes'),
    s('first_mt_head', 'First metatarsal head (apparent)', '#c084fc', ['point'], 'visible_landmark', 'Apparent location from the skin surface'),
    s('ankle_landmark', 'Ankle landmark (lateral malleolus, visible)', '#38bdf8', ['point'], 'visible_landmark', 'Visible bony prominence'),
    s('knee_center', 'Knee joint centre (estimated)', '#34d399', ['point'], 'estimated_joint_center', 'Estimated, not directly visible'),
    s('hip_center', 'Hip joint centre (estimated)', '#a3e635', ['point'], 'estimated_joint_center', 'Estimated, not directly visible'),
    s('medial_arch_region', 'Medial arch region (apparent)', '#fbbf24', ['polygon', 'polyline'], 'visible_surface', 'Apparent arch contour from the visible skin surface; not bone structure'),
    s('foot_contact_region', 'Foot contact region (apparent)', '#f97316', ['polygon', 'bbox'], 'visible_surface', 'Apparent foot-floor contact area as visible'),
    s('foot_outline', 'Foot outline', '#facc15', ['polyline', 'polygon'], 'visible_surface', 'Visible foot contour'),
  ];
}

export const DEFAULT_SHORTCUTS: Record<string, string> = {
  'label:L_IC': '1', 'label:R_IC': '2', 'label:L_TO': '3', 'label:R_TO': '4',
  'frame:prev': 'ArrowLeft', 'frame:next': 'ArrowRight', 'frame:prev10': 'Shift+ArrowLeft', 'frame:next10': 'Shift+ArrowRight',
  'play:toggle': ' ', 'edit:undo': 'Mod+z', 'edit:redo': 'Mod+Shift+z', 'edit:delete': 'Delete',
  'tool:select': 'v', 'tool:point': 'p', 'tool:polyline': 'l', 'tool:polygon': 'g', 'tool:bbox': 'b',
  'draw:finish': 'Enter', 'draw:cancel': 'Escape', 'event:next': ']', 'event:prev': '[',
  'window:mark': 'w', 'unobservable:mark': 'u',
};
