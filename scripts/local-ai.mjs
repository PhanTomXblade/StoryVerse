import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const envFile = new URL('../backend/.env', import.meta.url);
const settings = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const candidates = process.platform === 'win32' ? [
  '../training/.local/python/tools/python.exe',
  '../training/.local/venv/Scripts/python.exe',
] : ['../training/.local/venv/bin/python'];
const workspacePython = candidates.map(path => fileURLToPath(new URL(path, import.meta.url))).find(existsSync);
const python = process.env.STORYVERSE_LOCAL_PYTHON || settings.STORYVERSE_LOCAL_PYTHON
  || workspacePython || (process.platform === 'win32' ? 'python' : 'python3');
const port = process.env.STORYVERSE_LOCAL_AI_PORT || settings.STORYVERSE_LOCAL_AI_PORT || '4318';
const worker = fileURLToPath(new URL('../training/serve_lora.py', import.meta.url));
const child = spawn(python, ['-u', worker, '--port', port, ...process.argv.slice(2)], {
  stdio: 'inherit',
  windowsHide: true,
});
child.on('error', error => {
  console.error('Could not start the local AI Python runtime:', error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal); });
