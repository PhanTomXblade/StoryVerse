import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof ZodError) { res.status(422).json({ error: error.issues[0]?.message ?? 'Invalid request.' }); return; }
  if (error?.name === 'CastError') { res.status(404).json({ error: 'Resource not found.' }); return; }
  if (error?.name === 'VersionError') { res.status(409).json({ error: 'The record changed. Reload and try again.' }); return; }
  if (error?.code === 11000) { res.status(409).json({ error: 'This record already exists.' }); return; }
  if (error?.status === 400 || error?.status === 413) {
    res.status(error.status).json({ error: 'Invalid request body.' }); return;
  }
  console.error(error instanceof Error ? error.name : 'Unhandled error');
  res.status(500).json({ error: 'Something went wrong. Try again.' });
};

