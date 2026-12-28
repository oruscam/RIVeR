import * as path from 'node:path';
import { test, expect, DATA_DIR, type River } from './fixtures';
import {
  checkOnlyStations,
  directionFields,
  dragOnCanvas,
  firstSection,
  latestRun,
  mmss,
  next,
  readJson,
  readReference,
  sectionToResults,
  setField,
  setFields,
  shownDischarge,
} from './flows';

// IPCam is the 3D mode: GRPs (3D points + pixels) and field photos give the camera solution.
// Reference: the 30-frame (1 s) PIV + STIV + iWave run of the same video.
const REFERENCE_RUN = 'JUNCAL20260108T1440/20261228T0956';
// Stations with a clear view of the water, and the discharge they give with alpha 1. The official
// LSPIV result of this video (300 frames, 50 stations) is 586.4 m3/s.
const CLEAR_STATIONS = [4, 5, 6, 7, 8];
const CLEAR_DISCHARGE = 544.21;
const PROJECT = 'JUNCAL20260108T1440';
const DIR_3D = path.join(DATA_DIR, '3d', 'JUNCAL');
const FT = 0.3048;

const solveCamera = async ({ page, dialogs }: River, points: string) => {
  await page.locator('#new-project').click();
  await page.locator('#ipcam').click();
  await dialogs.push([path.join(DIR_3D, 'JUNCAL20260108T1440.mp4')]);
  await page.getByRole('button', { name: 'Browse video' }).click();
  await next(page);

  await page.locator('#end').fill(mmss(1));
  await page.locator('#end').blur();
  await next(page);

  await dialogs.push([path.join(DIR_3D, points)]);
  await page.locator('#import-points').click();
  await dialogs.push([path.join(DIR_3D, 'GRPs')]);
  await page.locator('#import-images').click();
  await expect(page.locator('.cp-hint, .cp-result')).toHaveCount(0);
  await page.locator('#solve-ipcam').click();
  await expect(page.locator('.cp-result')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#wizard-next')).toBeEnabled();
};

test('ipcam: GRP points + images solve the camera like the reference', async ({ river }) => {
  const { page, workspace } = river;
  const ref = readReference(REFERENCE_RUN);

  await solveCamera(river, 'GRP.csv');
  await expect(page.locator('.cp-result')).toContainText('45 of 45');

  const solution = readJson(path.join(latestRun(workspace, PROJECT), 'camera_solution_3d.json'));
  const refSolution = readJson(path.join(ref.dir, 'camera_solution_3d.json'));
  expect(solution.error).toBeCloseTo(refSolution.error, 1);
  refSolution.camera_position.forEach((v: number, i: number) =>
    expect(solution.camera_position[i]).toBeCloseTo(v, 0)
  );
  expect(solution.reprojection_errors).toHaveLength(45);
});

test('ipcam: full wizard up to results with the metric GRP and bathymetry', async ({ river }) => {
  const ref = readReference(REFERENCE_RUN);
  await solveCamera(river, 'GRP.csv');
  await next(river.page);
  await sectionToResults(river, ref, path.join(DIR_3D, 'CS_JUNCAL_full_Bath.csv'), PROJECT, 1e-4, true);

  // Trees cover the banks: drop those stations and check the discharge follows.
  await setField(river.page, 'alpha', 1);
  await checkOnlyStations(river.page, CLEAR_STATIONS, firstSection(ref.xsections).num_stations);
  await expect.poll(() => shownDischarge(river.page)).toBeCloseTo(CLEAR_DISCHARGE, 1);
});

test('ipcam: imperial GRP gives the same camera as metric', async ({ river }) => {
  const { page, workspace } = river;
  await page.locator('.lwrap:has(.litem:has-text("Imperial")) .menu-trigger').click();
  await page.locator('.litem', { hasText: 'Imperial' }).click();

  await solveCamera(river, 'GRP_imperial.csv');
  // The imperial CSV is rounded to 0.01 ft, so the solution moves slightly.
  const solution = readJson(path.join(latestRun(workspace, PROJECT), 'camera_solution_3d.json'));
  const refSolution = readJson(path.join(readReference(REFERENCE_RUN).dir, 'camera_solution_3d.json'));
  refSolution.camera_position.forEach((v: number, i: number) =>
    expect(Math.abs(solution.camera_position[i] - v)).toBeLessThan(0.5)
  );
  expect(solution.error).toBeCloseTo(refSolution.error, 0);

  // Camera height is shown in feet.
  const heightFt = refSolution.camera_position[2] / FT;
  const shown = await page.locator('.cp-result').innerText();
  expect(shown).toContain('ft');
  expect(parseFloat(/Camera height\s*([\d.]+)/.exec(shown.replace(/\n/g, ''))![1])).toBeCloseTo(heightFt, -1);
});

test('ipcam: imperial bathymetry gives the same section width as metric', async ({ river }) => {
  const { page, dialogs } = river;
  await page.locator('.lwrap:has(.litem:has-text("Imperial")) .menu-trigger').click();
  await page.locator('.litem', { hasText: 'Imperial' }).click();
  await solveCamera(river, 'GRP_imperial.csv');
  await next(page);

  await dialogs.push([path.join(DIR_3D, 'CS_JUNCAL_full_Bath_imperial.csv')]);
  await page.getByRole('button', { name: 'Import bath' }).click();
  await expect(page.locator('#LEVEL')).not.toHaveValue('0');
  const refSection = firstSection(readReference(REFERENCE_RUN).xsections);
  await setField(page, 'LEVEL', Number((refSection.level / FT).toFixed(2)));
  await page.getByRole('button', { name: 'Draw Direction' }).click();
  await dragOnCanvas(page, [0.15, 0.78], [0.85, 0.55]);
  await page.getByText('Advanced settings').click();
  await setFields(page, directionFields(refSection));
  await expect(page.locator('.unit-label, .field-row-label').filter({ hasText: 'ft' }).first()).toBeVisible();
  const width = parseFloat(await page.locator('#CS_LENGTH').inputValue());
  expect(width).toBeCloseTo(refSection.rw_length / FT, 0);
  await expect(page.locator('#wizard-next')).toBeEnabled();
});
