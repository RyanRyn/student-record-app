'use strict';

/**
 * Minimal logger. Output goes to stdout/stderr, which systemd captures in the
 * journal (view with: sudo journalctl -u studentapp -f).
 *
 * NOTE: the original application logged every query result (including
 * student personal data) to the console. That leaked PII into the logs and
 * slowed the server down under load, so we only log concise operational
 * messages here. Each line carries the process id so the output of the
 * cluster workers can be told apart.
 */
function write(level, msg) {
  const line = `${new Date().toISOString()} [${level}] [pid ${process.pid}] ${msg}`;
  if (level === 'ERROR' || level === 'WARN') {
    console.error(line);
  } else {
    console.log(line);
  }
}

module.exports = {
  info: (msg) => write('INFO', msg),
  warn: (msg) => write('WARN', msg),
  error: (msg) => write('ERROR', msg),
};
