import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import concurrently from 'concurrently';

const envFile = new URL('../backend/.env', import.meta.url);
const config = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const port = process.env.PORT || config.PORT || '4000';
const bindHost = process.env.BIND_HOST || config.BIND_HOST || '127.0.0.1';
const host = ['0.0.0.0', '::'].includes(bindHost) ? '127.0.0.1' : bindHost;
const address = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host;
const healthUrl = 'http://' + address + ':' + port + '/health';
const preview = process.argv.includes('--preview');
const previewApk = '../artifacts/StoryVerse-Android-Preview.apk';
if (preview && !existsSync(new URL(previewApk, import.meta.url))) {
  console.error('The preview APK is missing. Run npm start to build from source.');
  process.exit(1);
}
const android = {
  command: preview ? 'npm run android -- --preview' : 'npm run android',
  name: 'android',
};
const api = { command: 'npm run api', name: 'api' };

const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) }).catch(() => null);
let commands = [api, android];
if (response) {
  const health = await response.json().catch(() => null);
  if (health?.service !== 'storyverse' || !response.ok) {
    console.error('The API port is in use, but StoryVerse is not ready at ' + healthUrl + '.');
    process.exit(1);
  }
  console.log('Using the running StoryVerse API at ' + healthUrl + '.');
  commands = [android];
}
if (process.argv.includes('--local-ai')) {
  const localPort = process.env.STORYVERSE_LOCAL_AI_PORT || config.STORYVERSE_LOCAL_AI_PORT || '4318';
  const health = await fetch('http://127.0.0.1:' + localPort + '/health', {
    signal: AbortSignal.timeout(1500),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  if (health?.service === 'storyverse-lora-v1') console.log('Using the running Local LoRA v1 worker.');
  else commands.unshift({ command: 'npm run ai:local', name: 'local-ai' });
}

const { result } = concurrently(commands, {
  killOthersOn: preview ? ['failure'] : ['success', 'failure'],
  successCondition: preview ? 'all' : 'first',
});
try {
  await result;
} catch {
  process.exitCode = 1;
}
