import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { createGitHubApp } from '@faultline/shared/github';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { mongoUserRepo } from './models/User.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { installRouter } from './routes/install.js';
import { reposRouter } from './routes/repos.js';
import { createGitHubOAuth } from './services/githubOAuth.js';

const REQUEST_ID_RE = /^[\w-]{1,64}$/;

/**
 * Build the Express app. External dependencies are injectable so tests run offline.
 */
export function createApp({
  config,
  logger,
  getDbState,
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
    }),
  );
  app.use(cors({ origin: config.WEB_URL, credentials: true }));

  // NOTE (Day 2): POST /api/webhooks/github must be mounted HERE with express.raw(),
  // before express.json(), so the HMAC is computed over the exact raw body.

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api', healthRouter({ getDbState }));
  app.use('/api', authRouter({ config, githubOAuth, users }));
  app.use('/api', installRouter({ config, githubApp, users }));
  app.use('/api', reposRouter({ config }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
