import { z } from 'zod';
import { EXAMPLE_PASSWORD_MESSAGE, usesExamplePassword } from './lib/examplePasswords.js';

/**
 * The API's settings, from environment variables, checked once at startup (fail fast): a wrong setting
 * stops the API with every problem listed, instead of failing later in the middle of a sale.
 */
const ConfigSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'is required' })
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// connection address')
    .refine((url) => !usesExamplePassword(url), EXAMPLE_PASSWORD_MESSAGE),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** When set, logs are also written to daily files here, keeping LOG_KEEP_DAYS of them. */
  LOG_DIR: z.string().min(1).optional(),
  LOG_KEEP_DAYS: z.coerce.number().int().min(1).max(366).default(30),
  /** A session ends after this many minutes without a request (the idle lock comes earlier: a setting). */
  SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1440).default(480),
  /** A session ends this many hours after sign-in, however active. */
  SESSION_ABSOLUTE_TIMEOUT_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  /**
   * Send the session cookie only over HTTPS. Keep it true: browsers treat http://localhost as secure, so
   * development works; set false only to test from another computer without HTTPS.
   */
  SESSION_COOKIE_SECURE: z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default('true')
    .transform((value) => value === 'true'),
  /** The built web app to serve from the API (the production image sets it); unset in development. */
  WEB_DIR: z.string().min(1).optional(),
  /**
   * The key the two-step sign-in secrets are encrypted with (#170): 32 random bytes as 64 hexadecimal characters
   * (`openssl rand -hex 32`). Kept in .env only, never in the database. Changing or losing it means every user sets up
   * two-step sign-in again (docs/two-step-sign-in.md).
   */
  MFA_KEY: z
    .string({ error: 'is required (openssl rand -hex 32)' })
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hexadecimal characters (openssl rand -hex 32)')
    .transform((hex) => Buffer.from(hex, 'hex')),
  /** Proxies in front of the API whose X-Forwarded-For is believed: 1 behind Caddy (deploy/), 0 otherwise. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
});

export type Config = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty value in .env means "not set".
  const values = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const result = ConfigSchema.safeParse(values);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`The API cannot start; fix these settings (docs/development.md):\n${problems.join('\n')}`);
  }
  return result.data;
}
