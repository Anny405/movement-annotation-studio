import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { ROOT, SAMPLE_MP4, download, goto, importMedia, newProject, state, validate } from './helpers';

const setOf = async (page: any) => (await state(page)).annotation_sets[0];

test.describe('research structure (P0)', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'chrome', 'chrome only'));

  test('windows, unobservable intervals, uncertainty, completion, freeze, Movement Health export', async ({ page }, info) => {
    await newProject(page, 'P0 structure', 'R1');
    await importMedia(page, SAMPLE_MP4);
    await page.getByTestId('mirror-status').selectOption('confirmed_unmirrored');
    await page.getByTestId('near-limb').selectOption('right');

    // analysis window 10-200 with the W key
    await goto(page, 10);
    await page.keyboard.press('w');
    await expect(page.getByTestId('pending-window')).toHaveCount(1);   // a vertical SVG line has zero width (never 'visible')
    await goto(page, 200);
    await page.keyboard.press('w');
    await expect(page.getByTestId('window-10-200')).toBeVisible();

    // unobservable interval 60-80, toe-off of the left foot only
    await page.getByTestId('interval-types').selectOption('toe_off');
    await page.getByTestId('interval-scope').selectOption('left');
    await page.getByTestId('interval-reason').selectOption('not_visible');
    await goto(page, 60);
    await page.keyboard.press('u');
    await goto(page, 80);
    await page.keyboard.press('u');
    await expect(page.getByTestId('interval-60-80-L_TO')).toBeVisible();
    await expect(page.getByTestId('interval-60-80-L_IC')).toHaveCount(0);
    await expect(page.getByTestId('interval-60-80-R_TO')).toHaveCount(0);

    // an L-TO inside the interval is refused; an L-IC there is allowed; nothing outside the window
    await goto(page, 70);
    await page.keyboard.press('3');
    await expect(page.getByTestId('toast-error').filter({ hasText: 'unobservable interval' })).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByTestId('marker-L_IC-70')).toBeVisible();
    await goto(page, 5);
    await page.keyboard.press('2');
    await expect(page.getByTestId('toast-error').filter({ hasText: 'outside every analysis window' })).toBeVisible();

    // an uncertain L-TO at 52 with an earliest/latest range and a flag
    await goto(page, 52);
    await page.keyboard.press('3');
    await page.getByTestId('ann-confidence').selectOption('plus_minus_1_frame');
    await page.getByTestId('ann-earliest').fill('51');
    await page.getByTestId('ann-latest').fill('53');
    await page.getByTestId('ann-latest').blur();
    await page.getByTestId('flag-motion_blur').check();
    let ev = (await setOf(page)).annotations.find((a: any) => a.label === 'L_TO');
    expect(ev).toMatchObject({ frame_index: 52, confidence: 'plus_minus_1_frame', earliest_frame: 51, latest_frame: 53, flags: ['motion_blur'] });
    await page.getByTestId('ann-earliest').fill('55');
    await page.getByTestId('ann-earliest').blur();
    await expect(page.getByTestId('toast-error').filter({ hasText: 'bracket' })).toBeVisible();
    ev = (await setOf(page)).annotations.find((a: any) => a.label === 'L_TO');
    expect(ev.earliest_frame).toBe(51);
    await expect(page.getByTestId('ann-earliest')).toHaveValue('51');     // the refused edit snaps back

    // complete -> any edit re-opens -> complete again -> freeze
    await page.keyboard.press('Escape');
    await page.getByTestId('mark-complete').click();
    await expect(page.getByTestId('set-status')).toHaveText('complete');
    await goto(page, 100);
    await page.keyboard.press('2');
    await expect(page.getByTestId('set-status')).toHaveText('in_progress');
    await page.keyboard.press('Escape');
    await page.getByTestId('mark-complete').click();
    await expect(page.getByTestId('set-status')).toHaveText('complete');
    await page.getByTestId('freeze-set').click();
    await expect(page.getByTestId('set-status')).toHaveText('frozen');

    // persistence
    const before = await setOf(page);
    await page.waitForTimeout(700);
    await page.reload();
    await expect(page.getByTestId('window-10-200')).toBeVisible();
    expect(await setOf(page)).toEqual(before);

    // exports: project + Movement Health, validated by the Python validator and (if available) the research code
    const exp = info.outputPath('p0.mas-export.json');
    await page.getByTestId('export-menu').click();
    await download(page, () => page.getByTestId('export-project').click(), exp);
    await page.getByTestId('export-menu').click();
    const mh = info.outputPath('p0.gait-annotation.json');
    await download(page, () => page.getByTestId('export-mh').click(), mh);
    expect(validate(exp, mh)).not.toMatch(/FAIL/);
    const d = JSON.parse(readFileSync(mh, 'utf8'));
    expect(d.annotated_window_frames).toEqual([10, 200]);
    expect(d.dont_care).toEqual([expect.objectContaining({ start_frame: 60, end_frame: 80, reason: 'not_visible', event_types: ['toe_off'], anatomical_side: 'left' })]);
    expect(d.events.find((e: any) => e.frame === 52)).toMatchObject({ type: 'toe_off', certainty: 'plus_minus_1_frame', earliest_frame: 51, latest_frame: 53, flags: ['motion_blur'] });
    expect(d.notes).toContain('mas_completion_status: complete');
    expect(d.notes).toContain('mas_set_status: frozen');
    if (process.env.MH_LOWERLIMB_SRC) {
      const out = execFileSync('python3', [resolve(ROOT, 'tools/check_mh_compat.py'), '--lowerlimb-src', process.env.MH_LOWERLIMB_SRC, '--export', exp, '--synthetic', mh], { encoding: 'utf8' });
      writeFileSync(info.outputPath('compat.txt'), out);
      expect(out).toMatch(/^OK /m);
    }
  });
});

