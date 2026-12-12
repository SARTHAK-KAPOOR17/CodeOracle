// Seeds the public /demo page with sample data:
//   npm run seed:demo -w apps/api            (reads ../../.env)
//   docker compose exec api node apps/api/scripts/seed-demo.js
// Replaces only the repository flagged demo: true and its analyses, issues and fixes.
import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { connectMongo, disconnectMongo } from '../src/db.js';
import { createLogger } from '../src/logger.js';
import { seedDemo } from '../src/services/demoSeed.js';

const envFile = new URL('../../../.env', import.meta.url);
if (!process.env.MONGODB_URI && existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const logger = createLogger({ level: config.LOG_LEVEL, service: 'seed-demo' });
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 60_000);
await connectMongo(config.MONGODB_URI, logger, { signal: controller.signal });
clearTimeout(timer);
try {
  const result = await seedDemo();
  logger.info(result, 'demo seeded');
} finally {
  await disconnectMongo();
}
