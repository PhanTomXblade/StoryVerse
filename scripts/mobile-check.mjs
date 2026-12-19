import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import concurrently from 'concurrently';

const root = fileURLToPath(new URL('..', import.meta.url));
const backendEnvPath = join(root, 'backend', '.env');
const mobileEnvPath = join(root, 'mobile', '.env');
const backendConfig = existsSync(backendEnvPath) ? parseEnv(readFileSync(backendEnvPath, 'utf8')) : {};
const port = process.env.PORT || backendConfig.PORT || '4000';
const healthUrl = `http://127.0.0.1:${port}/health`;

function resolveAdb() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(root, '.android-toolchain', 'sdk');
  const bin = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidate = join(sdk, 'platform-tools', bin);
  return existsSync(candidate) ? candidate : bin;
}

function runAdb(adb, args, { capture = false } = {}) {
  const result = spawnSync(adb, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
  });
  if (result.error) throw result.error;
  return result;
}

function findUsbDevice(adb) {
  const res = runAdb(adb, ['devices'], { capture: true });
  if (res.status !== 0) throw new Error(res.stderr || 'Failed to run adb devices.');
  const lines = res.stdout.split(/\r?\n/).slice(1).map(l => l.trim()).filter(Boolean);
  const devices = lines.map(line => {
    const [serial, state] = line.split(/\s+/);
    return { serial, state };
  });
  const unauthorized = devices.find(d => d.state === 'unauthorized');
  if (unauthorized) throw new Error(`Device ${unauthorized.serial} is unauthorized. Accept the USB debugging prompt on your phone.`);
  const ready = devices.find(d => d.state === 'device' && !d.serial.startsWith('emulator-'))
    || devices.find(d => d.state === 'device');
  if (!ready) throw new Error('No Android device connected. Enable USB debugging and plug in your phone.');
  return ready.serial;
}

function ensureUsbMobileEnv() {
  const targetUrl = `http://127.0.0.1:${port}/api`;
  const current = existsSync(mobileEnvPath) ? readFileSync(mobileEnvPath, 'utf8') : '';
  const line = `EXPO_PUBLIC_API_URL=${targetUrl}`;
  let next = current;
  if (/^EXPO_PUBLIC_API_URL=.*$/m.test(current)) {
    next = current.replace(/^EXPO_PUBLIC_API_URL=.*$/m, line);
  } else {
    next = current ? `${current.trimEnd()}\n${line}\n` : `${line}\nAPP_VARIANT=development\n`;
  }
  if (next !== current) {
    writeFileSync(mobileEnvPath, next, 'utf8');
    console.log(`Updated mobile/.env -> ${line}`);
  }
}

async function isHealthy(url, checkJson) {
  const res = await fetch(url, { signal: AbortSignal.timeout(1500) }).catch(() => null);
  if (!res?.ok) return false;
  if (!checkJson) return true;
  const data = await res.json().catch(() => null);
  return checkJson(data);
}

async function isMetroRunning(p) {
  const text = await fetch(`http://127.0.0.1:${p}/status`, { signal: AbortSignal.timeout(1500) })
    .then(r => (r.ok ? r.text() : ''))
    .catch(() => '');
  return text.includes('packager-status:running');
}

function isPortFree(p) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(Number(p), '0.0.0.0');
  });
}

async function resolveMetroPort() {
  for (const p of [8081, 8082, 8083, 8084, 8085]) {
    if (await isMetroRunning(p)) return { port: String(p), running: true };
    if (await isPortFree(p)) return { port: String(p), running: false };
  }
  throw new Error('No free port available for Metro (8081-8085 are all in use).');
}

const adb = resolveAdb();
const serial = findUsbDevice(adb);
console.log(`Connected Android device: ${serial}`);

ensureUsbMobileEnv();

const metro = await resolveMetroPort();
if (metro.port !== '8081') {
  console.log(`Port 8081 is in use by another app; running Metro on port ${metro.port} (mapped to device 8081).`);
}

for (const [devicePort, hostPort] of [[port, port], ['8081', metro.port]]) {
  const rev = runAdb(adb, ['-s', serial, 'reverse', `tcp:${devicePort}`, `tcp:${hostPort}`]);
  if (rev.status !== 0) process.exit(rev.status ?? 1);
}
console.log(`ADB reverse active: device ${port}->${port}, 8081->${metro.port}.`);

const pkg = runAdb(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', 'com.storyverse.android'], { capture: true });
if (!pkg.stdout.includes('com.storyverse.android')) {
  const usbApk = join(root, 'StoryVerse-USB.apk');
  if (!existsSync(usbApk)) {
    console.error('StoryVerse is not installed on the phone and StoryVerse-USB.apk was not found. Run "npm run android" first.');
    process.exit(1);
  }
  console.log('Installing StoryVerse-USB.apk...');
  const install = runAdb(adb, ['-s', serial, 'install', '-r', usbApk]);
  if (install.status !== 0) process.exit(install.status ?? 1);
}

const apiUp = await isHealthy(healthUrl, data => data?.service === 'storyverse');

const commands = [];
if (apiUp) console.log(`Using running StoryVerse API at ${healthUrl}.`);
else commands.push({ command: 'npm run api', name: 'api' });

if (metro.running) console.log(`Using running Metro bundler on port ${metro.port}.`);
else commands.push({ command: `npm exec --workspace mobile -- expo start --port ${metro.port}`, name: 'metro' });

const launchApp = () => {
  console.log('Launching StoryVerse on device...');
  runAdb(adb, ['-s', serial, 'shell', 'am', 'start', '-W', '-n', 'com.storyverse.android/.MainActivity']);
};

async function waitUntilReady() {
  for (let i = 0; i < 60; i++) {
    const [apiReady, metroReady] = await Promise.all([
      isHealthy(healthUrl, data => data?.service === 'storyverse'),
      isMetroRunning(metro.port),
    ]);
    if (apiReady && metroReady) return true;
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

if (commands.length === 0) {
  launchApp();
} else {
  void waitUntilReady().then(ready => {
    if (!ready) console.warn('Timed out waiting for API/Metro; launching app anyway...');
    launchApp();
  });
  const { result } = concurrently(commands, { killOthersOn: ['failure'] });
  try {
    await result;
  } catch {
    process.exitCode = 1;
  }
}
