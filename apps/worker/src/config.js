import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.string().url().default('redis://redis:6379'),
  ANALYZER_URL: z.string().url().default('http://analyzer:8000'),
  INTERNAL_TOKEN: z.string().min(32, 'must be at least 32 characters (openssl rand -hex 32)'),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
  // Day 2 placeholder: simulated analysis duration.
  PLACEHOLDER_ANALYSIS_MS: z.coerce.number().int().min(0).max(60_000).default(2000),
});

/** Validate env; empty strings count as unset and values are never echoed in errors. */
export function loadConfig(env = process.env) {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid environment configuration:\n  ${issues}`);
  }
  return Object.freeze(result.data);
}
