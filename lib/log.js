import pino from 'pino';
import { UserError } from './errors.js';

const logger = pino({ base: undefined });
const systemCodes = new Set(['ENOENT', 'EEXIST', 'EPERM', 'EACCES', 'ENOSPC', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'SESSION_RECORD_INVALID']);

export function errorCode(error) {
  if (error instanceof UserError || systemCodes.has(error?.code)) return error.code;
  if (['AbortError', 'TimeoutError'].includes(error?.name)) return 'timeout';
  return 'internal';
}

export function log(event, { command, scope, result, ms, waitMs, count } = {}) {
  const level = event.endsWith('.error') ? 'error' : 'info';
  logger[level]({ event, command, scope, result, ms, waitMs, count });
}

export function protectSignalLogs() {
  const privateDiagnostic = /^(?:Closing session:|Opening session:|Removing old closed session:|Session already closed|Session error:|Unhandled bucket type|V1 session storage migration error)/;
  for (const method of ['info', 'warn', 'error']) {
    const original = console[method].bind(console);
    console[method] = (first, ...rest) => {
      if (typeof first === 'string' && privateDiagnostic.test(first)) return;
      original(first, ...rest);
    };
  }
}
