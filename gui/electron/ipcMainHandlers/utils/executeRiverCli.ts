import { app, ipcMain, webContents } from 'electron';
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import { PROJECT_CONFIG } from '../../main';
import { detectPhaseTransition } from './detectPhaseTransition';
import { killProcessTree } from './killProcessTree';

let python: ChildProcess | undefined;
/** Runs ended by Stop or quit. On Windows they exit with a code, not a signal, so we remember them. */
const stoppedRuns = new WeakSet<ChildProcess>();

// Shown when a native module can't load because the MSVC runtime is missing (Windows)
const VC_REDIST_MESSAGE =
  'The Microsoft Visual C++ Redistributable (x64) is missing. ' +
  'Install it from https://aka.ms/vs/17/release/vc_redist.x64.exe and restart RIVeR.';

async function executeRiverCli(
  options: (string | number)[],
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for positional compatibility with callers
  _mode: 'json' | 'text' = 'json',
  output: boolean = false,
  logFile: string,
  /** false for quick status calls (stiv-status, recommend-height-roi, iwave-defaults): they are
   *  not "the" river-cli process, so Stop / app quit never kill them and, more importantly, their
   *  completion never kills a running analysis. */
  tracked: boolean = true
): Promise<{ data: any; error: any }> {
  const args = options.map((arg) => arg.toString());
  args.unshift(...['-m', 'river.cli']);

  console.log('You are using river-cli', PROJECT_CONFIG.pythonPath);
  console.log('Arguments: ', options);
  console.log('EJECUTANDO COMANDO:', args.join(' '));

  const result = await new Promise((resolve, reject) => {
    // A tracked run leads its own process group (macOS, Linux), so Stop can end its workers too.
    const child = spawn(PROJECT_CONFIG.pythonPath, args, { detached: tracked && process.platform !== 'win32' });
    if (tracked) python = child;

    let stdoutData = '';
    let stderrData = '';

    // Variables para throttling
    let lastStderrMessage = '';
    let lastSentTime = 0;
    const THROTTLE_INTERVAL = 500; // 500ms = 2 mensajes por segundo
    let lastDesc = '';

    child.stdout.on('data', (data) => {
      stdoutData += data.toString();
    });

    child.stderr.on('data', (data) => {
      const message = data.toString();
      stderrData = message;
      console.log('stderr', message);

      // Guardar el último mensaje
      lastStderrMessage = message;

      // Output con throttling
      if (output === true) {
        // Phase/stage-transition lines ("Extracting frames...", "Stabilizing frames...", the
        // PIV:/STIV:/iWave: markers, and the first tqdm tick of a new stage) must always reach
        // the renderer, even under throttling — with a long video or a multi-stage analyze-all
        // run, a burst of progress lines can otherwise overwrite a one-off transition line
        // before the 500ms window opens, silently dropping it.
        const { phaseLines, desc } = detectPhaseTransition(message, lastDesc);
        lastDesc = desc;

        if (phaseLines.length > 0) {
          webContents.getAllWebContents().forEach((contents) => {
            phaseLines.forEach((phaseLine) => {
              contents.send('river-cli-message', phaseLine);
            });
          });
          lastSentTime = Date.now();
        } else {
          const currentTime = Date.now();
          const timeSinceLastSent = currentTime - lastSentTime;

          if (timeSinceLastSent >= THROTTLE_INTERVAL) {
            webContents.getAllWebContents().forEach((contents) => {
              contents.send('river-cli-message', message);
            });
            lastSentTime = currentTime;
          }
        }
      }
    });

    child.on('close', async (code) => {
      // Enviar el último mensaje antes de cerrar si no se envió
      if (output === true && lastStderrMessage) {
        webContents.getAllWebContents().forEach((contents) => {
          contents.send('river-cli-message', lastStderrMessage);
        });
      }

      if (code !== 0) {
        const killed = code === null || stoppedRuns.has(child);
        let errMsg = killed ? 'Process was killed' : stderrData || `Process exited with code ${code}`;
        if (!killed && /Could not find\/load shared object file|DLL load failed/.test(stderrData)) {
          errMsg = VC_REDIST_MESSAGE;
        }
        if (python === child) python = undefined;
        resolve({ error: { message: errMsg } });
        appendLog(logFile, args, stdoutData, stderrData);
        return;
      }

      resolve(JSON.parse(stdoutData.replace(/\bNaN\b/g, 'null')));
      // The process has exited; just forget it. Calling killRiverCli() here used to kill
      // whatever the shared handle pointed to by now — possibly a different, running analysis.
      if (python === child) python = undefined;

      // Append log to log-file
      appendLog(logFile, args, stdoutData, stderrData);
    });

    child.on('error', (error) => {
      console.log(`error river-cli: ${error.message}`);
      reject(error);
    });
  });

  return result as { data: any; error: any };
}

async function killRiverCli(force: boolean = false) {
  if (python) {
    stoppedRuns.add(python);
    killProcessTree(python, force);
    console.log('Process killed successfully');
    return true;
  }
  return false;
}

ipcMain.handle('kill-river-cli', async () => {
  console.log('kill-river-cli');
  return killRiverCli();
});

app.on('before-quit', async () => {
  if (python) {
    console.log('App is quitting. Killing river-cli process');
    // Forced: app.exit() below would cancel a delayed follow-up.
    await killRiverCli(true);
  }
  app.exit(); // Ensure the app exits after handling the process
});

/**
 * Appends a log entry to the specified file.
 *
 * @param path - The file path where the log should be appended.
 * @param args - The arguments passed to the CLI command.
 * @param data - The data output from the CLI command.
 * @param error - The error message, if any, from the CLI command. Defaults to an empty string.
 *
 * The function processes the CLI command output and appends a formatted log entry to the specified file.
 * It handles specific CLI commands ('create-mask-and-bbox', 'piv-test', 'update-xsection') and formats the log output accordingly.
 * If the command is 'update-xsection', it replaces occurrences of 'NaN' with 'null' in the data before processing.
 * The log entry includes the CLI command options, the processed output, and any error message.
 */

function appendLog(path: string, args: string[], data: string, error: string = '') {
  let output = '';

  if (args[0] === 'create-mask-and-bbox' && error === '') {
    const parsedData = JSON.parse(data);
    if (parsedData.error && Object.keys(parsedData.error).length !== 0) {
      output = parsedData.error;
    } else {
      output = 'Mask and Bbox created successfully';
    }
  }

  if (args[0] === 'piv-test' && error === '') {
    const parsedData = JSON.parse(data.replace(/\bNaN\b/g, 'null'));
    if (parsedData.error && Object.keys(parsedData.error).length !== 0) {
      output = parsedData.error;
    } else {
      output = 'piv-test finished successfully';
    }
  }

  if (args[0] === 'update-xsection' && error === '') {
    const parsedData = JSON.parse(data.replace(/\bNaN\b/g, 'null'));
    if (parsedData.error && Object.keys(parsedData.error).length !== 0) {
      output = parsedData.error;
    } else {
      output = 'x-sections updated successfully';
    }
  }

  const log = {
    options: args,
    output: output !== '' ? output : data,
    error: error,
  };

  let parsedLog = JSON.stringify(log, null, 4);
  parsedLog = parsedLog + '\n';

  fs.promises.appendFile(path, parsedLog, 'utf-8');
}

export { executeRiverCli, killRiverCli, VC_REDIST_MESSAGE };
