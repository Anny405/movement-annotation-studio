import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ROOT = process.cwd();
const SAMPLE_MP4 = resolve(ROOT, 'public/samples/walking_synthetic_60fps_h264.mp4');
const SAMPLE_MOV = resolve(ROOT, 'public/samples/walking_synthetic_60fps_h264.mov');
const SAMPLE_PNG = resolve(ROOT, 'public/samples/foot_outline_synthetic.png');
const VFR = resolve(ROOT, 'tests/fixtures/vfr_h264.mp4');
const VP9 = resolve(ROOT, 'tests/fixtures/cfr_vp9.mp4');
const validate = (file: string) => execFileSync('python3', [resolve(ROOT, 'tools/validate_export.py'), file], { encoding: 'utf8' });

async function newProject(page: Page, name = 'E2E project', annotator = 'R1') {
  await page.goto('/');
  await page.getByTestId('new-project-name').fill(name);
  await page.getByTestId('new-project-annotator').fill(annotator);
  await page.getByTestId('create-project').click();
  await expect(page.getByTestId('project-name')).toHaveText(name);
}

async function importMedia(page: Page, file: string) {
  await page.getByTestId('media-input').setInputFiles(file);
  await expect(page.getByTestId('viewer')).toBeVisible();
  if (!file.endsWith('.png')) await expect(page.getByTestId('frame-badge')).toContainText(/frame \d+ /);
  await expect(page.getByTestId('busy')).toHaveCount(0);
}

const st = (page: Page) => page.evaluate(() => {
  const s = (window as any).__mas.state();
  return { frame: s.frame, project: s.project, selectedId: s.selectedId, activeMediaId: s.activeMediaId };
});

/** Wait until the displayed image is frame k, then return the burned-in code read from its pixels. */
async function displayed(page: Page, k: number) {
  await expect.poll(async () => (await page.evaluate(() => (window as any).__mas.displayedFrameCode()))?.claimedIndex, { timeout: 15000 }).toBe(k);
  return page.evaluate(() => (window as any).__mas.displayedFrameCode());
}

async function goto(page: Page, k: number) {
  await page.getByTestId('goto-frame').fill(String(k));
  await page.getByTestId('goto-frame').press('Enter');
  await page.getByTestId('viewer').click({ position: { x: 5, y: 5 } });   // focus off the input (select tool: no-op)
}

const events = (p: any) => p.annotation_sets.flatMap((s: any) => s.annotations).filter((a: any) => a.annotation_type === 'temporal_event');

test.describe('frame accuracy', () => {
  test('random seeks and frame stepping show exactly the claimed frame (H.264 with B-frames)', async ({ page }) => {
    await newProject(page);
    await importMedia(page, SAMPLE_MP4);
    await expect(page.getByTestId('frame-badge')).toContainText('EXACT');
    for (const k of [0, 1, 2, 3, 29, 30, 31, 59, 60, 61, 117, 150, 211, 238, 239, 5]) {
      await goto(page, k);
      const r = await displayed(page, k);
      expect(r, `frame ${k}`).toEqual({ claimedIndex: k, code: k, exact: true });
    }
    await goto(page, 25);
    for (let k = 26; k <= 64; k++) {                 // forward across two GOP boundaries (30, 60)
      await page.keyboard.press('ArrowRight');
      expect((await displayed(page, k)).code).toBe(k);
    }
    for (let k = 63; k >= 55; k--) {                 // backward across a GOP boundary
      await page.keyboard.press('ArrowLeft');
      expect((await displayed(page, k)).code).toBe(k);
    }
    await page.keyboard.press('Shift+ArrowRight');
    expect((await displayed(page, 65)).code).toBe(65);
    await goto(page, 9999);                          // clamps to the last frame
    expect((await displayed(page, 239)).code).toBe(239);
    await page.getByTestId('first-frame').click();
    expect((await displayed(page, 0)).code).toBe(0);
    await expect(page.getByTestId('frame-time')).toHaveText('0.000000');
  });

  test('QuickTime .mov and variable-frame-rate files keep container timing', async ({ page }) => {
    await newProject(page);
    await importMedia(page, SAMPLE_MOV);
    for (const k of [0, 31, 200]) { await goto(page, k); expect((await displayed(page, k)).code).toBe(k); }
    await page.getByTestId('media-input').setInputFiles(VFR);
    await page.getByTestId('media-item-vfr_h264').click();
    const gt = JSON.parse(readFileSync(`${VFR}.ffprobe.json`, 'utf8'));
    const p = (await st(page)).project;
    const m = p.media.find((x: any) => x.clip_id === 'vfr_h264');
    expect(m.video.frame_count).toBe(150);
    expect(m.video.variable_frame_rate).toBe(true);
    expect(m.video.pts_ticks.map((t: number) => t - m.video.first_pts_ticks)).toEqual(gt.pts_ticks.map((t: number) => t - gt.pts_ticks[0]));
    for (const k of [99, 100, 101, 102, 149]) {
      await goto(page, k);
      expect((await displayed(page, k)).code).toBe(k);
      await expect(page.getByTestId('frame-time')).toHaveText(gt.timestamps_s[k].toFixed(6));
    }
  });

  test('@chromium VP9 decodes frame-exactly in open-source Chromium; H.264 is refused with an explanation', async ({ page, browserName }, info) => {
    test.skip(info.project.name !== 'chromium', 'chromium project only');
    void browserName;
    await newProject(page);
    await importMedia(page, VP9);
    for (const k of [0, 30, 31, 77, 119]) { await goto(page, k); expect((await displayed(page, k)).code).toBe(k); }
    await page.getByTestId('media-input').setInputFiles(SAMPLE_MP4);
    await expect(page.getByTestId('toast-error').first()).toContainText(/cannot decode|ffmpeg/);
  });
});

