/**
 * Local persistence (IndexedDB, origin-scoped, this browser profile only).
 *  - `projects`: the project document, autosaved (a TEMPORARY local copy, not a backup).
 *  - `media`: imported file blobs keyed by SHA-256, so a reopened project can decode its media.
 * Clearing site data or the browser profile deletes both. Durable backups are exported JSON files.
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { Project } from '../core/schema';

const DB_NAME = 'movement-annotation-studio';
const VERSION = 1;

export interface StoredProject {
  project_id: string;
  name: string;
  saved_at: string;
  project: Project;
  last_export_at: string | null;
}

let dbp: Promise<IDBPDatabase> | null = null;
function db() {
  dbp ??= openDB(DB_NAME, VERSION, {
    upgrade(d) {
      d.createObjectStore('projects', { keyPath: 'project_id' });
      d.createObjectStore('media');
      d.createObjectStore('meta');
    },
  });
  return dbp;
}

export async function saveProject(p: Project, lastExportAt: string | null): Promise<string> {
  const saved_at = new Date().toISOString();
  await (await db()).put('projects', { project_id: p.project_id, name: p.name, saved_at, project: p, last_export_at: lastExportAt } satisfies StoredProject);
  await (await db()).put('meta', p.project_id, 'last_project_id');
  return saved_at;
}

export async function loadProject(id: string): Promise<StoredProject | undefined> {
  return (await db()).get('projects', id);
}

export async function listProjects(): Promise<{ project_id: string; name: string; saved_at: string }[]> {
  const all = (await (await db()).getAll('projects')) as StoredProject[];
  return all.map(({ project_id, name, saved_at }) => ({ project_id, name, saved_at })).sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

export async function deleteProject(id: string) {
  await (await db()).delete('projects', id);
}

export async function lastProjectId(): Promise<string | undefined> {
  return (await db()).get('meta', 'last_project_id');
}

export async function lastMediaId(projectId: string): Promise<string | undefined> {
  return (await db()).get('meta', `last_media:${projectId}`);
}

export async function setLastMediaId(projectId: string, mediaId: string) {
  await (await db()).put('meta', mediaId, `last_media:${projectId}`);
}

export async function putMedia(sha256: string, blob: Blob) {
  await (await db()).put('media', blob, sha256);
}

export async function getMedia(sha256: string): Promise<Blob | undefined> {
  return (await db()).get('media', sha256);
}

export async function storageEstimate(): Promise<{ usage: number; quota: number; persisted: boolean } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  const persisted = (await navigator.storage.persisted?.()) ?? false;
  return { usage: e.usage ?? 0, quota: e.quota ?? 0, persisted };
}

export async function requestPersistence(): Promise<boolean> {
  return (await navigator.storage?.persist?.()) ?? false;
}
