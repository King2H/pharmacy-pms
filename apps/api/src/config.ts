import { z } from 'zod';

/**
 * The API's settings, from environment variables, checked once at startup (fail fast): a wrong setting
 * stops the API with every problem listed, instead of failing later in the middle of a sale.
 */
const ConfigSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'is required' })
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// connection address'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** When set, logs are also written to daily files here, keeping LOG_KEEP_DAYS of them. */
  LOG_DIR: z.string().min(1).optional(),
  LOG_KEEP_DAYS: z.coerce.number().int().min(1).max(366).default(30),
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
