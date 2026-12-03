import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';

export const ROOT = process.cwd();
export const SAMPLE_MP4 = resolve(ROOT, 'public/samples/walking_synthetic_60fps_h264.mp4');
export const SAMPLE_MOV = resolve(ROOT, 'public/samples/walking_synthetic_60fps_h264.mov');
export const VFR = resolve(ROOT, 'tests/fixtures/vfr_h264.mp4');
export const validate = (...files: string[]) => execFileSync('python3', [resolve(ROOT, 'tools/validate_export.py'), ...files], { encoding: 'utf8' });

export async function newProject(page: Page, name = 'E2E project', annotator = 'R1') {
  await page.goto('/');
  await page.getByTestId('new-project-name').fill(name);
  await page.getByTestId('new-project-annotator').fill(annotator);
  await page.getByTestId('create-project').click();
  await expect(page.getByTestId('project-name')).toHaveText(name);
}

export async function importMedia(page: Page, file: string) {
  await page.getByTestId('media-input').setInputFiles(file);
  await expect(page.getByTestId('viewer')).toBeVisible();
  if (!file.endsWith('.png')) await expect(page.getByTestId('frame-badge')).toContainText(/frame \d+ /);
  await expect(page.getByTestId('busy')).toHaveCount(0);
}

export const state = (page: Page) => page.evaluate(() => (window as any).__mas.state().project);

export async function goto(page: Page, k: number) {
  await page.getByTestId('goto-frame').fill(String(k));
  await page.getByTestId('goto-frame').press('Enter');
  await page.getByTestId('viewer').click({ position: { x: 5, y: 5 } });
  await expect.poll(async () => (await page.evaluate(() => (window as any).__mas.displayedFrameCode()))?.claimedIndex).toBe(k);
}

export async function download(page: Page, trigger: () => Promise<void>, path: string) {
  const [dl] = await Promise.all([page.waitForEvent('download'), trigger()]);
  await dl.saveAs(path);
  return dl.suggestedFilename();
}
