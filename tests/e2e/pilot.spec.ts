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
    expect(d.notes).toContain('completion: complete');
    if (process.env.MH_LOWERLIMB_SRC) {
      const out = execFileSync('python3', [resolve(ROOT, 'tools/check_mh_compat.py'), '--lowerlimb-src', process.env.MH_LOWERLIMB_SRC, '--export', exp, '--synthetic', mh], { encoding: 'utf8' });
      writeFileSync(info.outputPath('compat.txt'), out);
      expect(out).toMatch(/^OK /m);
    }
  });
});
