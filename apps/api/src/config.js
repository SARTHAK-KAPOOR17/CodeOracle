import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    API_PORT: z.coerce.number().int().positive().default(4000),
    // Prometheus scrapes /metrics here; keep this port off the tunnel and the internet.
    METRICS_PORT: z.coerce.number().int().positive().default(9464),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
    REDIS_URL: z.url().default('redis://redis:6379'),
    WEB_URL: z.url().default('http://localhost:5173'),
    API_URL: z.url().default('http://localhost:4000'),
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters (openssl rand -hex 32)'),
    // Encrypts TOTP secrets at rest. Defaults to a key derived from JWT_SECRET; set it to keep
    // 2FA working if JWT_SECRET is ever rotated.
    TOTP_ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters').optional(),
    COOKIE_DOMAIN: z.string().optional(),
    // 'lax' when web and api share a site (app.<domain> + api.<domain>); 'none' otherwise.
    COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_APP_ID: z.coerce.number().int().positive().optional(),
    GITHUB_APP_SLUG: z
      .string()
      .regex(/^[a-z0-9-]{1,100}$/i, 'must be the GitHub App slug')
      .optional(),
    GITHUB_APP_PRIVATE_KEY_BASE64: z.string().optional(),
    GITHUB_WEBHOOK_SECRET: z.string().min(20, 'must be at least 20 characters').optional(),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV === 'production') {
      for (const key of [
        'GITHUB_CLIENT_ID',
        'GITHUB_CLIENT_SECRET',
        'GITHUB_APP_ID',
        'GITHUB_APP_SLUG',
        'GITHUB_APP_PRIVATE_KEY_BASE64',
        'GITHUB_WEBHOOK_SECRET',
      ]) {
        if (!cfg[key])
          ctx.addIssue({ code: 'custom', path: [key], message: 'required in production' });
      }
    }
  });

// zod 4 reports a missing variable as "expected string, received undefined": say what to do.
function describeIssue(issue) {
  const missing = issue.code === 'invalid_type' && /received undefined/.test(issue.message);
  return missing ? 'required (set it in .env)' : issue.message;
}

/**
 * Parse and validate configuration from env vars. Empty strings are treated as unset.
 * Error messages name the variable but never echo its value.
 */
export function loadConfig(env = process.env) {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.')}: ${describeIssue(i)}`)
      .join('\n  ');
    throw new Error(`Invalid environment configuration:\n  ${issues}`);
  }
  const cfg = result.data;
  return Object.freeze({
    ...cfg,
    isProduction: cfg.NODE_ENV === 'production',
    // SameSite=None is only honoured by browsers together with Secure.
    cookieSecure: cfg.NODE_ENV === 'production' || cfg.COOKIE_SAMESITE === 'none',
    githubOAuthEnabled: Boolean(cfg.GITHUB_CLIENT_ID && cfg.GITHUB_CLIENT_SECRET),
    githubAppEnabled: Boolean(
      cfg.GITHUB_APP_ID && cfg.GITHUB_APP_SLUG && cfg.GITHUB_APP_PRIVATE_KEY_BASE64,
    ),
  });
}
