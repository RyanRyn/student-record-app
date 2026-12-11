'use strict';

const config = require('../config');
const instance = require('../instance-info');
const log = require('../logger');

/** HTTP security headers (defence in depth against XSS, clickjacking, sniffing). */
function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self'",
      "script-src 'self'",
      "font-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
    ].join('; '),
  });
  next();
}

/** Measures server time; logs errors and slow requests (or all, if enabled). */
function requestTimer(req, res, next) {
  const started = process.hrtime.bigint();
  res.locals.renderMs = () => Math.max(1, Math.round(Number(process.hrtime.bigint() - started) / 1e6));
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (config.logRequests || res.statusCode >= 500 || ms > 1000) {
      log.info(`${req.method} ${req.originalUrl} -> ${res.statusCode} in ${ms.toFixed(1)} ms (client ${req.ip})`);
    }
  });
  next();
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

const FLASH_ICONS = {
  success: 'bi-check-circle-fill',
  danger: 'bi-x-octagon-fill',
  warning: 'bi-exclamation-triangle-fill',
  info: 'bi-info-circle-fill',
};

/**
 * One-time success/error messages ("flash" messages) stored in a short-lived
 * cookie. Keeping this state in the browser instead of server memory means
 * the application stays STATELESS: any instance behind the load balancer can
 * serve the next request, so no sticky sessions are needed.
 */
function flash(req, res, next) {
  const raw = readCookie(req, 'flash');
  if (raw) {
    try {
      const data = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
      if (data && typeof data.text === 'string') {
        const type = FLASH_ICONS[data.type] ? data.type : 'info';
        res.locals.flash = { type, text: data.text.slice(0, 300), icon: FLASH_ICONS[type] };
      }
    } catch (err) {
      // ignore malformed cookie
    }
    res.clearCookie('flash', { path: '/' });
  }
  res.flash = (type, text) => {
    const value = Buffer.from(JSON.stringify({ type, text })).toString('base64url');
    res.cookie('flash', value, { httpOnly: true, sameSite: 'lax', maxAge: 60 * 1000, path: '/' });
  };
  next();
}

/** Values every page needs (navigation, version, serving instance). */
function commonLocals(req, res, next) {
  res.locals.appVersion = config.version;
  res.locals.year = new Date().getFullYear();
  res.locals.instance = instance.info;
  res.locals.showSystemInfo = config.showSystemInfo;
  next();
}

module.exports = { securityHeaders, requestTimer, flash, commonLocals, readCookie };
