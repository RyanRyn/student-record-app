'use strict';

/**
 * Database access layer.
 *
 * Improvement over the original code: the original opened a brand-new MySQL
 * connection for every request and never closed it, so connections piled up
 * until MySQL refused new ones ("Too many connections"), and a connection
 * error crashed the whole Node.js process. We now use a bounded connection
 * pool: connections are reused, idle ones are closed, and the total number of
 * connections per instance is capped (default 8, shared by the worker
 * processes). With an Auto Scaling group maximum of 6 instances the database
 * sees at most 6 x 8 = 48 application connections, safely below the
 * db.t3.micro limit.
 */
const mysql = require('mysql2/promise');
const awsCaBundle = require('aws-ssl-profiles');

let pool = null;
let settings = null;

class DbNotReadyError extends Error {
  constructor(message) {
    super(message || 'Database configuration has not been loaded yet');
    this.code = 'DB_NOT_READY';
  }
}

function init(cfg) {
  const options = {
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: cfg.poolSize,
    maxIdle: cfg.poolSize,
    idleTimeout: 60000,
    queueLimit: 200, // shed load quickly instead of queueing forever
    connectTimeout: 5000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    charset: 'utf8mb4',
    dateStrings: true,
  };
  if (cfg.ssl) {
    // Encrypt traffic between the web tier and Amazon RDS and verify the
    // server certificate against the Amazon RDS certificate authorities.
    options.ssl = cfg.isRds ? { ...awsCaBundle, rejectUnauthorized: true } : { rejectUnauthorized: true };
  }
  if (pool) {
    pool.end().catch(() => {});
  }
  pool = mysql.createPool(options);
  settings = {
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    ssl: Boolean(cfg.ssl),
    poolSize: cfg.poolSize,
  };
}

function isReady() {
  return pool !== null;
}

function getSettings() {
  return settings;
}

/** Run a parameterised query. Values are always passed separately from SQL. */
async function query(sql, params = []) {
  if (!pool) throw new DbNotReadyError();
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function ping() {
  const started = process.hrtime.bigint();
  await query('SELECT 1 AS ok');
  return Number(process.hrtime.bigint() - started) / 1e6;
}

/** TLS details of a pooled connection - shown on the System page. */
async function tlsStatus() {
  const rows = await query("SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_version', 'Ssl_cipher')");
  const out = { version: '', cipher: '' };
  for (const r of rows) {
    if (r.Variable_name === 'Ssl_version') out.version = r.Value;
    if (r.Variable_name === 'Ssl_cipher') out.cipher = r.Value;
  }
  return out;
}

async function close() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

/** True for errors that mean "the database is unavailable right now". */
function isUnavailableError(err) {
  const codes = new Set([
    'DB_NOT_READY', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET',
    'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR', 'ER_ACCESS_DENIED_ERROR',
    'ER_BAD_DB_ERROR', 'HANDSHAKE_SSL_ERROR', 'ERR_TLS_CERT_ALTNAME_INVALID',
  ]);
  return Boolean(err) && (codes.has(err.code) || /Queue limit reached/i.test(err.message || ''));
}

module.exports = { init, isReady, getSettings, query, ping, tlsStatus, close, isUnavailableError, DbNotReadyError };
