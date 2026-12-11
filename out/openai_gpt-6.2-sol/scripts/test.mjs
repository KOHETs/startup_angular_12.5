import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const chromePaths = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];
const browser = process.env.CHROME_BIN || chromePaths.find(path => existsSync(path));
const result = spawnSync(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'test', '--watch=false'], {
  stdio: 'inherit',
  env: { ...process.env, ...(browser ? { CHROME_BIN: browser } : {}) },
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
