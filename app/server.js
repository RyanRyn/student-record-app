'use strict';

/**
 * Example University - Student Records (v2)
 *
 * Process model
 *   - Primary process: starts one worker per vCPU (Node.js cluster module) and
 *     replaces any worker that crashes, so one bad request cannot take the
 *     whole web server down (self-healing at process level; systemd restarts
 *     the primary itself, and the Auto Scaling group replaces the instance).
 *   - Worker processes: run the web server on the shared port and load the
 *     database configuration (Secrets Manager or environment) with retries.
 */
const cluster = require('cluster');
const config = require('./src/config');
const log = require('./src/logger');

function startPrimary() {
  let shuttingDown = false;
  const startedAt = new Map();

  log.info(`${config.appName} v${config.version}: primary starting ${config.workers} workers ` +
    `(one per vCPU, ${config.poolSize} DB connections each, ${config.instancePool} per instance)`);

  const fork = () => {
    const worker = cluster.fork();
    startedAt.set(worker.id, Date.now());
  };
  for (let i = 0; i < config.workers; i += 1) fork();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) {
      if (Object.keys(cluster.workers).length === 0) process.exit(0);
      return;
    }
    const lived = Date.now() - (startedAt.get(worker.id) || 0);
    startedAt.delete(worker.id);
    const delay = lived < 5000 ? 5000 : 0; // avoid a tight crash loop
    log.warn(`Worker ${worker.process.pid} exited (${signal || code}); starting a replacement${delay ? ' in 5s' : ''}`);
    setTimeout(fork, delay);
  });

  const shutdown = (signal) => {
    shuttingDown = true;
    log.info(`${signal} received - stopping workers`);
    for (const worker of Object.values(cluster.workers)) worker.process.kill('SIGTERM');
    setTimeout(() => process.exit(0), 12000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

async function startWorker() {
  const db = require('./src/db');
  const instance = require('./src/instance-info');
  const { createApp } = require('./src/app');

  async function loadDatabase(attempt = 1) {
    try {
      const { settings, source } = await config.loadDbConfig(config.region || instance.info.region);
      db.init(settings);
      config.dbSource = source;
      config.dbError = null;
      log.info(`Database settings loaded from ${source}: host=${settings.host} db=${settings.database} tls=${settings.ssl} pool=${settings.poolSize}`);
      try {
        const ms = await db.ping();
        log.info(`Database connection verified in ${ms.toFixed(1)} ms`);
      } catch (err) {
        log.warn(`Database is not reachable yet (${err.code || err.message}). Requests will retry automatically.`);
      }
    } catch (err) {
      config.dbError = `${err.name || 'Error'}: ${err.message}`;
      const delay = Math.min(30000, 2000 * attempt);
      log.error(`Could not load database settings (attempt ${attempt}): ${config.dbError}. Retrying in ${delay / 1000}s.`);
      setTimeout(() => loadDatabase(attempt + 1), delay);
    }
  }

  await instance.load();
  const app = createApp();
  const server = app.listen(config.port, () => {
    log.info(`Listening on port ${config.port} (instance ${instance.info.instanceId}, AZ ${instance.info.az}, node ${process.version})`);
  });
  // Keep idle connections open longer than the ALB idle timeout (60 s) so the
  // load balancer never reuses a connection that the server has just closed.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  loadDatabase();

  const shutdown = (signal) => {
    log.info(`${signal} received - finishing in-flight requests`);
    server.close(() => {
      db.close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (cluster.isPrimary && config.workers > 1) {
  startPrimary();
} else {
  startWorker().catch((err) => {
    log.error(`Fatal start-up error: ${err.stack || err}`);
    process.exit(1);
  });
}
