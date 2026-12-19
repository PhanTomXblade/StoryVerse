import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, parse } from 'dotenv';

const envFile = process.env.DOTENV_CONFIG_PATH || fileURLToPath(new URL('../.env', import.meta.url));
const processGroqKeys = process.env.GROQ_API_KEY?.trim();
config({ path: envFile, quiet: true });

export const groqKeyPattern = /^gsk_[A-Za-z0-9_-]{12,}$/;

function parseGroqKeys(value = '') {
  return [...new Set(value.split('||').map(key => key.trim()).filter(key => groqKeyPattern.test(key)))];
}

export function serverGroqKeys() {
  if (processGroqKeys) return parseGroqKeys(processGroqKeys);
  try {
    const settings = parse(readFileSync(envFile));
    return parseGroqKeys(settings.GROQ_API_KEY?.trim() || settings.OPENAI_API_KEY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
