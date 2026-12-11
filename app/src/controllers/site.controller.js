'use strict';

const os = require('os');
const config = require('../config');
const db = require('../db');
const instance = require('../instance-info');
const statsCache = require('../utils/stats-cache');

const startedAt = Date.now();

function uptimeText(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [d && `${d}d`, (d || h) && `${h}h`, (d || h || m) && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

/** GET / - dashboard. */
async function dashboard(req, res) {
  const model = { pageTitle: 'Dashboard', navDashboard: true, dbReady: db.isReady() };
  if (model.dbReady) {
    const stats = await statsCache.get();
    const max = Math.max(1, ...stats.byState.map((s) => s.count));
    model.stats = stats;
    model.byState = stats.byState.map((s) => ({
      ...s,
      pct: Math.round((s.count / max) * 100),
      url: `/students?state=${encodeURIComponent(s.state)}`,
    }));
    model.hasRecent = stats.recent.length > 0;
    model.cacheNote = stats.fromCache ? `cached ${stats.ageSeconds}s ago` : 'live';
  } else {
    model.dbError = config.showSystemInfo ? config.dbError : null;
  }
  res.render('home', model);
}

/**
 * GET /health - shallow health check used by the ALB target group.
 * It deliberately does NOT query the database: if the shared database had a
 * problem, a deep check would mark EVERY instance unhealthy at once and the
 * Auto Scaling group would keep replacing healthy web servers (a cascading
 * failure). Database health is reported separately by /health/db.
 */
function health(req, res) {
  res.set('Cache-Control', 'no-store').json({
    status: 'ok',
    instanceId: instance.info.instanceId,
    availabilityZone: instance.info.az,
    database: db.isReady() ? 'configured' : 'not-configured',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    version: config.version,
    time: new Date().toISOString(),
  });
}

/** GET /health/db - deep check: can this instance query the database? */
async function healthDb(req, res) {
  res.set('Cache-Control', 'no-store');
  try {
    const latencyMs = await db.ping();
    res.json({ status: 'ok', database: 'reachable', latencyMs: Number(latencyMs.toFixed(2)), instanceId: instance.info.instanceId });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'unreachable', code: err.code || 'ERROR', instanceId: instance.info.instanceId });
  }
}

/** GET /system - infrastructure details for the demonstration. */
async function system(req, res) {
  if (!config.showSystemInfo) {
    return res.status(404).render('404', { pageTitle: 'Not found' });
  }
  const settings = db.getSettings();
  const model = {
    pageTitle: 'System information',
    navSystem: true,
    info: instance.info,
    onEc2: instance.info.source === 'ec2',
    appVersion: config.version,
    nodeVersion: process.version,
    env: config.env,
    uptime: uptimeText(Math.round((Date.now() - startedAt) / 1000)),
    hostname: os.hostname(),
    workers: config.workers,
    pid: process.pid,
    configSource: config.dbSource || 'not loaded',
    dbError: config.dbError,
    db: settings ? {
      host: config.maskHost(settings.host),
      database: settings.database,
      user: settings.user,
      poolSize: settings.poolSize,
      workers: config.workers,
      instancePool: settings.poolSize * config.workers,
      sslRequested: settings.ssl,
    } : null,
    request: {
      clientIp: req.ip,
      forwardedFor: req.get('x-forwarded-for') || '—',
      forwardedProto: req.get('x-forwarded-proto') || '—',
      amznTraceId: req.get('x-amzn-trace-id') || '—',
      viaLoadBalancer: Boolean(req.get('x-amzn-trace-id')),
    },
  };
  if (settings) {
    try {
      model.dbLatency = (await db.ping()).toFixed(2);
      const tls = await db.tlsStatus();
      model.tls = { enabled: Boolean(tls.cipher), version: tls.version || 'not encrypted', cipher: tls.cipher || '—' };
      model.dbReachable = true;
    } catch (err) {
      model.dbReachable = false;
      model.dbProblem = err.code || err.message;
    }
  }
  return res.render('system', model);
}

module.exports = { dashboard, health, healthDb, system, uptimeText };
