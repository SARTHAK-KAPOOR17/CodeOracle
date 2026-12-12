import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    METRICS_PORT: z.coerce.number().int().positive().default(9464),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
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
    // Dashboard origin: links from the PR summary comment and the check run.
    WEB_URL: z.url().optional(),
    // Risk check run: success below RISK_WARN_AT, neutral below RISK_FAIL_AT, failure at or above.
    RISK_WARN_AT: z.coerce.number().int().min(1).max(100).default(40),
    RISK_FAIL_AT: z.coerce.number().int().min(1).max(101).default(70),
    // Auto-fix (Day 8): fixes are verified in a Docker sandbox reached through DOCKER_HOST
    // (the socket proxy in docker-compose); the image must contain git and npm.
    AUTOFIX_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    SANDBOX_IMAGE: z
      .string()
      .regex(/^[\w.\-/:@]+$/, 'must be an image reference')
      .default('node:20-bookworm'),
    SANDBOX_TIMEOUT_SEC: z.coerce.number().int().min(10).max(1800).default(300),
    SANDBOX_INSTALL_TIMEOUT_SEC: z.coerce.number().int().min(10).max(1800).default(180),
    ANALYZER_FIX_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(1_800_000).default(300_000),
    // Rate limits on auto-fix (LLM + sandbox cost): daily budgets and a queue-wide job rate.
    AUTOFIX_MAX_PER_REPO_PER_DAY: z.coerce.number().int().min(0).max(1000).default(10),
    AUTOFIX_MAX_PER_INSTALLATION_PER_DAY: z.coerce.number().int().min(0).max(10_000).default(30),
    AUTOFIX_JOBS_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(4),
    // Optional USD prices per 1M tokens for the cost estimate (see your Gemini model's pricing).
    LLM_INPUT_USD_PER_MTOK: z.coerce.number().min(0).optional(),
    LLM_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).optional(),
    // Data retention (Privacy Policy §6): analyses with their issues and fixes, and all data of
    // repos that were uninstalled or removed, are deleted after these many days.
    RETENTION_ANALYSIS_DAYS: z.coerce.number().int().min(1).max(3650).default(180),
    RETENTION_INACTIVE_REPO_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  })
  .refine((c) => c.RISK_WARN_AT < c.RISK_FAIL_AT, {
    path: ['RISK_WARN_AT'],
    message: 'must be lower than RISK_FAIL_AT',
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
