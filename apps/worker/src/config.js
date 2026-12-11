import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.url().default('redis://redis:6379'),
  ANALYZER_URL: z.url().default('http://analyzer:8000'),
  INTERNAL_TOKEN: z.string().min(32, 'must be at least 32 characters (openssl rand -hex 32)'),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
  // Analyzer call timeout: clone + static tools (Day 3), more once the LLM is added.
  ANALYZER_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(1_800_000).default(300_000),
  // Indexing a whole repository (clone + chunk + embed) takes longer than one PR analysis.
  ANALYZER_INDEX_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(900_000),
  GITHUB_APP_ID: z.string().regex(/^\d+$/, 'must be the numeric GitHub App id'),
  GITHUB_APP_PRIVATE_KEY_BASE64: z.string().min(1),
  // Optional USD prices per 1M tokens for the cost estimate (see your Gemini model's pricing).
  LLM_INPUT_USD_PER_MTOK: z.coerce.number().min(0).optional(),
  LLM_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).optional(),
});

// zod 4 reports a missing variable as "expected string, received undefined": say what to do.
function describeIssue(issue) {
  const missing = issue.code === 'invalid_type' && /received undefined/.test(issue.message);
  return missing ? 'required (set it in .env)' : issue.message;
}

/** Validate env; empty strings count as unset and values are never echoed in errors. */
export function loadConfig(env = process.env) {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.')}: ${describeIssue(i)}`)
      .join('\n  ');
    throw new Error(`Invalid environment configuration:\n  ${issues}`);
  }
  return Object.freeze(result.data);
}
