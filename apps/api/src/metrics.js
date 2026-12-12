import { createServer } from 'node:http';
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** API metrics (ARCHITECTURE §9). Served on METRICS_PORT, never on the public API port. */
export function createApiMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const httpDuration = new Histogram({
    name: 'faultline_http_request_duration_seconds',
    help: 'API request duration',
    labelNames: ['route', 'method', 'code'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const webhooks = new Counter({
    name: 'faultline_webhooks_total',
    help: 'GitHub webhook deliveries by event and outcome',
    labelNames: ['event', 'status'],
    registers: [registry],
  });

  /**
   * Express middleware. The route label is the matched route pattern relative to /api
   * (`/analyses/:id`), never the raw URL, so ids and query strings cannot explode the label
   * count. req.baseUrl is not used: Express resets it when an error unwinds a router.
   */
  function httpMetrics(req, res, next) {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const pattern = req.route?.path;
      const route = typeof pattern === 'string' ? pattern : 'unmatched';
      end({ route, method: req.method, code: String(res.statusCode) });
    });
    next();
  }

  return { registry, httpMetrics, webhooks };
}

/** Plain HTTP server for Prometheus: GET /metrics, nothing else. */
export function startMetricsServer(registry, port, log) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await registry.metrics();
      res.writeHead(200, { 'content-type': registry.contentType }).end(body);
    } catch (err) {
      log?.error({ err: { message: err.message } }, 'metrics failed');
      res.writeHead(500).end();
    }
  });
  server.listen(port, () => log?.info({ port }, 'metrics listening'));
  return server;
}
