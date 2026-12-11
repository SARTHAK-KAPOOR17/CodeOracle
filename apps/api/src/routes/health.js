import { Router } from 'express';

export function healthRouter({ getDbState }) {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', db: getDbState(), uptime: Math.round(process.uptime()) });
  });
  return router;
}
