import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { createGitHubApp } from '@faultline/shared/github';
import { LIMITS, rateLimit } from './lib/rateLimit.js';
import { serializeRequest } from './logger.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requireTerms } from './middleware/requireTerms.js';
import { mongoUserRepo } from './models/User.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { installRouter } from './routes/install.js';
import { reposRouter } from './routes/repos.js';
import { demoRouter } from './routes/demo.js';
import { statsRouter } from './routes/stats.js';
import { webhooksRouter } from './routes/webhooks.js';
import { createGitHubOAuth } from './services/githubOAuth.js';

const REQUEST_ID_RE = /^[\w-]{1,64}$/;

/**
 * Build the Express app. External dependencies are injectable so tests run offline.
 */
export function createApp({
  config,
  logger,
  getDbState,
  queues,
  rateLimitStore = null,
  metrics = null,
  users = mongoUserRepo,
  githubOAuth = config.githubOAuthEnabled
    ? createGitHubOAuth({
        clientId: config.GITHUB_CLIENT_ID,
        clientSecret: config.GITHUB_CLIENT_SECRET,
      })
    : null,
  githubApp = config.githubAppEnabled
    ? createGitHubApp({
        appId: config.GITHUB_APP_ID,
        slug: config.GITHUB_APP_SLUG,
        privateKeyBase64: config.GITHUB_APP_PRIVATE_KEY_BASE64,
      })
    : null,
}) {
  const app = express();
  app.disable('x-powered-by');
  // One proxy hop (cloudflared) in front of the API.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      // OAuth callbacks carry a one-time `code` and `state` in the URL: never log them.
      serializers: { req: serializeRequest },
    }),
  );
  app.use(cors({ origin: config.WEB_URL, credentials: true }));
  if (metrics) app.use(metrics.httpMetrics);

  // Webhooks use express.raw() and must be mounted before express.json() (HMAC over raw body).
  app.use('/api', webhooksRouter({ config, queues, rateLimitStore, metrics }));

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api', healthRouter({ getDbState }));
  // Webhooks (HMAC-authenticated, from GitHub) and health checks are not rate limited.
  app.use('/api', rateLimit({ store: rateLimitStore, name: 'api', ...LIMITS.api }));
  app.use('/api/auth/github', rateLimit({ store: rateLimitStore, name: 'auth', ...LIMITS.auth }));
  app.use('/api', authRouter({ config, githubOAuth, githubApp, users, rateLimitStore }));
  // The dashboard API needs the current terms accepted (the routers below also check auth).
  app.use(
    ['/api/repos', '/api/analyses', '/api/stats', '/api/install/url'],
    requireTerms(config, users),
  );
  app.use('/api', installRouter({ config, githubApp, users }));
  app.use('/api', reposRouter({ config, queues, rateLimitStore }));
  app.use('/api', demoRouter());
  app.use('/api', statsRouter({ config }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
