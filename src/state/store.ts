import { create } from 'zustand';
import { frameAtTime } from '../core/frameMap';
import { History } from '../core/history';
import {
  addAnnotator, addInterval, addMedia, addSpatial, addTemporalEvent, addWindow, createProject, deleteAnnotation, deleteInterval,
  deleteWindow, findSet, freezeSet, makeBlindedPackage, markComplete, mergeForReview, nowIso, removeMedia, reopenSet,
  setApplicability, setReview, updateAnnotation, updateInterval, updateWindow,
} from '../core/project';
import type { AnalysisWindow, UnobservableInterval } from '../core/schema';
import { applyStudy, applyTasks, linkMedia, parseManifest, parseWorkOrder, tasksFromManifest } from '../core/study';
import { exportCheck, exportCheckMarkdown, frameMapCsv, frameMapMarkdown, frameMapReport } from '../core/reports';
import { agreementMarkdown, agreementReport, disagreementsCsv } from '../core/agreementReport';
import { eventsCsv, exportProject, importProject, spatialCsv, toMovementHealth } from '../core/exports';
import { canonicalJson } from '../core/hash';
import type { Annotation, AnnotationSet, Annotator, MediaRecord, Project, SpatialAnnotation } from '../core/schema';
import type { FrameSource } from '../media/frameSource';
import { importFile, reopen } from '../media/importMedia';
import * as db from '../storage/db';
import { sha256Blob } from '../core/hash';

export type Tool = 'select' | 'point' | 'polyline' | 'polygon' | 'bbox';

export interface Toast { id: number; kind: 'info' | 'warn' | 'error' | 'ok'; text: string; action?: { label: string; run: () => void } }

export interface FrameImage { mediaId: string; index: number; bitmap: ImageBitmap; exact: boolean }

interface State {
  project: Project | null;
  projects: { project_id: string; name: string; saved_at: string }[];
  annotatorId: string | null;
  activeMediaId: string | null;
  frame: number;
  frameImage: FrameImage | null;
  frameLoading: boolean;
  playing: boolean;
  speed: number;
  selectedId: string | null;
  tool: Tool;
  spatialLabel: string | null;
  draft: [number, number][] | null;
  mediaStatus: Record<string, { state: 'ready' | 'missing' | 'loading' | 'error'; message?: string; kind?: string }>;
  savedAt: string | null;
  lastExportAt: string | null;
  dirtySinceExport: boolean;
  saveError: string | null;
  toasts: Toast[];
  busy: string | null;
  canUndo: boolean;
  canRedo: boolean;
  pendingWindowStart: number | null;
  pendingIntervalStart: number | null;
  intervalDraft: Pick<UnobservableInterval, 'reason' | 'event_types' | 'side' | 'camera_side' | 'note'>;
}

const sources = new Map<string, FrameSource>();
export const getSource = (id: string | null) => (id ? sources.get(id) : undefined);
const history = new History<Project>();
let toastSeq = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let frameToken = 0;
let rafId = 0;
let initStarted = false;
let loadToken = 0;

export const useStore = create<State>(() => ({
  project: null, projects: [], annotatorId: null, activeMediaId: null, frame: 0, frameImage: null, frameLoading: false,
  playing: false, speed: 1, selectedId: null, tool: 'select', spatialLabel: null, draft: null, mediaStatus: {},
  savedAt: null, lastExportAt: null, dirtySinceExport: false, saveError: null, toasts: [], busy: null, canUndo: false, canRedo: false,
  pendingWindowStart: null, pendingIntervalStart: null,
  intervalDraft: { reason: 'not_visible', event_types: ['initial_contact', 'toe_off'], side: null, camera_side: null, note: '' },
}));

const get = useStore.getState;
const set = useStore.setState;

export function toast(kind: Toast['kind'], text: string, action?: Toast['action'], ms = kind === 'error' ? 9000 : 4500) {
  const id = ++toastSeq;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, text, action }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