import { createHash } from 'node:crypto';
import type { Browser, Page } from '@playwright/test';

/** Trigger an action that downloads n files; save them; key = last two dot-parts of the file name. */
async function collect(page: Page, n: number, trigger: () => Promise<void>, info: any): Promise<Record<string, string>> {
  const got: any[] = [];
  const onDl = (d: any) => got.push(d);
  page.on('download', onDl);
  await trigger();
  await expect.poll(() => got.length).toBe(n);
  page.off('download', onDl);
  const out: Record<string, string> = {};
  for (const d of got) { const pth = info.outputPath(d.suggestedFilename()); await d.saveAs(pth); out[d.suggestedFilename().split('.').slice(-2).join('.')] = pth; }
  return out;
}

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const MANIFEST_HEADER = 'clip_id,data_kind,subject_pseudonym,source_subject_code,session_id,pass_index,view,direction,fps_nominal,near_limb_anatomical,mirror_status,mirror_verification,video_path,video_sha256,timestamps_path,timestamp_rule_ok,capture_validator_pass,consent_verified,consent_reference,consent_covers_annotation_research,retention_until,pilot_role,x2_split,exclusion_reason,notes';

async function annotateAsRater(browser: Browser, pkg: string, out: string, rater: string, frames: { ic: number[]; to: number[] }) {
  const ctx = await browser.newContext();
  const page: Page = await ctx.newPage();
  await page.goto('/');
  await page.getByTestId('open-export-input').setInputFiles(pkg);
  await expect(page.getByTestId('project-mode')).toContainText(`BLINDED · ${rater}`);
  await expect(page.getByTestId('task-list')).toBeVisible();
  await expect(page.getByTestId('task-state-SYN001_LR_0')).toHaveText('media missing');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Relink original file…').click()]);
  await fc.setFiles(SAMPLE_MP4);
  await expect(page.getByTestId('frame-badge')).toContainText('EXACT');
  await page.getByTestId('task-SYN001_LR_0').click();
  await goto(page, 5);
  await page.keyboard.press('w');
  await goto(page, 230);
  await page.keyboard.press('w');
  for (const f of frames.ic) { await goto(page, f); await page.keyboard.press('2'); }        // R-IC (near limb: right)
  for (const f of frames.to) { await goto(page, f); await page.keyboard.press('3'); }        // L-TO (far limb)
  await page.getByTestId('interval-scope').selectOption('left');
  await page.getByTestId('interval-types').selectOption('toe_off');
  await goto(page, 150); await page.keyboard.press('u');
  await goto(page, 170); await page.keyboard.press('u');
  await page.keyboard.press('Escape');
  const evs = (await state(page)).annotation_sets[0].annotations;
  expect(evs.every((e: any) => e.camera_side === (e.side === 'right' ? 'near' : 'far'))).toBe(true);   // auto-filled from the manifest near limb
  await page.getByTestId('mark-complete').click();
  await expect(page.getByTestId('set-status')).toHaveText('complete');
  await page.getByTestId('freeze-set').click();
  await expect(page.getByTestId('set-status')).toHaveText('frozen');
  await expect(page.getByTestId('task-state-SYN001_LR_0')).toHaveText('frozen');
  await page.getByTestId('export-menu').click();
  await download(page, () => page.getByTestId('export-project').click(), out);
  expect(JSON.stringify(JSON.parse(readFileSync(out, 'utf8')).project.annotation_sets)).not.toContain(rater === 'R1' ? '"R2"' : '"R1"');
  await ctx.close();
}