test('temporal annotation workflow: create, duplicate guard, undo, edit, delete, persist, export, import', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'chrome', 'H.264 needs Chrome');
  await newProject(page, 'Gait E2E', 'R1');
  await importMedia(page, SAMPLE_MP4);
  await expect(page.getByTestId('frame-badge')).toContainText('EXACT');

  await goto(page, 42);
  await displayed(page, 42);
  await page.keyboard.press('1');                                   // L-IC at the current frame, no typing
  await expect(page.getByTestId('marker-L_IC-42')).toBeVisible();
  let ev = events((await st(page)).project);
  expect(ev).toHaveLength(1);
  expect(ev[0]).toMatchObject({ label: 'L_IC', frame_index: 42, event_type: 'initial_contact', side: 'left', annotator_id: 'R1', frame_accuracy: 'exact_decode' });
  expect(ev[0].timestamp_s).toBeCloseTo(0.7, 9);

  await page.keyboard.press('1');                                   // duplicate refused
  await expect(page.getByTestId('toast-warn').filter({ hasText: 'already exists' })).toBeVisible();
  expect(events((await st(page)).project)).toHaveLength(1);
  await page.getByTestId('toast-action').first().click();           // intentional override
  expect(events((await st(page)).project)).toHaveLength(2);
  await page.keyboard.press('Control+z');                           // undo
  expect(events((await st(page)).project)).toHaveLength(1);
  await page.keyboard.press('Control+Shift+z');                     // redo
  expect(events((await st(page)).project)).toHaveLength(2);
  await page.getByTestId('undo').click();
  expect(events((await st(page)).project)).toHaveLength(1);

  await goto(page, 70);
  await displayed(page, 70);
  await page.getByTestId('event-R_TO').click();                     // button instead of key
  await expect(page.getByTestId('marker-R_TO-70')).toBeVisible();
  await page.getByTestId('timeline').hover();

  // select by clicking the marker -> jumps to its frame; edit in the inspector
  await page.getByTestId('marker-L_IC-42').dispatchEvent('mousedown');
  await displayed(page, 42);
  await expect(page.getByTestId('ann-frame')).toHaveValue('42');
  await page.getByTestId('ann-frame').fill('44');
  await page.getByTestId('ann-frame').press('Enter');
  await expect(page.getByTestId('marker-L_IC-44')).toBeVisible();
  await page.getByTestId('ann-camera-side').selectOption('near');
  await page.getByTestId('ann-confidence').selectOption('plus_minus_1_frame');
  await page.getByTestId('ann-notes').fill('heel contact partly hidden');
  await page.getByTestId('ann-notes').blur();
  ev = events((await st(page)).project);
  const lic = ev.find((e: any) => e.label === 'L_IC');
  expect(lic).toMatchObject({ frame_index: 44, camera_side: 'near', confidence: 'plus_minus_1_frame', notes: 'heel contact partly hidden' });
  expect(lic.timestamp_s).toBeCloseTo(44 / 60, 9);

  await page.getByTestId('marker-R_TO-70').dispatchEvent('mousedown');
  await page.getByTestId('delete-annotation').click();
  await expect(page.getByTestId('marker-R_TO-70')).toHaveCount(0);
  await goto(page, 100);
  await page.keyboard.press('4');
  await expect(page.getByTestId('marker-R_TO-100')).toBeVisible();

  // spatial: polygon on a paused frame, at known image coordinates
  await goto(page, 120);
  await displayed(page, 120);
  await page.getByTestId('spatial-label-select').selectOption('medial_arch_region');
  await page.getByTestId('tool-polygon').click();
  const box = (await page.getByTestId('viewer').boundingBox())!;
  const scale = Math.min((box.width - 16) / 640, (box.height - 16) / 360);
  const ox = (box.width - 640 * scale) / 2;
  const oy = (box.height - 360 * scale) / 2;
  const pts: [number, number][] = [[200, 250], [300, 240], [280, 300]];
  for (const [x, y] of pts) await page.mouse.click(box.x + ox + x * scale, box.y + oy + y * scale);
  await page.keyboard.press('Enter');
  const shape = (await st(page)).project.annotation_sets.flatMap((s: any) => s.annotations).find((a: any) => a.annotation_type === 'spatial');
  expect(shape).toMatchObject({ geometry_type: 'polygon', label: 'medial_arch_region', frame_index: 120, coordinate_space: 'source_pixels_v1' });
  shape.coordinates.forEach(([x, y]: [number, number], i: number) => { expect(Math.abs(x - pts[i][0])).toBeLessThan(1); expect(Math.abs(y - pts[i][1])).toBeLessThan(1); });
  // zoom in with the wheel: stored coordinates must not change
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  await expect(page.getByTestId('zoom-level')).not.toHaveText(/^\d{1,2}%$/);
  const shape2 = (await st(page)).project.annotation_sets.flatMap((s: any) => s.annotations).find((a: any) => a.annotation_type === 'spatial');
  expect(shape2.coordinates).toEqual(shape.coordinates);
  await page.getByTestId('tool-select').click();

  // reload -> autosaved project and media restored
  const before = (await st(page)).project;
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('project-name')).toHaveText('Gait E2E');
  await expect(page.getByTestId('frame-badge')).toContainText('EXACT');
  const after = (await st(page)).project;
  expect(after.annotation_sets).toEqual(before.annotation_sets);
  await expect(page.getByTestId('marker-L_IC-44')).toBeVisible();

  // export project JSON (backup) and the Movement Health file; validate both with the Python tool
  await page.getByTestId('export-menu').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-project').click()]);
  const exportPath = info.outputPath('project.mas-export.json');
  await dl.saveAs(exportPath);
  expect(validate(exportPath)).toMatch(/^OK/);
  await expect(page.getByTestId('backup-status')).not.toContainText('never');
  await page.getByTestId('mirror-status').selectOption('confirmed_unmirrored').catch(() => undefined);
  await page.getByTestId('export-menu').click();
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-mh').click()]);
  const mhPath = info.outputPath(dl2.suggestedFilename());
  await dl2.saveAs(mhPath);
  expect(validate(mhPath)).toMatch(/^OK/);
  const mh = JSON.parse(readFileSync(mhPath, 'utf8'));
  expect(mh.schema_version).toBe('lowerlimb-gait-annotation/0.1.0');
  expect(mh.events.map((e: any) => [e.type, e.frame])).toContainEqual(['initial_contact', 44]);

  // import into a FRESH browser context (empty storage): annotations intact, media must be relinked by hash
  const fresh = await context.browser()!.newContext();
  const p2 = await fresh.newPage();
  await p2.goto('/');
  await p2.getByTestId('open-export-input').setInputFiles(exportPath);
  await expect(p2.getByTestId('project-name')).toHaveText('Gait E2E');
  const imported = await p2.evaluate(() => (window as any).__mas.state().project);
  expect(imported.annotation_sets).toEqual(before.annotation_sets);
  await expect(p2.getByText('Relink original file…')).toBeVisible();
  const [chooser] = await Promise.all([p2.waitForEvent('filechooser'), p2.getByText('Relink original file…').click()]);
  await chooser.setFiles(SAMPLE_MOV);                               // wrong file (different hash) is refused
  await expect(p2.getByTestId('toast-error').filter({ hasText: 'not the original file' })).toBeVisible();
  const [chooser2] = await Promise.all([p2.waitForEvent('filechooser'), p2.getByText('Relink original file…').click()]);
  await chooser2.setFiles(SAMPLE_MP4);
  await expect(p2.getByTestId('toast-ok').filter({ hasText: 'Relinked' })).toBeVisible();
  await p2.getByTestId('marker-L_IC-44').dispatchEvent('mousedown');
  expect((await displayed(p2, 44)).code).toBe(44);
  await fresh.close();
});

