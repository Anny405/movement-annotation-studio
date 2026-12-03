/**
 * Canonical JSON and SHA-256 (used for frozen annotation sets and export provenance).
 *
 * Canonical form: object keys sorted (code-point order), no whitespace, arrays in order, numbers as
 * JavaScript `JSON.stringify` writes them (shortest round-trip). `undefined` members are dropped.
 * tools/validate_export.py reproduces this exactly (tested cross-language).
 */
import { createSHA256 } from 'hash-wasm';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('non-finite number in canonical JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export async function sha256Text(text: string): Promise<string> {
  const h = await createSHA256();
  h.init();
  h.update(new TextEncoder().encode(text));
  return h.digest('hex');
}

/** Streaming SHA-256 of a Blob/File (chunks of 8 MiB) so large videos are not loaded at once. */
export async function sha256Blob(blob: Blob, onProgress?: (fraction: number) => void): Promise<string> {
  const h = await createSHA256();
  h.init();
  const chunk = 8 * 1024 * 1024;
  for (let off = 0; off < blob.size; off += chunk) {
    const buf = new Uint8Array(await blob.slice(off, off + chunk).arrayBuffer());
    h.update(buf);
    onProgress?.(Math.min(1, (off + chunk) / blob.size));
  }
  return h.digest('hex');
}
