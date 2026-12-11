'use strict';

/**
 * Student data access. Every query is parameterised ("?" placeholders), so
 * user input is never concatenated into SQL.
 *
 * Security fix: the original findById() built its SQL with a template string
 * (`... WHERE id = ${supplierId}`), which allowed SQL injection through the
 * URL (e.g. /supplier-update/1 OR 1=1).
 */
const db = require('../db');

const COLUMNS = 'id, name, address, city, state, email, phone';
const FIELDS = ['name', 'address', 'city', 'state', 'email', 'phone'];

// Only these columns may be used for ORDER BY (whitelist - never user input).
const SORTABLE = {
  id: 'id',
  name: 'name',
  email: 'email',
  phone: 'phone',
  city: 'city',
  state: 'state',
};

/** Escape LIKE wildcards so a search for "50%" matches the literal text. */
function escapeLike(text) {
  return String(text).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function buildWhere({ q, state } = {}) {
  const clauses = [];
  const params = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    clauses.push('(name LIKE ? OR email LIKE ? OR phone LIKE ? OR city LIKE ? OR address LIKE ?)');
    params.push(like, like, like, like, like);
  }
  if (state) {
    clauses.push('state = ?');
    params.push(state);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function orderBy(sort, dir) {
  const column = SORTABLE[sort] || 'id';
  const direction = dir === 'asc' ? 'ASC' : 'DESC';
  return column === 'id' ? `ORDER BY id ${direction}` : `ORDER BY ${column} ${direction}, id ${direction}`;
}

/**
 * Search + filter + sort + paginate on the database server.
 * One round-trip: COUNT(*) OVER() returns the total number of matching rows
 * alongside the requested page (MySQL 8 window function), instead of a
 * separate COUNT query. This halved the queries per list request and fixed
 * the overload seen in the 1,000 req/s pre-deployment load test.
 */
async function list({ q = '', state = '', sort = 'id', dir = 'desc', page = 1, pageSize = 10 } = {}) {
  const where = buildWhere({ q, state });
  const fetchPage = (p) => db.query(
    `SELECT ${COLUMNS}, COUNT(*) OVER() AS total_rows FROM students ${where.sql} ${orderBy(sort, dir)} LIMIT ? OFFSET ?`,
    [...where.params, pageSize, (p - 1) * pageSize]
  );
  let current = Math.max(1, page);
  let rows = await fetchPage(current);
  let total = rows.length ? Number(rows[0].total_rows) : 0;
  if (!rows.length && current > 1) {
    // Page number past the end (e.g. after deletions): count once and show the last page.
    const [{ total: count }] = await db.query(`SELECT COUNT(*) AS total FROM students ${where.sql}`, where.params);
    total = Number(count);
    current = Math.max(1, Math.ceil(total / pageSize));
    rows = total ? await fetchPage(current) : [];
  }
  for (const r of rows) delete r.total_rows;
  return { rows, total, page: current, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Rows for CSV export (same filters/sort, capped for safety). */
async function exportRows({ q = '', state = '', sort = 'id', dir = 'asc' } = {}, limit = 10000) {
  const where = buildWhere({ q, state });
  return db.query(
    `SELECT ${COLUMNS} FROM students ${where.sql} ${orderBy(sort, dir)} LIMIT ?`,
    [...where.params, limit]
  );
}

async function distinctStates() {
  const rows = await db.query("SELECT DISTINCT state FROM students WHERE state <> '' ORDER BY state");
  return rows.map((r) => r.state);
}

async function findById(id) {
  const rows = await db.query(`SELECT ${COLUMNS} FROM students WHERE id = ?`, [id]);
  return rows[0] || null;
}

async function emailExists(email, excludeId = 0) {
  const rows = await db.query('SELECT id FROM students WHERE email = ? AND id <> ? LIMIT 1', [email, excludeId]);
  return rows.length > 0;
}

function pick(data) {
  const out = {};
  for (const f of FIELDS) out[f] = data[f];
  return out;
}

async function create(data) {
  const result = await db.query('INSERT INTO students SET ?', [pick(data)]);
  return result.insertId;
}

async function update(id, data) {
  const s = pick(data);
  const result = await db.query(
    'UPDATE students SET name = ?, address = ?, city = ?, state = ?, email = ?, phone = ? WHERE id = ?',
    [s.name, s.address, s.city, s.state, s.email, s.phone, id]
  );
  return result.affectedRows;
}

async function remove(id) {
  const result = await db.query('DELETE FROM students WHERE id = ?', [id]);
  return result.affectedRows;
}

/** Figures for the dashboard. */
async function stats() {
  const [totals] = await db.query(
    'SELECT COUNT(*) AS total, COUNT(DISTINCT state) AS states, COUNT(DISTINCT city) AS cities, MAX(id) AS latestId FROM students'
  );
  const byState = await db.query(
    'SELECT state, COUNT(*) AS count FROM students GROUP BY state ORDER BY count DESC, state ASC LIMIT 6'
  );
  const recent = await db.query('SELECT id, name, city, state FROM students ORDER BY id DESC LIMIT 5');
  return {
    total: Number(totals.total),
    states: Number(totals.states),
    cities: Number(totals.cities),
    latestId: totals.latestId,
    byState: byState.map((r) => ({ state: r.state, count: Number(r.count) })),
    recent,
  };
}

module.exports = {
  FIELDS,
  SORTABLE,
  escapeLike,
  buildWhere,
  orderBy,
  list,
  exportRows,
  distinctStates,
  findById,
  emailExists,
  create,
  update,
  remove,
  stats,
};