test('image annotation: point and box on a still image survive save/reopen', async ({ page }, info) => {
  test.skip(info.project.name !== 'chrome', 'chrome project');
  await newProject(page, 'Image E2E', 'R1');
  await importMedia(page, SAMPLE_PNG);
  await page.getByTestId('spatial-label-select').selectOption('heel');
  await page.getByTestId('tool-point').click();
  const box = (await page.getByTestId('viewer').boundingBox())!;
  const scale = Math.min((box.width - 16) / 720, (box.height - 16) / 480);
  const ox = (box.width - 720 * scale) / 2;
  const oy = (box.height - 480 * scale) / 2;
  const at = (x: number, y: number) => [box.x + ox + x * scale, box.y + oy + y * scale] as const;
  await page.mouse.click(...at(160, 395));
  await page.getByTestId('spatial-label-select').selectOption('foot_contact_region');
  await page.getByTestId('tool-bbox').click();
  await page.mouse.move(...at(150, 380));
  await page.mouse.down();
  await page.mouse.move(...at(400, 405), { steps: 5 });
  await page.mouse.up();
  const order = (xs: any[]) => [...xs].sort((a, b) => (a.geometry_type < b.geometry_type ? 1 : -1));   // point, bbox
  const shapes = order((await st(page)).project.annotation_sets[0].annotations);
  expect(shapes.map((a: any) => [a.geometry_type, a.frame_index])).toEqual([['point', null], ['bbox', null]]);
  const [[px, py]] = shapes[0].coordinates;
  expect(Math.abs(px - 160)).toBeLessThan(1);
  expect(Math.abs(py - 395)).toBeLessThan(1);
  const [[x0, y0], [x1, y1]] = shapes[1].coordinates;
  for (const [a, b] of [[x0, 150], [y0, 380], [x1, 400], [y1, 405]]) expect(Math.abs(a - b)).toBeLessThan(1);
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('project-name')).toHaveText('Image E2E');
  expect(order((await st(page)).project.annotation_sets[0].annotations).map((a: any) => a.coordinates)).toEqual(shapes.map((a: any) => a.coordinates));
});