test.describe('research pilot workflow (P1 + P2)', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'chrome', 'chrome only'));

  test('manifest, work orders, blinded packages, two independent raters, review and agreement report', async ({ page, browser }, info) => {
    test.setTimeout(180_000);
    const manifest = info.outputPath('manifest.csv');
    const base = { data_kind: 'synthetic_test', session_id: 's1', pass_index: '0', view: 'side', direction: 'left_to_right', fps_nominal: '60', near_limb_anatomical: 'right',
      mirror_status: 'confirmed_unmirrored', mirror_verification: 'synthetic drawing', video_path: '', timestamps_path: 't.json', timestamp_rule_ok: 'true',
      capture_validator_pass: 'na', consent_verified: 'false', consent_reference: '', consent_covers_annotation_research: 'false', retention_until: '', pilot_role: 'pilot', x2_split: '', exclusion_reason: '', notes: 'SYNTHETIC' };
    const line = (o: Record<string, string>) => MANIFEST_HEADER.split(',').map((k) => o[k] ?? (base as any)[k] ?? '').join(',');
    writeFileSync(manifest, [MANIFEST_HEADER,
      line({ clip_id: 'SYN001_LR_0', subject_pseudonym: 'SYN001', source_subject_code: '', video_sha256: sha(SAMPLE_MP4) }),
      line({ clip_id: 'BLOCKED_B901', subject_pseudonym: 'S010', source_subject_code: 'B901', data_kind: 'participant', consent_verified: 'true', consent_reference: 'x', consent_covers_annotation_research: 'true', retention_until: '2030-01-01', video_sha256: 'e'.repeat(64) }),
    ].join('\n'));
    const wo = info.outputPath('assignment.json');
    const item = (r: string) => ({ clip_id: 'SYN001_LR_0', video_sha256: sha(SAMPLE_MP4), rater_id: r });
    writeFileSync(wo, JSON.stringify({ schema: 'x1-assignment/0.1', seed: 20261203, raters: {
      R1: { rater_id: 'R1', training: [], main: [item('R1')], repeat: [] }, R2: { rater_id: 'R2', training: [], main: [item('R2')], repeat: [] } } }));

    // coordinator
    await newProject(page, 'Pilot coordinator', 'COORD');
    await page.getByTestId('allow-synthetic').check();
    await page.getByTestId('blocked-codes').fill('B901');
    await page.getByTestId('manifest-input').setInputFiles(manifest);
    await expect(page.getByTestId('study-summary')).toContainText('2 clips');
    await expect(page.getByTestId('study-summary')).toContainText('1 eligible');
    await page.getByTestId('work-order-input').setInputFiles(wo);
    await expect(page.getByTestId('toast-ok').filter({ hasText: '2 task(s) imported' })).toBeVisible();
    await importMedia(page, SAMPLE_MP4);
    const m = (await state(page)).media[0];
    expect([m.clip_id, m.near_limb_anatomical, m.mirror_status, m.study_clip_id]).toEqual(['SYN001_LR_0', 'right', 'confirmed_unmirrored', 'SYN001_LR_0']);
    await page.getByTestId('annotator-select').selectOption('R1');
    await expect(page.getByTestId('task-state-SYN001_LR_0')).toHaveText('not started');
    const pkg1 = info.outputPath('pkg-R1.json');
    const pkg2 = info.outputPath('pkg-R2.json');
    await download(page, () => page.getByTestId('blinded-R1').click(), pkg1);
    await download(page, () => page.getByTestId('blinded-R2').click(), pkg2);

    // two raters, independently (separate browser contexts = separate local storage)
    const back1 = info.outputPath('back-R1.json');
    const back2 = info.outputPath('back-R2.json');
    await annotateAsRater(browser, pkg1, back1, 'R1', { ic: [20, 86, 152], to: [52, 118, 184] });
    await annotateAsRater(browser, pkg2, back2, 'R2', { ic: [21, 86, 200], to: [52, 120] });
    expect(validate(back1, back2)).not.toMatch(/FAIL/);

    // review: import both returned packages into the coordinator project
    await page.getByTestId('merge-input').setInputFiles(back1);
    await page.getByTestId('merge-input').setInputFiles(back2);
    await expect(page.getByTestId('project-mode')).toHaveText('REVIEW');
    await expect(page.getByTestId('review-panel')).toBeVisible();
    await expect(page.getByTestId('review-excluded')).toContainText('R1 0/6 events');
    await expect(page.getByTestId('review-table')).toContainText('only_a');
    await page.getByTestId('review-R1').selectOption('reviewed');
    await page.getByTestId('annotator-select').selectOption('R1');
    await expect(page.getByTestId('task-state-SYN001_LR_0')).toHaveText('frozen · reviewed');
    const files = await collect(page, 3, () => page.getByTestId('export-agreement').click(), info);
    const rep = JSON.parse(readFileSync(files['agreement.json'], 'utf8'));
    expect(rep.comparison_window).toEqual([[5, 230]]);
    expect(rep.disclaimer).toMatch(/No threshold is applied/);
    const cats = rep.disagreements.map((d: any) => `${d.category}:${d.label}:${d.frame_a ?? d.frame_b}`);
    expect(cats).toEqual(expect.arrayContaining(['one_frame:R_IC:20', 'two_plus_frames:L_TO:118', 'only_a:R_IC:152', 'only_b:R_IC:200']));
    expect(rep.disagreements.find((d: any) => d.category === 'only_a').other_status).toBe('no_event');     // R2 complete
    expect(rep.excluded.some((e: any) => e.label === 'L_TO' && e.frame === 184)).toBe(false);             // 184 is outside the interval 150-170
    expect(rep.by_side.left.n_pairs).toBe(2);
    expect(rep.by_side.right.n_pairs).toBe(2);
    const md = readFileSync(files['agreement.md'], 'utf8');
    expect(md).toContain('R4 matching per label');
    expect(readFileSync(files['disagreements.csv'], 'utf8').split('\n')[0]).toContain('category,label,frame_a,frame_b');

    // export check and frame-map reports
    await page.getByTestId('export-menu').click();
    const chk = await collect(page, 2, () => page.getByTestId('export-check').click(), info);
    const check = JSON.parse(readFileSync(chk['export-check.json'], 'utf8'));
    expect(check.summary).toMatchObject({ sets: 2, sets_with_errors: 0, frozen: 2, complete: 2, mh_refused: 0 });
    expect(readFileSync(chk['export-check.md'], 'utf8')).toContain('# Export check');
    await page.getByTestId('export-menu').click();
    const fm = await collect(page, 3, () => page.getByTestId('export-frame-map').click(), info);
    expect(readFileSync(fm['frame-map.csv'], 'utf8').trim().split('\n')).toHaveLength(241);
    expect(JSON.parse(readFileSync(fm['frame-map.json'], 'utf8')).media[0]).toMatchObject({ frame_count: 240, frame_accuracy: 'exact_decode' });
  });
});
