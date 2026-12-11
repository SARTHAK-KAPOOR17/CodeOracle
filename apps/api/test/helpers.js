import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';

export const TEST_ENV = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://localhost:27017/faultline-test',
  JWT_SECRET: 'x'.repeat(32),
  WEB_URL: 'http://localhost:5173',
  API_URL: 'http://localhost:4000',
};

export function buildTestApp(overrides = {}, deps = {}) {
  const config = loadConfig({ ...TEST_ENV, ...overrides });
  const logger = createLogger({ level: 'silent' });
  return createApp({ config, logger, getDbState: () => 'up', ...deps });
}
