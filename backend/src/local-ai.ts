import { HttpError } from './http.js';

export async function localTurn(system: string, context: object) {
  const port = process.env.STORYVERSE_LOCAL_AI_PORT || '4318';
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new HttpError(503, 'The local AI port is invalid.');
  }
  let response: Response;
  try {
    response = await fetch('http://127.0.0.1:' + port + '/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system, context }),
      redirect: 'error',
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new HttpError(504, 'The local AI took too long. Try a shorter reply.');
    }
    throw new HttpError(503, 'Local LoRA v1 is offline. Start it on the StoryVerse server or select Groq.');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 429) throw new HttpError(429, 'Local LoRA v1 is generating another reply. Try again shortly.');
    throw new HttpError(502, 'Local LoRA v1 could not generate a reply. Try again or select Groq.');
  }
  return response.json().catch(() => { throw new HttpError(502, 'Local LoRA v1 returned an invalid response.'); }) as Promise<unknown>;
}
