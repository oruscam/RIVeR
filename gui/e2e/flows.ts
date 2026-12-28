import { expect, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REFERENCE_DIR, type River } from './fixtures';

/** The backend writes NaN into some JSON files; the app sanitizes them the same way. */
export const readJson = (file: string) =>
  JSON.parse(
    fs
      .readFileSync(file, 'utf-8')
      .replace(/\bNaN\b/g, 'null')
      .replace(/-?\bInfinity\b/g, 'null')
  );

/** Settings.json of a reference run (the same one the Python regression suite replays). */
export const readReference = (run: string) => {
  const dir = path.join(REFERENCE_DIR, run);
  return {
    dir,
    settings: readJson(path.join(dir, 'settings.json')),
    xsections: readJson(path.join(dir, 'xsections.json')),
  };
};

export const firstSection = (xsections: Record<string, any>) =>
  Object.entries(xsections).find(([key]) => key !== 'summary')![1];

/** Latest project folder created in the workspace (RIVeR/<video name>/<timestamp>). */
export const latestRun = (workspace: string, project: string) => {
  const root = path.join(workspace, project);
  const runs = fs.readdirSync(root).sort();
  return path.join(root, runs[runs.length - 1]);
};

export const next = async (page: Page) => {
  const button = page.locator('#wizard-next');
  await button.waitFor();
  await page.waitForFunction(
    () => !(document.getElementById('wizard-next') as HTMLButtonElement | null)?.disabled,
    null,
    {
      timeout: 120_000,
    }
  );
  await button.click();
};

/** Seconds -> "mm:ss" as the Video Range fields expect. */
export const mmss = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Press-drag on the image canvas. Coordinates are fractions of the canvas box. The pauses give
 * React time to re-attach the d3 listeners between mousedown, mousemove and mouseup.
 */
export const dragOnCanvas = async (
  page: Page,
  from: [number, number],
  to: [number, number],
  selector = '.image-with-data-container svg, .media-container svg'
) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  const at = ([fx, fy]: [number, number]) => [box.x + box.width * fx, box.y + box.height * fy] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.waitForTimeout(300);
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(...at([from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10]));
    await page.waitForTimeout(40);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
};

/**
 * Types values and checks they stay. After a draw or a level change the app recomputes the
 * section asynchronously and can overwrite a value typed meanwhile, so retry until all hold.
 */
export const setFields = async (page: Page, values: Record<string, number>) => {
  await expect(async () => {
    for (const [id, value] of Object.entries(values)) {
      await page.locator('#' + id).fill(String(value));
      await page.locator('#' + id).blur();
    }
    await page.waitForTimeout(500);
    for (const [id, value] of Object.entries(values)) {
      const shown = parseFloat((await page.locator('#' + id).inputValue()).replace(',', '.'));
      // Some fields show fewer decimals than typed.
      expect(Math.abs(shown - value), `#${id} shows ${shown}, typed ${value}`).toBeLessThan(0.06);
    }
  }).toPass({ timeout: 30_000 });
};

export const setField = (page: Page, id: string, value: number) => setFields(page, { [id]: value });

/** Pixels of the section direction line, as saved in a run. */
export const directionFields = (section: any) => ({
  xPoint1: section.dir_xl,
  yPoint1: section.dir_yl,
  xPoint2: section.dir_xr,
  yPoint2: section.dir_yr,
});

/** Discharge shown on the Results screen. */
export const shownDischarge = async (page: Page) =>
  parseFloat((await page.locator('#result-number').innerText()).replace(',', '.'));

/** Results: leaves only the given stations (1-based) checked in the table. */
export const checkOnlyStations = async (page: Page, stations: number[], total: number) => {
  const table = page.locator('.rdg.grid');
  await table.scrollIntoViewIfNeeded();
  for (let n = 1; n <= total; n++) {
    // The table only renders the rows in view.
    await table.evaluate((el, top) => (el.scrollTop = top), Math.max(0, (n - 3) * 35));
    const row = page.locator(`.rdg-row[aria-rowindex="${n + 1}"]`);
    await row.scrollIntoViewIfNeeded();
    await expect(row.locator('[aria-colindex="2"]')).toHaveText(String(n));
    const box = row.locator('input[type=checkbox]');
    const wanted = stations.includes(n);
    if ((await box.isChecked()) !== wanted) await row.locator('[aria-colindex="1"]').click();
    await expect(box).toBeChecked({ checked: wanted });
  }
};

const TECHNIQUES = ['lspiv', 'stiv', 'iwave'] as const;

/**
 * STIV / iWave involve optimisation and worker pools, so profiles are compared loosely, like
 * tests/real_data: median relative error over stations where both are finite and > 0.05 m/s.
 */
