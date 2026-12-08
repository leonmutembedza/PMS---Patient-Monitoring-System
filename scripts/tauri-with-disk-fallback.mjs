import { spawn } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { resolve } from 'node:path';

const env = { ...process.env };
if (process.platform === 'win32' && !env.CARGO_HOME) {
  try {
    const systemDrive = statfsSync('C:\\');
    const systemDriveFree = systemDrive.bavail * systemDrive.bsize;
    if (systemDriveFree < 2 * 1024 ** 3) {
      env.CARGO_HOME = resolve('.cargo-home');
      console.warn(`C: has less than 2 GB free; using project Cargo cache at ${env.CARGO_HOME}`);
    }
  } catch {
    // Keep Cargo's normal home if disk-space detection is unavailable.
  }
}

const cliPath = resolve('node_modules/@tauri-apps/cli/tauri.js');
const child = spawn(process.execPath, [cliPath, ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
});

child.on('error', (error) => {
  console.error(`Could not start the Tauri CLI: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
