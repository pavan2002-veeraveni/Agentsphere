import pino from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.nodeEnv === 'test' ? 'silent' : 'info',
  redact: {
    paths: ['req.headers.authorization', 'req.headers["x-api-key"]', 'password', 'apiKey', 'token'],
    censor: '[REDACTED]',
  },
});
