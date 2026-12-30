import { ipcMain } from 'electron';
import { readResultsPiv } from './utils/readResultsPiv';
import * as fs from 'fs';
import * as path from 'path';
import { clearCrossSections } from './utils/clearCrossSections';
import { PROJECT_CONFIG } from '../main';
import { ProjectConfig, RiverCli } from './interfaces';
import { buildIwaveArgs, toSettingsIwaveManual } from '../../commons/iwave';

async function getQuiver(riverCli: RiverCli) {
  ipcMain.handle('get-quiver-test', async (_event, args) => {
    const { logsPath } = PROJECT_CONFIG;

    const { framesToTest, formValues } = args;

    let filePrefix = import.meta.env.VITE_FILE_PREFIX;
    filePrefix = filePrefix === undefined ? '' : filePrefix.replace(/\/$/, '');

    // A "Test" run is transient and never persists results to disk, so it
    // must not clear the piv_results.json / cross-sections state left by a
    // previous full "Analize" — that data is still valid and is what lets
    // the user proceed to Results without re-running the full analysis.

    let frames = [];

    if (filePrefix === '/@fs') {
      frames = framesToTest.map((frame: string) => {
        return frame.replace(filePrefix, '');
      });
    } else if (filePrefix === 'file:\\\\') {
      frames = framesToTest.map((frame: string) => {
        return frame.replace(/file:\\/g, ''); // Use a regular expression to replace the prefix
      });
    } else {
      frames = framesToTest;
    }

    const options = await createOptions('test', PROJECT_CONFIG, frames, formValues);
    try {
      const result = (await riverCli(options, 'text', false, logsPath)) as any;
      return result;
    } catch (error) {
      console.log(error);
      throw error;
    }
  });

  ipcMain.handle('get-quiver-all', async (_event, args) => {
    const { formValues, numStationsList } = args;
    // Captured up front: another project can be loaded while the run is going,
    // and the results must still be recorded against the project that ran.
    const { settingsPath, logsPath, xsectionsPath, projectDirectory } = PROJECT_CONFIG;

    const options = await createOptions('all', PROJECT_CONFIG, [], formValues, numStationsList);
    await clearCrossSections(xsectionsPath);

    try {
      const { data, error } = (await riverCli(options, 'text', true, logsPath)) as any;

      if (error.message) {
        console.log(error.message);
        return {
          error,
        };
      }

      const { results_path } = data;
      if (PROJECT_CONFIG.projectDirectory === projectDirectory) {
        PROJECT_CONFIG.resultsPath = results_path;
      }

      const dataQuiver = await readResultsPiv(results_path);

      const settings = await fs.promises.readFile(settingsPath, 'utf-8');
      const settingsParsed = JSON.parse(settings);
      settingsParsed.piv_results = path.join(projectDirectory, 'piv_results.json');
      await fs.promises.writeFile(settingsPath, JSON.stringify(settingsParsed, null, 2));

      return {
        data: dataQuiver,
        error: '',
      };
    } catch (error) {
      console.log(error);
      throw error;
    }
  });
}

async function createOptions(
  mode: string,
  PROJECT_CONFIG: ProjectConfig,
  framesToTest: string[],
  formValues: any,
  numStationsList: number[] = []
) {
  const { bboxPath, maskPath, projectDirectory, framesPath, settingsPath } = PROJECT_CONFIG;
  const {
    clahe,
    clipLimit,
    medianTestEpsilon,
    medianTestFiltering,
    medianTestThreshold,
    removeBackground,
    maskAuto,
    stdFiltering,
    stdThreshold,
    step1,
    step2,
    heightRoi,
  } = formValues;

  const settings = await fs.promises.readFile(settingsPath, 'utf-8');
  const settingsParsed = JSON.parse(settings);

  settingsParsed.processing = {
    interrogation_area_1: step1,
    interrogation_area_2: step2,
    roi_height: heightRoi,
    remove_background: removeBackground,
    mask_auto: maskAuto,
    clahe: clahe,
    clip_limit: clipLimit,
    std_filtering: stdFiltering,
    std_threshold: stdThreshold,
    median_test_filtering: medianTestFiltering,
    median_test_epsilon: medianTestEpsilon,
    median_test_threshold: medianTestThreshold,
    stiv: formValues.stiv,
    iwave: formValues.iwave,
    // null = automatic (the CLI computes every iWave value); otherwise the frozen manual set.
    iwave_manual: toSettingsIwaveManual(formValues.iwaveManual ?? null),
  };

  await fs.promises.writeFile(settingsPath, JSON.stringify(settingsParsed, null, 2));

  if (mode === 'test') {
    const options = [
      'piv-test',
      // Keeps background.jpg out of frames/, where it broke Analyze.
      '--workdir',
      projectDirectory,
      '--bbox',
      bboxPath,
      '--mask',
      maskPath,
      '--interrogation-area-1',
      step1,
      '--interrogation-area-2',
      step1 / 2,
      maskAuto ? '--mask-auto' : '--no-mask-auto',
      stdFiltering ? '--standard-threshold' : '--no-standard-filter',
      stdFiltering ? stdThreshold : '',
      medianTestFiltering ? '--epsilon' : '--no-median-test-filter',
      medianTestFiltering ? medianTestEpsilon : '',
      medianTestFiltering ? '--threshold' : '',
      medianTestFiltering ? medianTestThreshold : '',
      clahe ? '--clip-limit-clahe' : '--no-filter-clahe',
      clahe ? clipLimit : '',
      removeBackground ? '--filter-sub-background' : '',
      framesToTest[0],
      framesToTest[1],
    ];
    return options.filter((item) => item !== '');
  }

  const { stiv, iwave } = formValues;
  const step = settingsParsed.video_range?.step ?? 1;
  const fps = settingsParsed.video.fps;

  const options = [
    'analyze-all',
    '--workdir',
    projectDirectory,
    '--bbox',
    bboxPath,
    '--mask',
    maskPath,
    '--interrogation-area-1',
    step1,
    '--interrogation-area-2',
    step1 / 2,
    maskAuto ? '--mask-auto' : '--no-mask-auto',
    stdFiltering ? '--standard-threshold' : '--no-standard-filter',
    stdFiltering ? stdThreshold : '',
    medianTestFiltering ? '--epsilon' : '--no-median-test-filter',
    medianTestFiltering ? medianTestEpsilon : '',
    medianTestFiltering ? '--threshold' : '',
    medianTestFiltering ? medianTestThreshold : '',
    clahe ? '--clip-limit-clahe' : '--no-filter-clahe',
    clahe ? clipLimit : '',
    removeBackground ? '--filter-sub-background' : '',
    '--step',
    step,
    '--fps',
    fps,
    ...(heightRoi > 0 ? ['--height-roi-stiv', heightRoi] : []),
    ...numStationsList.flatMap((ns: number) => ['--num-stations', ns]),
    stiv ? '--stiv' : '--no-stiv',
    iwave ? '--iwave' : '--no-iwave',
    ...buildIwaveArgs(iwave, formValues.iwaveManual ?? null),
    '--interpolate',
    framesPath,
    PROJECT_CONFIG.xsectionsPath,
    PROJECT_CONFIG.matrixPath,
  ];
  return options.filter((item) => item !== '');
}

export { getQuiver };