export async function saveNow() {
  const p = get().project;
  if (!p) return;
  try {
    const at = await db.saveProject(p, get().lastExportAt);
    set({ savedAt: at, saveError: null });
  } catch (e) {
    set({ saveError: (e as Error).message });
  }
}

/** Apply a project change: undo point, autosave, dirty flag. Errors become toasts. */
function commit(fn: (p: Project) => Project, opts: { undoable?: boolean } = {}): boolean {
  const p = get().project;
  if (!p) return false;
  try {
    const next = fn(p);
    if (next === p) return false;
    if (opts.undoable !== false) history.push(p);
    set({ project: next, dirtySinceExport: true, canUndo: history.canUndo, canRedo: history.canRedo });
    scheduleSave();
    return true;
  } catch (e) {
    toast('error', (e as Error).message);
    return false;
  }
}

export const actions = {
  async init() {
    if (initStarted) return;
    initStarted = true;
    set({ projects: await db.listProjects() });
    const last = await db.lastProjectId();
    if (last) await actions.openProject(last).catch(() => undefined);
  },

  async newProject(name: string, annotator: Annotator) {
    disposeSources();
    const p = createProject(name || 'Untitled project', [annotator]);
    history.clear();
    set({ project: p, annotatorId: annotator.annotator_id, activeMediaId: null, frame: 0, frameImage: null, selectedId: null,
      mediaStatus: {}, lastExportAt: null, dirtySinceExport: true, canUndo: false, canRedo: false, draft: null });
    await saveNow();
    set({ projects: await db.listProjects() });
  },

  async openProject(id: string) {
    const st = await db.loadProject(id);
    if (!st) throw new Error('project not found');
    await loadProjectIntoState(st.project, st.last_export_at, false);
  },

  async importFiles(files: File[]) {
    const p = get().project;
    if (!p) return toast('warn', 'Create or open a project first');
    for (const f of files) {
      set({ busy: `Importing ${f.name}…` });
      try {
        const o = await importFile(f, (m) => set({ busy: m }));
        if (p.media.some((m) => m.sha256 === o.record.sha256) || get().project!.media.some((m) => m.sha256 === o.record.sha256)) {
          o.source.dispose();
          toast('warn', `${f.name} is already in the project`);
          continue;
        }
        const study = get().project!.study;
        const record = linkMedia(o.record, study);
        if (study && !study.clips.some((c) => c.video_sha256 === record.sha256))
          toast('warn', `${f.name} is not in the study manifest (SHA-256 ${record.sha256.slice(0, 12)}…): it can be viewed but not annotated in this study project`);
        await db.putMedia(record.sha256, f);
        sources.set(record.media_id, o.source);
        commit((pp) => addMedia(pp, record), { undoable: false });
        set((s) => ({ mediaStatus: { ...s.mediaStatus, [o.record.media_id]: { state: 'ready', kind: o.source.kind } } }));
        for (const w of o.record.warnings) toast('warn', `${f.name}: ${w}`);
        if (!get().activeMediaId) await actions.selectMedia(o.record.media_id);
      } catch (e) {
        toast('error', (e as Error).message);
      }
    }
    set({ busy: null });
  },

  async relinkMedia(mediaId: string, file: File) {
    const m = get().project?.media.find((x) => x.media_id === mediaId);
    if (!m) return;
    set({ busy: `Verifying ${file.name}…` });
    try {
      const h = await sha256Blob(file);
      if (h !== m.sha256) throw new Error(`${file.name} is not the original file (SHA-256 differs); refusing to relink`);
      const src = await reopen(m, file);
      await db.putMedia(h, file);
      if (get().frameImage?.mediaId === mediaId) set({ frameImage: null });   // its bitmap belongs to the old source
      sources.get(mediaId)?.dispose();
      sources.set(mediaId, src);
      set((s) => ({ mediaStatus: { ...s.mediaStatus, [mediaId]: { state: 'ready', kind: src.kind } } }));
      toast('ok', `Relinked ${file.name}`);
      if (get().activeMediaId === mediaId) actions.seek(get().frame);
    } catch (e) {
      toast('error', (e as Error).message);
    }
    set({ busy: null });
  },

  removeMedia(mediaId: string) {
    if (commit((p) => removeMedia(p, mediaId), { undoable: false })) {
      sources.get(mediaId)?.dispose();
      sources.delete(mediaId);
      if (get().activeMediaId === mediaId) set({ activeMediaId: null, frameImage: null });
    }
  },

  async selectMedia(mediaId: string) {
    actions.pause();
    const pid = get().project?.project_id;
    if (pid) db.setLastMediaId(pid, mediaId).catch(() => undefined);
    set({ activeMediaId: mediaId, frame: 0, frameImage: null, selectedId: null, draft: null, pendingWindowStart: null, pendingIntervalStart: null });
    await actions.seek(0);
  },

  setAnnotator(id: string) {
    set({ annotatorId: id, selectedId: null });
  },

  addAnnotator(a: Annotator) {
    if (commit((p) => addAnnotator(p, a), { undoable: false })) set({ annotatorId: a.annotator_id });
  },

  async seek(k: number) {
    const id = get().activeMediaId;
    const src = getSource(id);
    const m = currentMedia();
    if (!id || !m) return;
    const n = m.video ? m.video.frame_count : 1;
    const kk = Math.min(n - 1, Math.max(0, Math.round(k)));
    set({ frame: kk });
    if (!src) return;
    const token = ++frameToken;
    set({ frameLoading: true });
    try {
      const f = await src.getFrame(kk);
      if (token === frameToken || get().playing) {
        src.protect?.(f.index);
        set({ frameImage: { mediaId: id, index: f.index, bitmap: f.bitmap, exact: f.exact } });
      }
    } catch (e) {
      if (token === frameToken) toast('error', `Frame ${kk}: ${(e as Error).message}`);
    } finally {
      if (token === frameToken) set({ frameLoading: false });
    }
  },

  step(n: number) {
    actions.pause();
    return actions.seek(get().frame + n);
  },

  play() {
    const m = currentMedia();
    if (!m?.video || get().playing) return;
    const ts = m.video.pts_ticks.map((t) => (t - m.video!.first_pts_ticks) / m.video!.timescale);
    const k0 = get().frame >= ts.length - 1 ? 0 : get().frame;
    const t0 = performance.now();
    const base = ts[k0];
    set({ playing: true, selectedId: null });
    let inflight = false;
    const tick = () => {
      if (!get().playing) return;
      const t = base + ((performance.now() - t0) / 1000) * get().speed;
      const k = frameAtTime(ts, t, m.video!.timescale);
      if (!inflight && k !== get().frame) {
        inflight = true;
        actions.seek(k).finally(() => { inflight = false; });
      }
      if (k >= ts.length - 1) { set({ playing: false }); return; }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  },

  pause() {
    if (!get().playing) return;
    cancelAnimationFrame(rafId);
    set({ playing: false });
    // re-request the frame actually displayed so the frame index and image agree
    actions.seek(get().frame);
  },

  togglePlay() {
    if (get().playing) actions.pause(); else actions.play();
  },

  setSpeed(speed: number) { set({ speed }); },

  addEvent(labelId: string, override = false) {
    const s = get();
    const m = currentMedia();
    if (!s.project || !m || !s.annotatorId) return toast('warn', 'Select a video and an annotator first');
    if (m.kind !== 'video') return toast('warn', 'Temporal events need a video');
    if (s.playing) actions.pause();
    const frame = get().frame;
    let created: string | undefined;
    const ok = commit((p) => {
      const r = addTemporalEvent(p, { mediaId: m.media_id, annotatorId: s.annotatorId!, labelId, frameIndex: frame, override });
      if (r.duplicate) {
        toast('warn', `${labelId} already exists at frame ${frame}. Press Alt+key (or “Add anyway”) to add a second one intentionally.`, {
          label: 'Add anyway', run: () => actions.addEvent(labelId, true),
        });
        return p;
      }
      if (r.nearby.length) toast('info', `Note: another ${labelId} is within ${p.settings.near_duplicate_frames} frames (frame ${r.nearby.map((x) => x.frame_index).join(', ')})`);
      created = r.annotation!.annotation_id;
      return r.project;
    });
    if (ok && created) set({ selectedId: created });
  },

  addSpatial(geometry: SpatialAnnotation['geometry_type'], coords: [number, number][]) {
    const s = get();
    const m = currentMedia();
    if (!s.project || !m || !s.annotatorId) return;
    const label = s.spatialLabel ?? s.project.labels.find((l) => l.annotation_type === 'spatial' && l.geometry_types.includes(geometry))?.label_id;
    if (!label) return toast('warn', 'Choose a spatial label first');
    let created: string | undefined;
    commit((p) => {
      const r = addSpatial(p, { mediaId: m.media_id, annotatorId: s.annotatorId!, labelId: label, geometry, coordinates: coords, frameIndex: m.kind === 'video' ? get().frame : null });
      created = r.annotation.annotation_id;
      return r.project;
    });
    set({ draft: null, selectedId: created ?? null });
  },

  select(id: string | null) { set({ selectedId: id }); },

  updateSelected(patch: Partial<Annotation>) {
    const { project, selectedId } = get();
    const a = findAnnotation(project, selectedId);
    if (!a) return;
    commit((p) => updateAnnotation(p, a.set.set_id, a.ann.annotation_id, patch));
    if (patch.frame_index !== undefined && patch.frame_index !== null) actions.seek(patch.frame_index);
  },

  updateAnnotation(setId: string, annId: string, patch: Partial<Annotation>, undoable = true) {
    commit((p) => updateAnnotation(p, setId, annId, patch), { undoable });
  },

  deleteSelected() {
    const { project, selectedId } = get();
    const a = findAnnotation(project, selectedId);
    if (!a) return;
    if (commit((p) => deleteAnnotation(p, a.set.set_id, a.ann.annotation_id))) set({ selectedId: null });
  },

  undo() {
    const p = get().project;
    if (!p) return;
    const prev = history.undo(p);
    if (prev) { set({ project: prev, canUndo: history.canUndo, canRedo: history.canRedo, dirtySinceExport: true }); scheduleSave(); }
  },
  redo() {
    const p = get().project;
    if (!p) return;
    const next = history.redo(p);
    if (next) { set({ project: next, canUndo: history.canUndo, canRedo: history.canRedo, dirtySinceExport: true }); scheduleSave(); }
  },

  setTool(tool: Tool) { set({ tool, draft: null }); },
  setSpatialLabel(id: string | null) { set({ spatialLabel: id }); },
  setDraft(d: [number, number][] | null) { set({ draft: d }); },

  setMediaField(mediaId: string, patch: Partial<Pick<MediaRecord, 'mirror_status' | 'mirror_verification' | 'clip_id'>>) {
    commit((p) => ({ ...p, updated_at: nowIso(), media: p.media.map((m) => (m.media_id === mediaId ? { ...m, ...patch } : m)) }));
  },

  setShortcut(action: string, key: string) {
    commit((p) => ({ ...p, settings: { ...p.settings, shortcuts: { ...p.settings.shortcuts, [action]: key } } }), { undoable: false });
  },

  addLabel(label: Project['labels'][number]) {
    commit((p) => {
      if (p.labels.some((l) => l.label_id === label.label_id)) throw new Error(`label id ${label.label_id} exists`);
      return { ...p, labels: [...p.labels, label] };
    });
  },

  async freezeActiveSet() {
    const s = currentSet();
    if (!s) return toast('warn', 'No annotation set for this media and annotator yet');
    const p = get().project!;
    try {
      const next = await freezeSet(p, s.set_id);
      history.push(p);
      set({ project: next, dirtySinceExport: true, canUndo: history.canUndo });
      await saveNow();
      toast('ok', `Frozen. Content SHA-256 ${next.annotation_sets.find((x) => x.set_id === s.set_id)!.content_sha256!.slice(0, 16)}…`);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },

  async exportProjectFile() {
    const p = get().project!;
    const env = await exportProject(p);
    download(`${safe(p.name)}.mas-export.json`, JSON.stringify(env, null, 1), 'application/json');
    const at = nowIso();
    set({ lastExportAt: at, dirtySinceExport: false });
    await db.saveProject(p, at);
  },

  exportEventsCsv() {
    const p = get().project!;
    download(`${safe(p.name)}.events.csv`, eventsCsv(p), 'text/csv');
  },
  exportSpatialCsv() {
    const p = get().project!;
    download(`${safe(p.name)}.spatial.csv`, spatialCsv(p), 'text/csv');
  },
  exportMovementHealth() {
    const s = currentSet();
    const p = get().project!;
    if (!s) return toast('warn', 'No annotation set for this video and annotator');
    try {
      const r = toMovementHealth(p, s);
      download(r.fileName, JSON.stringify(r.document, null, 1), 'application/json');
      for (const w of r.warnings) toast('warn', w);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },

  /** W: first press marks the window start at the current frame, second press creates the window. */
  markWindow() {
    const s = get();
    const m = currentMedia();
    if (!s.project || !m?.video || !s.annotatorId) return;
    if (s.pendingWindowStart === null) {
      set({ pendingWindowStart: s.frame });
      return toast('info', `Analysis window starts at frame ${s.frame}. Go to the last frame and press W (or “Window end”).`);
    }
    const start = s.pendingWindowStart;
    if (commit((p) => addWindow(p, m.media_id, s.annotatorId!, start, s.frame).project)) toast('ok', `Analysis window ${Math.min(start, s.frame)}–${Math.max(start, s.frame)} added`);
    set({ pendingWindowStart: null });
  },
  /** U: first press marks the unobservable-interval start, second press creates it with the current draft scope. */
  markUnobservable() {
    const s = get();
    const m = currentMedia();
    if (!s.project || !m?.video || !s.annotatorId) return;
    if (s.pendingIntervalStart === null) {
      set({ pendingIntervalStart: s.frame });
      return toast('info', `Unobservable interval starts at frame ${s.frame}. Go to its last frame and press U.`);
    }
    const start = s.pendingIntervalStart;
    if (commit((p) => addInterval(p, m.media_id, s.annotatorId!, { ...s.intervalDraft, start_frame: start, end_frame: s.frame }).project))
      toast('ok', `Unobservable interval ${Math.min(start, s.frame)}–${Math.max(start, s.frame)} (${s.intervalDraft.reason}) added`);
    set({ pendingIntervalStart: null });
  },
  cancelPending() { set({ pendingWindowStart: null, pendingIntervalStart: null }); },
  setIntervalDraft(patch: Partial<State['intervalDraft']>) { set((s) => ({ intervalDraft: { ...s.intervalDraft, ...patch } })); },
  updateWindow(setId: string, id: string, patch: Partial<AnalysisWindow>) { commit((p) => updateWindow(p, setId, id, patch)); },
  deleteWindow(setId: string, id: string) { commit((p) => deleteWindow(p, setId, id)); },
  updateInterval(setId: string, id: string, patch: Partial<UnobservableInterval>) { commit((p) => updateInterval(p, setId, id, patch)); },
  deleteInterval(setId: string, id: string) { commit((p) => deleteInterval(p, setId, id)); },
  markComplete() {
    const st = currentSet();
    if (!st) return toast('warn', 'No annotation set for this media and annotator yet');
    if (commit((p) => markComplete(p, st.set_id))) toast('ok', 'Set marked complete: inside its windows, absence of an event now means “did not occur”.');
  },
  reopenSet() {
    const st = currentSet();
    if (st) commit((p) => reopenSet(p, st.set_id));
  },
  setApplicability(mediaId: string, status: 'applicable' | 'not_applicable', reason: string) {
    commit((p) => setApplicability(p, mediaId, status, reason));
  },
  setMediaNearLimb(mediaId: string, side: 'left' | 'right' | null) {
    commit((p) => ({ ...p, updated_at: nowIso(), media: p.media.map((m) => (m.media_id === mediaId ? { ...m, near_limb_anatomical: side } : m)) }));
  },
  setReview(setId: string, status: 'not_reviewed' | 'in_review' | 'reviewed', note = '') {
    commit((p) => setReview(p, setId, status, get().annotatorId ?? 'reviewer', note), { undoable: false });
  },

  async importManifest(file: File, allowSynthetic: boolean, blockedSubjects: string) {
    try {
      const { study, errors } = await parseManifest(await file.text(), file.name, { allowSynthetic, blockedSubjects: blockedSubjects ? blockedSubjects.split(/[\s,;]+/) : [] });
      if (commit((p) => applyStudy(p, study), { undoable: false })) {
        const el = study.clips.filter((c) => c.eligible).length;
        toast('ok', `Study manifest imported: ${study.clips.length} clips, ${el} eligible, ${study.clips.length - el} not eligible`);
        errors.forEach((e) => toast('warn', `manifest: ${e}`));
        await saveNow();
      }
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },
  async importWorkOrder(file: File) {
    try {
      const { tasks } = parseWorkOrder(JSON.parse(await file.text()));
      let warnings: string[] = [];
      if (commit((p) => { const r = applyTasks(p, tasks); warnings = r.warnings; return r.project; }, { undoable: false })) {
        toast('ok', `${tasks.length} task(s) imported for ${[...new Set(tasks.map((t) => t.annotator_id))].join(', ')}`);
        warnings.forEach((w) => toast('warn', w));
      }
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },
  tasksFromManifest() {
    const p = get().project!;
    const ids = p.annotators.filter((a) => a.role === 'annotator' && !a.annotator_id.includes('__')).map((a) => a.annotator_id);
    commit((pp) => applyTasks(pp, tasksFromManifest(pp, ids)).project, { undoable: false });
  },
  exportCheckReport() {
    const p = get().project!;
    const r = exportCheck(p);
    download(`${safe(p.name)}.export-check.json`, JSON.stringify(r, null, 1), 'application/json');
    download(`${safe(p.name)}.export-check.md`, exportCheckMarkdown(r), 'text/markdown');
  },
  exportFrameMapReport() {
    const p = get().project!;
    const r = frameMapReport(p, { user_agent: navigator.userAgent });
    download(`${safe(p.name)}.frame-map.json`, JSON.stringify(r, null, 1), 'application/json');
    download(`${safe(p.name)}.frame-map.md`, frameMapMarkdown(r), 'text/markdown');
    download(`${safe(p.name)}.frame-map.csv`, frameMapCsv(p), 'text/csv');
  },
  exportAgreementReport(setAId: string, setBId: string, tolerance: number) {
    const p = get().project!;
    const A = p.annotation_sets.find((x) => x.set_id === setAId)!;
    const B = p.annotation_sets.find((x) => x.set_id === setBId)!;
    try {
      const r = agreementReport(p, A.media_id, A, B, tolerance);
      const base = `${safe(r.media.clip_id)}.${A.annotator_id}_vs_${B.annotator_id}.tol${tolerance}`;
      download(`${base}.agreement.json`, JSON.stringify(r, null, 1), 'application/json');
      download(`${base}.agreement.md`, agreementMarkdown(r), 'text/markdown');
      download(`${base}.disagreements.csv`, disagreementsCsv(r), 'text/csv');
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },

  exportBlindedPackage(annotatorId: string) {
    const p = get().project!;
    try {
      const pkg = makeBlindedPackage(p, annotatorId);
      exportProject(pkg).then((env) => download(`${safe(p.name)}.blinded-${annotatorId}.mas-export.json`, JSON.stringify(env, null, 1), 'application/json'));
      toast('ok', `Blinded package for ${annotatorId} exported. It contains no other annotator's data. Media files must be given separately.`);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },

  async importProjectText(text: string, mode: 'open' | 'merge') {
    try {
      const { project, warnings } = await importProject(text);
      warnings.forEach((w) => toast('warn', w));
      if (mode === 'merge') {
        const cur = get().project;
        if (!cur) throw new Error('open the review project first');
        const r = await mergeForReview(cur, project);
        history.push(cur);
        set({ project: r.project, canUndo: true, dirtySinceExport: true });
        r.report.forEach((x) => toast(x.startsWith('imported') ? 'ok' : 'warn', x));
        await saveNow();
        return;
      }
      const existing = await db.loadProject(project.project_id);
      if (existing && canonicalJson(existing.project) !== canonicalJson(project)) {
        project.name = `${project.name} (imported ${new Date().toLocaleString()})`;
        project.project_id = `${project.project_id}_imp${Date.now().toString(36)}`;
      }
      await loadProjectIntoState(project, null, true);
      toast('ok', `Imported “${project.name}” (${project.annotation_sets.reduce((n, s) => n + s.annotations.length, 0)} annotations)`);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  },

  async exportMedia(mediaId: string) {
    const m = get().project?.media.find((x) => x.media_id === mediaId);
    if (!m) return;
    const blob = await db.getMedia(m.sha256);
    if (!blob) return toast('error', 'media bytes not stored in this browser');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = m.file_name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
};

async function loadProjectIntoState(project: Project, lastExportAt: string | null, freshImport: boolean) {
  const token = ++loadToken;
  actions.pause();
  disposeSources();
  history.clear();
  const annotatorId = project.blinding?.annotator_id ?? project.annotators[0]?.annotator_id ?? null;
  set({ project, annotatorId, activeMediaId: null, frame: 0, frameImage: null, selectedId: null, draft: null, mediaStatus: {},
    lastExportAt, dirtySinceExport: freshImport, canUndo: false, canRedo: false });
  await saveNow();
  set({ projects: await db.listProjects() });
  for (const m of project.media) {
    if (token !== loadToken) return;
    set((s) => ({ mediaStatus: { ...s.mediaStatus, [m.media_id]: { state: 'loading' } } }));
    const blob = await db.getMedia(m.sha256);
    if (!blob) { set((s) => ({ mediaStatus: { ...s.mediaStatus, [m.media_id]: { state: 'missing', message: 'Relink the original file' } } })); continue; }
    try {
      const src = await reopen(m, blob);
      if (token !== loadToken) { src.dispose(); return; }
      sources.set(m.media_id, src);
      set((s) => ({ mediaStatus: { ...s.mediaStatus, [m.media_id]: { state: 'ready', kind: src.kind } } }));
    } catch (e) {
      if (token !== loadToken) return;
      set((s) => ({ mediaStatus: { ...s.mediaStatus, [m.media_id]: { state: 'error', message: (e as Error).message } } }));
    }
  }
  if (token !== loadToken) return;
  const last = await db.lastMediaId(project.project_id);
  const pick = project.media.find((m) => m.media_id === last) ?? project.media[0];
  if (pick) await actions.selectMedia(pick.media_id);
}

function disposeSources() {
  sources.forEach((s) => s.dispose());
  sources.clear();
}

export function currentMedia(): MediaRecord | undefined {
  const { project, activeMediaId } = get();
  return project?.media.find((m) => m.media_id === activeMediaId);
}

export function currentSet(): AnnotationSet | undefined {
  const { project, activeMediaId, annotatorId } = get();
  if (!project || !activeMediaId || !annotatorId) return undefined;
  return findSet(project, activeMediaId, annotatorId);
}

export function findAnnotation(project: Project | null, id: string | null): { set: AnnotationSet; ann: Annotation } | undefined {
  if (!project || !id) return undefined;
  for (const s of project.annotation_sets) {
    const ann = s.annotations.find((a) => a.annotation_id === id);
    if (ann) return { set: s, ann };
  }
  return undefined;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 60) || 'project';

function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
