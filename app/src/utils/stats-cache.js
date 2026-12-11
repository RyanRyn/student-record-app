'use strict';

/**
 * Micro-cache for data that is read on almost every page view but changes
 * rarely: the dashboard statistics and the list of states used by the filter.
 * Under peak load this protects the single database from thousands of
 * identical aggregate queries. Writes on this instance clear the cache
 * immediately; other instances refresh within the TTL (default 30 s).
 */
const config = require('../config');
const Student = require('../models/student.model');

const entries = new Map(); // key -> { value, at, inFlight }

async function cached(key, loader) {
  const ttlMs = config.statsCacheSeconds * 1000;
  let e = entries.get(key);
  if (!e) {
    e = { value: null, at: 0, inFlight: null };
    entries.set(key, e);
  }
  if (e.value !== null && Date.now() - e.at < ttlMs) {
    return { value: e.value, fromCache: true, ageSeconds: Math.round((Date.now() - e.at) / 1000) };
  }
  if (!e.inFlight) {
    // Collapse concurrent refreshes into one database round-trip.
    e.inFlight = loader()
      .then((value) => {
        e.value = value;
        e.at = Date.now();
        return value;
      })
      .finally(() => {
        e.inFlight = null;
      });
  }
  const value = await e.inFlight;
  return { value, fromCache: false, ageSeconds: 0 };
}

async function get() {
  const r = await cached('stats', Student.stats);
  return { ...r.value, fromCache: r.fromCache, ageSeconds: r.ageSeconds };
}

async function states() {
  return (await cached('states', Student.distinctStates)).value;
}

function invalidate() {
  entries.clear();
}

module.exports = { get, states, invalidate };
