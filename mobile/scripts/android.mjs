import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const mobile = fileURLToPath(new URL('..', import.meta.url));
const toolchain = join(mobile, '..', '.android-toolchain');
const env = { ...process.env };

if (process.platform === 'win32') {
  const sdk = join(toolchain, 'sdk');
  const java = join(toolchain, 'java');
  const localGradle = join(mobile, '..', '.gradle-local');
  if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && existsSync(join(sdk, 'platform-tools', 'adb.exe'))) {
    env.ANDROID_HOME = sdk;
    env.ANDROID_USER_HOME ??= join(toolchain, 'user');
    if (existsSync(localGradle)) env.GRADLE_USER_HOME ??= localGradle;
  }
  if (!env.JAVA_HOME && existsSync(java)) {
    const jdk = readdirSync(java).find(entry => existsSync(join(java, entry, 'bin', 'java.exe')));
    if (jdk) env.JAVA_HOME = join(java, jdk);
  }
  const sdkHome = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  const pathKey = Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = [
    sdkHome && join(sdkHome, 'platform-tools'),
    env.JAVA_HOME && join(env.JAVA_HOME, 'bin'),
    env[pathKey],
  ].filter(Boolean).join(delimiter);
}

const args = process.argv.slice(2);
const options = { cwd: mobile, env, stdio: 'inherit' };
let result;
if (args[0] === '--preview') {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  const adb = sdk ? join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb';
  const apk = fileURLToPath(new URL('../../artifacts/StoryVerse-Android-Preview.apk', import.meta.url));
  result = spawnSync(adb, ['install', '-r', apk], options);
  if (result.status === 0) {
    result = spawnSync(adb, ['shell', 'am', 'start', '-W', '-n', 'com.storyverse.android/.MainActivity'], options);
  }
} else {
  const expoCli = join(dirname(require.resolve('expo/package.json')), 'bin', 'cli');
  result = spawnSync(process.execPath, [expoCli, 'run:android', ...args], options);
}
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