const expectProfileClose = (name: string, actual: (number | null)[], expected: (number | null)[]) => {
  expect.soft(actual, `${name}: length`).toHaveLength(expected.length);
  const errors = expected
    .map((e, i) => [actual[i], e] as const)
    .filter((pair): pair is readonly [number, number] => pair.every((v) => Number.isFinite(v)))
    .filter(([, e]) => Math.abs(e) > 0.05)
    .map(([a, e]) => Math.abs(a - e) / Math.abs(e))
    .sort((x, y) => x - y);
  expect.soft(errors.length, `${name}: no comparable stations`).toBeGreaterThan(0);
  const median = errors[Math.floor(errors.length / 2)];
  expect.soft(median, `${name}: median relative error`).toBeLessThan(0.1);
};

/**
 * Cross Sections -> Processing -> Results, replaying a reference run: draws the section
 * direction, imports the bathymetry, types the reference pixels, runs LSPIV + STIV + iWave and
 * checks both the written xsections.json and the discharge shown on screen against the reference.
 */
export const sectionToResults = async (
  { page, dialogs, workspace }: River,
  ref: ReturnType<typeof readReference>,
  bathymetry: string,
  project: string,
  /**
   * Relative tolerance against the reference discharge (the exact runs reproduce it to ~1e-6).
   * null when the run uses fewer frames than the reference: only the geometry is compared then.
   */
  tolerance: number | null = 1e-4,
  /** IPCam only enables "Draw Direction" once the bathymetry gave it a water level. */
  bathFirst = false
) => {
  const refSection = firstSection(ref.xsections);

  const drawDirection = async () => {
    await page.getByRole('button', { name: 'Draw Direction' }).click();
    await dragOnCanvas(page, [0.15, 0.78], [0.85, 0.55]);
  };
  const importBathymetry = async () => {
    await dialogs.push([bathymetry]);
    await page.getByRole('button', { name: 'Import bath' }).click();
  };
  if (bathFirst) {
    await importBathymetry();
    await expect(page.locator('#LEVEL')).not.toHaveValue('0');
    await setField(page, 'LEVEL', refSection.level);
    await drawDirection();
  } else {
    await drawDirection();
    await importBathymetry();
  }
  await expect(page.locator('#LEVEL')).toHaveValue(String(refSection.level));
  await page.getByText('Advanced settings').click();
  await setFields(page, directionFields(refSection));
  await expect(page.locator('#LEVEL')).toHaveValue(String(refSection.level));
  await expect(page.locator('#CS_LENGTH')).toHaveValue(String(Number(refSection.rw_length.toFixed(2))));
  await next(page);

  // Processing: LSPIV + STIV + iWave, like the reference run. The STIV / iWave switches start on;
  // the recommended ROI height (STIV's search band) has to match the reference's.
  for (const technique of ['stiv', 'iwave']) {
    await expect(
      page.locator(`.technique-row:has(.technique-swatch-${technique}) input[type=checkbox]`)
    ).toBeChecked();
  }
  await expect(page.locator('#stations-number')).toHaveValue(String(refSection.num_stations));
  await page.locator('label.switch:has(#advanced-toggle)').click();
  await expect(page.locator('#processing-roi-height')).toHaveValue(String(ref.settings.processing.roi_height));
  await page.locator('#analize-button').click();
  await expect(page.locator('#wizard-next')).toBeEnabled({ timeout: 480_000 });

  // The analysis wrote its results into the project folder.
  const run = latestRun(workspace, project);
  const actual = firstSection(readJson(path.join(run, 'xsections.json')));
  const close = (key: string, tol: number) =>
    expect
      .soft(
        Math.abs(actual[key] - refSection[key]) / Math.abs(refSection[key]),
        `${key}: ${actual[key]} vs reference ${refSection[key]}`
      )
      .toBeLessThanOrEqual(tol);
  for (const key of ['total_W', 'max_depth', 'level', 'rw_length']) close(key, 1e-4);
  if (tolerance !== null) for (const key of ['total_A', 'mean_V', 'total_Q']) close(key, tolerance);
  for (const name of ['stiv_velocity_profile', 'iwave_velocity_profile'])
    expectProfileClose(name, actual[name] ?? [], refSection[name]);
  for (const dir of ['stis', 'iwave_spectra'])
    expect.soft(fs.readdirSync(path.join(run, dir)).length, `${dir} written`).toBeGreaterThan(0);

  // Results: the screen recomputes discharge client-side (a TypeScript port of the Python
  // calculation) and starts without interpolating. With "Interpolate Profile" on, it has to
  // land on the discharge the backend computed with --interpolate.
  await next(page);
  const shown = () => shownDischarge(page);
  await expect(page.locator('#result-number')).toBeVisible();
  // One legend row per technique, each with its own discharge.
  for (const technique of TECHNIQUES)
    await expect(
      page.locator(`.technique-legend .technique-row:has(.technique-swatch-${technique}) .technique-row-total`)
    ).toHaveText(/^\d/);
  const withoutInterpolation = await shown();
  await page.getByRole('button', { name: 'Interpolate Profile' }).click();
  // ...and the on-screen figure has to equal the discharge the backend wrote for this very run.
  await expect.poll(shown).toBeCloseTo(actual.total_Q, 1);
  expect(withoutInterpolation).toBeLessThan(actual.total_Q);
  await page.screenshot({ path: `e2e-results/${project}-results.png` });
};
