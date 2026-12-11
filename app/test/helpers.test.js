'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseId, parseListQuery, buildQuery, pageWindow, csvCell, toCsv } = require('../src/utils/helpers');
const { escapeLike, buildWhere, orderBy, SORTABLE } = require('../src/models/student.model');
const { maskHost, normaliseDbSettings } = require('../src/config');
const { phoneValidator, NAME_RE } = require('../src/validators/student.validator');

test('parseId accepts only positive integers', () => {
  assert.equal(parseId('42'), 42);
  assert.equal(parseId('0'), null);
  assert.equal(parseId('-1'), null);
  assert.equal(parseId('1 OR 1=1'), null);
  assert.equal(parseId('1;DROP TABLE students'), null);
  assert.equal(parseId('99999999999'), null);
  assert.equal(parseId(undefined), null);
});

test('parseListQuery whitelists sort columns and page sizes', () => {
  const p = parseListQuery({ q: '  ali   bin ', sort: 'name;DROP', dir: 'sideways', size: '1000', page: '-5' }, SORTABLE);
  assert.deepEqual(p, { q: 'ali bin', state: '', sort: 'id', dir: 'desc', page: 1, pageSize: 10 });
  const p2 = parseListQuery({ sort: 'city', size: '25', page: '3' }, SORTABLE);
  assert.equal(p2.sort, 'city');
  assert.equal(p2.dir, 'asc');
  assert.equal(p2.pageSize, 25);
  assert.equal(p2.page, 3);
});

test('buildQuery omits empty values', () => {
  assert.equal(buildQuery({ q: '', state: 'Pulau Pinang', page: 2 }), '?state=Pulau+Pinang&page=2');
  assert.equal(buildQuery({ q: '' }), '');
});

test('pageWindow shows first, last and neighbours with gaps', () => {
  const pages = pageWindow(6, 12).map((p) => (p.ellipsis ? '…' : p.number));
  assert.deepEqual(pages, [1, '…', 4, 5, 6, 7, 8, '…', 12]);
});

test('LIKE wildcards are escaped and SQL stays parameterised', () => {
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\');
  const w = buildWhere({ q: "' OR 1=1 --", state: 'Johor' });
  assert.ok(!w.sql.includes('OR 1=1'));
  assert.equal(w.params.length, 6);
  assert.equal(orderBy('name;DROP TABLE x', 'asc'), 'ORDER BY id ASC');
  assert.equal(orderBy('city', 'asc'), 'ORDER BY city ASC, id ASC');
});

test('CSV cells are quoted and protected against formula injection', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+60 12-345 6789'), "'+60 12-345 6789");
  assert.equal(toCsv([{ key: 'a', label: 'A' }], [{ a: 1 }]), 'A\r\n1\r\n');
});

test('phone validation accepts local and international formats', () => {
  for (const ok of ['+60 12-345 6789', '012-3456789', '03-4145 0123', '(03) 4145 0123', '+44 20 7946 0958']) {
    assert.equal(phoneValidator(ok), true, ok);
  }
  for (const bad of ['abc', '12345', '+60 12-345 6789 ext 5', '1234567890123456', '++60123456789']) {
    assert.throws(() => phoneValidator(bad), Error, bad);
  }
});

test('name pattern allows common Malaysian name formats', () => {
  for (const ok of ["Siti Nurhaliza binti Ismail", "Arjun a/l Suresh", "Mohd Ali @ Ali bin Abu", "Siobhan O'Neil", 'Zoë Lefèvre']) {
    assert.ok(NAME_RE.test(ok), ok);
  }
  for (const bad of ['<script>', '1234', '-Ali']) {
    assert.ok(!NAME_RE.test(bad), bad);
  }
});

test('database settings: secret keys, TLS auto-detection, no hard-coded fallback', () => {
  const s = normaliseDbSettings({ host: 'studentsdb.abc123.us-east-1.rds.amazonaws.com', user: 'webapp', password: 'x', db: 'STUDENTS' });
  assert.equal(s.ssl, true);
  assert.equal(s.isRds, true);
  const local = normaliseDbSettings({ host: '127.0.0.1', username: 'u', password: 'p', dbname: 'STUDENTS' });
  assert.equal(local.ssl, false);
  assert.equal(local.user, 'u');
  assert.throws(() => normaliseDbSettings({ host: 'h' }), /missing: user, password/);
  assert.equal(maskHost('studentsdb.abc123.us-east-1.rds.amazonaws.com'), 'studentsdb.••••••.us-east-1.rds.amazonaws.com');
});

test('pageWindow shows a single skipped page instead of an ellipsis', () => {
  const pages = pageWindow(1, 5).map((p) => (p.ellipsis ? '…' : p.number));
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);
  const pages2 = pageWindow(1, 7).map((p) => (p.ellipsis ? '…' : p.number));
  assert.deepEqual(pages2, [1, 2, 3, '…', 7]);
});
