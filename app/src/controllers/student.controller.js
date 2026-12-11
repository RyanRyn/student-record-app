'use strict';

const { validationResult } = require('express-validator');
const Student = require('../models/student.model');
const { MALAYSIAN_STATES } = require('../validators/student.validator');
const { parseId, parseListQuery, buildQuery, pageWindow, PAGE_SIZES, toCsv } = require('../utils/helpers');
const statsCache = require('../utils/stats-cache');

const COLUMNS = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
];

function notFound(res, id) {
  return res.status(404).render('404', {
    pageTitle: 'Student not found',
    message: `No student record with ID ${id} exists. It may have been deleted.`,
  });
}

/** GET /students - list with search, state filter, sorting and pagination. */
async function list(req, res) {
  const params = parseListQuery(req.query, Student.SORTABLE);
  const [result, states] = await Promise.all([Student.list(params), statsCache.states()]);
  const { q, state, sort, dir, pageSize } = params;
  const page = result.page;
  const highlight = parseId(String(req.query.highlight || ''));

  const base = { q, state, size: pageSize === PAGE_SIZES[0] ? '' : pageSize };
  const listUrl = (extra) => `/students${buildQuery({ ...base, sort, dir, ...extra })}`;

  const columns = COLUMNS.map((c) => {
    const active = sort === c.key;
    const nextDir = active ? (dir === 'asc' ? 'desc' : 'asc') : (c.key === 'id' ? 'desc' : 'asc');
    return {
      ...c,
      url: `/students${buildQuery({ ...base, sort: c.key, dir: nextDir })}`,
      active,
      ariaSort: active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none',
      icon: active ? (dir === 'asc' ? 'bi-sort-up' : 'bi-sort-down') : 'bi-arrow-down-up',
    };
  });

  const from = result.total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, result.total);

  res.render('students-list', {
    pageTitle: 'Students',
    navStudents: true,
    q,
    state,
    isFiltered: Boolean(q || state),
    stateOptions: states.map((s) => ({ value: s, selected: s === state })),
    pageSizeOptions: PAGE_SIZES.map((n) => ({ value: n, selected: n === pageSize })),
    sort,
    dir,
    columns,
    students: result.rows.map((r) => ({ ...r, highlight: r.id === highlight })),
    hasStudents: result.rows.length > 0,
    total: result.total,
    from,
    to,
    pagination: result.totalPages > 1 ? {
      prevUrl: page > 1 ? listUrl({ page: page - 1 }) : null,
      nextUrl: page < result.totalPages ? listUrl({ page: page + 1 }) : null,
      pages: pageWindow(page, result.totalPages).map((p) => (p.ellipsis ? p : { ...p, url: listUrl({ page: p.number }) })),
    } : null,
    exportUrl: `/students/export.csv${buildQuery({ q, state, sort, dir })}`,
  });
}

/** GET /students/export.csv - download the (filtered) records as CSV. */
async function exportCsv(req, res) {
  const params = parseListQuery(req.query, Student.SORTABLE);
  const rows = await Student.exportRows(params);
  const csv = toCsv([
    { key: 'id', label: 'ID' },
    { key: 'name', label: 'Name' },
    { key: 'address', label: 'Address' },
    { key: 'city', label: 'City' },
    { key: 'state', label: 'State' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
  ], rows);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="students-${stamp}.csv"`,
    'Cache-Control': 'no-store',
  });
  res.send(`﻿${csv}`); // BOM so Excel opens UTF-8 correctly
}

/** GET /students/:id - view one record. */
async function show(req, res) {
  const id = parseId(req.params.id);
  const student = id && await Student.findById(id);
  if (!student) return notFound(res, req.params.id);
  return res.render('student-view', { pageTitle: student.name, navStudents: true, student });
}

function formModel({ isEdit, student, errors = {} }) {
  // List problems in the same order as the form fields.
  const errorList = ['name', 'email', 'phone', 'address', 'city', 'state'].filter((f) => errors[f]).map((f) => errors[f]);
  return {
    pageTitle: isEdit ? `Edit student #${student.id}` : 'Add a new student',
    navAdd: !isEdit,
    navStudents: isEdit,
    isEdit,
    action: isEdit ? `/students/${student.id}/edit` : '/students',
    student,
    errors,
    hasErrors: errorList.length > 0,
    errorCount: errorList.length,
    errorList,
    stateSuggestions: MALAYSIAN_STATES,
  };
}

/** GET /students/new */
function newForm(req, res) {
  res.render('student-form', formModel({ isEdit: false, student: {} }));
}

/** Collect sanitised values + first error message per field. */
async function checkForm(req, excludeId) {
  const errors = {};
  for (const e of validationResult(req).array()) {
    if (e.type === 'field' && !errors[e.path]) errors[e.path] = e.msg;
  }
  const data = {};
  for (const f of Student.FIELDS) data[f] = typeof req.body[f] === 'string' ? req.body[f] : '';
  if (!errors.email && await Student.emailExists(data.email, excludeId)) {
    errors.email = 'Another student record already uses this email address.';
  }
  return { data, errors };
}

/** POST /students - create. */
async function create(req, res) {
  const { data, errors } = await checkForm(req, 0);
  if (Object.keys(errors).length) {
    return res.status(422).render('student-form', formModel({ isEdit: false, student: data, errors }));
  }
  const id = await Student.create(data);
  statsCache.invalidate();
  res.flash('success', `Student "${data.name}" was added successfully (ID ${id}).`);
  return res.redirect(303, `/students?highlight=${id}`);
}

/** GET /students/:id/edit */
async function editForm(req, res) {
  const id = parseId(req.params.id);
  const student = id && await Student.findById(id);
  if (!student) return notFound(res, req.params.id);
  return res.render('student-form', formModel({ isEdit: true, student }));
}

/** POST /students/:id/edit - update. */
async function update(req, res) {
  const id = parseId(req.params.id);
  const existing = id && await Student.findById(id);
  if (!existing) return notFound(res, req.params.id);
  const { data, errors } = await checkForm(req, id);
  if (Object.keys(errors).length) {
    return res.status(422).render('student-form', formModel({ isEdit: true, student: { id, ...data }, errors }));
  }
  await Student.update(id, data);
  statsCache.invalidate();
  res.flash('success', `Student "${data.name}" (ID ${id}) was updated successfully.`);
  return res.redirect(303, `/students?highlight=${id}`);
}

/** GET /students/:id/delete - confirmation page (used when JavaScript is off). */
async function confirmDelete(req, res) {
  const id = parseId(req.params.id);
  const student = id && await Student.findById(id);
  if (!student) return notFound(res, req.params.id);
  return res.render('student-delete', { pageTitle: `Delete ${student.name}`, navStudents: true, student });
}

/** POST /students/:id/delete - delete after confirmation. */
async function remove(req, res) {
  const id = parseId(req.params.id);
  const existing = id && await Student.findById(id);
  if (!existing) {
    res.flash('warning', `Student ID ${req.params.id} was not found - it may already have been deleted.`);
    return res.redirect(303, '/students');
  }
  await Student.remove(id);
  statsCache.invalidate();
  res.flash('success', `Student "${existing.name}" (ID ${id}) was deleted.`);
  return res.redirect(303, '/students');
}

module.exports = { list, exportCsv, show, newForm, create, editForm, update, confirmDelete, remove };
