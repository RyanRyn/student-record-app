'use strict';

/** Small pure helpers (unit-tested in test/helpers.test.js). */

const PAGE_SIZES = [10, 25, 50];

/** Parse a positive integer id from the URL; returns null if invalid. */
function parseId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return null;
  const n = Number(value);
  return n <= 2147483647 ? n : null;
}

/** Read and sanitise list parameters from the query string. */
function parseListQuery(query, sortable) {
  const q = typeof query.q === 'string' ? query.q.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  const state = typeof query.state === 'string' ? query.state.trim().slice(0, 100) : '';
  const sort = typeof query.sort === 'string' && Object.prototype.hasOwnProperty.call(sortable, query.sort) ? query.sort : 'id';
  const dir = query.dir === 'asc' || query.dir === 'desc' ? query.dir : (sort === 'id' ? 'desc' : 'asc');
  const size = parseInt(query.size, 10);
  const pageSize = PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0];
  const page = Math.max(1, Math.min(parseInt(query.page, 10) || 1, 100000));
  return { q, state, sort, dir, page, pageSize };
}

/** Build a query string, omitting empty values and defaults. */
function buildQuery(params) {
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    usp.set(key, String(value));
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

/**
 * Page links: always first and last page, a window around the current page,
 * and "..." gaps. Returns [{ number, active } | { ellipsis: true }].
 */
function pageWindow(current, totalPages, radius = 2) {
  const pages = [];
  let last = 0;
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - current) <= radius) {
      if (last && p - last === 2) pages.push({ number: last + 1, active: false }); // a single hidden page: just show it
      else if (last && p - last > 2) pages.push({ ellipsis: true });
      pages.push({ number: p, active: p === current });
      last = p;
    }
  }
  return pages;
}

/**
 * Escape one CSV cell. Cells that start with = + - @ (or tab/CR) are prefixed
 * with an apostrophe so spreadsheet programs do not execute them as formulas
 * (CSV/formula injection, OWASP).
 */
function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(columns, rows) {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(','));
  return [header, ...body].join('\r\n') + '\r\n';
}

module.exports = { PAGE_SIZES, parseId, parseListQuery, buildQuery, pageWindow, csvCell, toCsv };
