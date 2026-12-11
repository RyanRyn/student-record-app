'use strict';

const path = require('path');
const express = require('express');
const compression = require('compression');
const mustacheExpress = require('mustache-express');

const config = require('./config');
const db = require('./db');
const log = require('./logger');
const { securityHeaders, requestTimer, flash, commonLocals } = require('./middleware');
const site = require('./controllers/site.controller');
const students = require('./controllers/student.controller');
const { studentRules } = require('./validators/student.validator');

let lastUnavailableLog = 0;
let suppressedUnavailable = 0;

function createApp() {
  const app = express();
  const viewsDir = path.join(__dirname, '..', 'views');

  app.disable('x-powered-by');
  // Requests arrive from the Application Load Balancer (a private VPC address);
  // trust X-Forwarded-For only from private ranges so req.ip is the real client.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.engine('html', mustacheExpress(path.join(viewsDir, 'partials'), '.html'));
  app.set('view engine', 'html');
  app.set('views', viewsDir);

  app.use(requestTimer);
  app.use(securityHeaders);
  app.use(compression());
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '7d', index: false }));

  // Health checks come before anything that touches cookies or the database.
  app.get('/health', site.health);
  app.get('/health/db', site.healthDb);

  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  app.use(flash);
  app.use(commonLocals);

  app.get('/', site.dashboard);
  app.get('/system', site.system);

  // Every /students page needs the database configuration to be loaded.
  const requireDb = (req, res, next) => (db.isReady() ? next() : next(new db.DbNotReadyError()));
  const router = express.Router();
  router.use(requireDb);
  router.get('/', students.list);
  router.get('/new', students.newForm);
  router.post('/', studentRules, students.create);
  router.get('/export.csv', students.exportCsv);
  router.get('/:id', students.show);
  router.get('/:id/edit', students.editForm);
  router.post('/:id/edit', studentRules, students.update);
  router.get('/:id/delete', students.confirmDelete);
  router.post('/:id/delete', students.remove);
  app.use('/students', router);

  // Old URLs from the original application keep working.
  app.get('/supplier-add', (req, res) => res.redirect(301, '/students/new'));
  app.get('/supplier-update/:id', (req, res) => res.redirect(301, `/students/${encodeURIComponent(req.params.id)}/edit`));

  // 404 - unknown route
  app.use((req, res) => {
    res.status(404).render('404', { pageTitle: 'Page not found' });
  });

  // Error handler: correct status codes (the original always answered 200).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') {
      return res.status(413).render('error', { pageTitle: 'Request too large', status: 413, message: 'The submitted form is too large.' });
    }
    if (db.isUnavailableError(err)) {
      // Rate-limited: under overload, one log line per request would make things worse.
      const now = Date.now();
      if (now - lastUnavailableLog > 5000) {
        log.warn(`Database unavailable for ${req.method} ${req.originalUrl}: ${err.code || err.message}` +
          (suppressedUnavailable ? ` (${suppressedUnavailable} similar messages suppressed)` : ''));
        lastUnavailableLog = now;
        suppressedUnavailable = 0;
      } else {
        suppressedUnavailable += 1;
      }
      res.set('Retry-After', '10');
      return res.status(503).render('error', {
        pageTitle: 'Service temporarily unavailable',
        status: 503,
        icon: 'bi-database-exclamation',
        message: 'The student database is temporarily unavailable. Please try again in a few seconds.',
        detail: config.showSystemInfo ? (config.dbError || err.code || err.message) : null,
      });
    }
    log.error(`Unhandled error for ${req.method} ${req.originalUrl}: ${err.stack || err}`);
    return res.status(500).render('error', {
      pageTitle: 'Something went wrong',
      status: 500,
      message: 'Sorry, an unexpected error occurred while processing your request.',
    });
  });

  return app;
}

module.exports = { createApp };