test('study workflow: freeze, blinded package has no other annotator data', async ({ page }, info) => {
  test.skip(info.project.name !== 'chrome', 'chrome project');
  await newProject(page, 'Study E2E', 'R1');
  await page.getByTestId('new-annotator').fill('R2');
  await page.getByTestId('add-annotator').click();
  await importMedia(page, SAMPLE_MP4);
  await page.getByTestId('annotator-select').selectOption('R1');
  await goto(page, 10);
  await page.keyboard.press('1');
  await page.getByTestId('annotator-select').selectOption('R2');
  await goto(page, 12);
  await page.keyboard.press('1');
  await expect(page.getByTestId('marker-L_IC-12')).toBeVisible();
  await expect(page.getByTestId('marker-L_IC-10')).toHaveCount(0);           // R1's set is not shown to R2
  await page.getByTestId('freeze-set').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Frozen' })).toBeVisible();
  await goto(page, 20);
  await page.keyboard.press('1');
  await expect(page.getByTestId('toast-error').filter({ hasText: 'frozen' })).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('blinded-R1').click()]);
  const path = info.outputPath('blinded.json');
  await dl.saveAs(path);
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  expect(pkg.project.mode).toBe('blinded_annotator');
  expect(pkg.project.annotators.map((a: any) => a.annotator_id)).toEqual(['R1']);
  expect(JSON.stringify(pkg)).not.toContain('"R2"');
  expect(validate(path)).toMatch(/^OK/);
});

test('the bundled sample project opens with its demo annotations and relinked media', async ({ page }, info) => {
  test.skip(info.project.name !== 'chrome', 'chrome project');
  await page.goto('/');
  await page.getByTestId('open-sample-project').click();
  await expect(page.getByTestId('project-name')).toContainText('Sample project');
  await expect(page.getByTestId('frame-badge')).toContainText('EXACT');
  await expect(page.getByTestId('marker-R_IC-14')).toBeVisible();
  await page.getByTestId('marker-L_IC-47').dispatchEvent('mousedown');
  expect((await displayed(page, 47)).code).toBe(47);
});
