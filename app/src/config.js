'use strict';

/**
 * Application configuration.
 *
 * Database credentials are NEVER hard-coded. They are loaded at start-up from:
 *   1. AWS Secrets Manager (default in AWS) - secret name "Mydbsecret", read
 *      with the EC2 instance profile (LabInstanceProfile -> LabRole), or
 *   2. Environment variables APP_DB_HOST / APP_DB_USER / APP_DB_PASSWORD /
 *      APP_DB_NAME (used for local development only).
 *
 * The original code fell back to a hard-coded "nodeapp / student12" login when
 * the secret could not be read. That fallback has been removed: if the secret
 * cannot be loaded the app reports the problem and keeps retrying instead.
 */

const os = require('os');
const pkg = require('../package.json');

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const env = process.env.NODE_ENV || 'development';

// Node.js runs JavaScript on ONE CPU core. A t3.micro has 2 vCPUs, so a single
// process could only push the instance to ~50% CPU - the CPU target-tracking
// scaling policy would then react poorly. In production we start one worker
// process per vCPU (Node.js cluster module). Override with APP_WORKERS.
const cpuCount = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const workers = toInt(process.env.APP_WORKERS, env === 'production' ? cpuCount : 1);

// APP_DB_POOL_SIZE is the connection budget for the WHOLE instance; it is
// shared between the workers. 8 per instance x max 6 instances = 48 database
// connections, below the ~60-80 that a db.t3.micro allows.
const instancePool = toInt(process.env.APP_DB_POOL_SIZE, 8);

const config = {
  appName: 'Example University Student Records',
  version: pkg.version,
  env,
  port: toInt(process.env.APP_PORT || process.env.PORT, 3000),
  region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || null,
  secretName: process.env.APP_DB_SECRET_NAME || 'Mydbsecret',
  configSource: (process.env.APP_CONFIG_SOURCE || 'auto').toLowerCase(),
  workers,
  instancePool,
  poolSize: Math.max(2, Math.floor(instancePool / workers)),
  statsCacheSeconds: toInt(process.env.APP_STATS_CACHE_SECONDS, 30),
  showSystemInfo: (process.env.APP_SHOW_SYSTEM_INFO || 'true').toLowerCase() !== 'false',
  logRequests: (process.env.APP_LOG_REQUESTS || 'false').toLowerCase() === 'true',

  // Filled in at runtime by loadDbConfig()
  dbSource: null,
  dbError: null,
};

/** Convert a secret / env object into a mysql2 connection description. */
function normaliseDbSettings(raw) {
  const host = raw.host || raw.hostname || raw.endpoint;
  const user = raw.user || raw.username;
  const password = raw.password;
  const database = raw.db || raw.dbname || raw.database || 'STUDENTS';
  const port = toInt(raw.port, 3306);

  const missing = [];
  if (!host) missing.push('host');
  if (!user) missing.push('user');
  if (!password) missing.push('password');
  if (missing.length) {
    throw new Error(`Database settings are missing: ${missing.join(', ')}`);
  }

  // TLS: "auto" (default) turns encryption in transit on for Amazon RDS
  // endpoints. APP_DB_SSL (env) overrides the secret's optional "ssl" key.
  const isRds = /\.rds\.amazonaws\.com$/i.test(host);
  const sslPref = String(process.env.APP_DB_SSL ?? raw.ssl ?? 'auto').toLowerCase();
  const ssl = sslPref === 'true' || (sslPref === 'auto' && isRds);

  return { host, port, user, password, database, ssl, isRds, poolSize: config.poolSize };
}

/**
 * Load the database settings. Returns { settings, source }.
 * Throws if no valid configuration can be found.
 */
async function loadDbConfig(region) {
  const env = process.env;
  const envComplete = Boolean(env.APP_DB_HOST && env.APP_DB_USER && env.APP_DB_PASSWORD && env.APP_DB_NAME);

  if (config.configSource === 'env' || (config.configSource === 'auto' && envComplete)) {
    if (!envComplete) {
      throw new Error('APP_CONFIG_SOURCE=env but APP_DB_HOST, APP_DB_USER, APP_DB_PASSWORD and APP_DB_NAME are not all set');
    }
    return {
      settings: normaliseDbSettings({
        host: env.APP_DB_HOST,
        user: env.APP_DB_USER,
        password: env.APP_DB_PASSWORD,
        db: env.APP_DB_NAME,
        port: env.APP_DB_PORT,
      }),
      source: 'Environment variables',
    };
  }

  // Lazy-load the SDK so local development does not need AWS libraries loaded.
  const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({ region: region || 'us-east-1', maxAttempts: 3 });
  const result = await client.send(new GetSecretValueCommand({ SecretId: config.secretName }));
  if (!result.SecretString) {
    throw new Error(`Secret "${config.secretName}" has no SecretString value`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.SecretString);
  } catch (err) {
    throw new Error(`Secret "${config.secretName}" is not valid JSON`);
  }
  return {
    settings: normaliseDbSettings(parsed),
    source: `AWS Secrets Manager (${config.secretName})`,
  };
}

/** Hide most of a database hostname before showing it on a web page. */
function maskHost(host) {
  if (!host) return 'n/a';
  const parts = String(host).split('.');
  if (parts.length < 3) return parts[0].slice(0, 3) + '•••';
  return [parts[0], '••••••', ...parts.slice(2)].join('.');
}

module.exports = config;
module.exports.loadDbConfig = loadDbConfig;
module.exports.normaliseDbSettings = normaliseDbSettings;
module.exports.maskHost = maskHost;
