# Example University – Student Records (v2)

A highly available, scalable web application for managing student admission records on AWS. Built for the BMIT3273 Cloud Computing practical assignment (AWS Academy capstone: *Building a Highly Available, Scalable Web Application*).

The provided capstone application (Node.js + MySQL) was enhanced and deployed on a three-tier AWS architecture:

- an **Application Load Balancer** across two Availability Zones;
- an **EC2 Auto Scaling group** of web servers in private subnets;
- **Amazon RDS for MySQL** in private subnets;
- credentials in **AWS Secrets Manager**;
- monitoring with **Amazon CloudWatch**.

## Repository layout

```
app/                    Node.js application (Express 5, Mustache, mysql2, AWS SDK v3)
  server.js             entry point: cluster primary + workers (one per vCPU)
  src/                  config (Secrets Manager), db pool, models, controllers, validation
  views/                Mustache templates (Bootstrap 5, responsive)
  public/               CSS, JS, images, vendored Bootstrap 5.3 + Bootstrap Icons
  test/                 unit tests (node --test)
deploy/
  userdata/             EC2 user data: Phase 2 POC (original app) and Phase 3 app server (this app)
  cloud9/               Script-1 (secret), Script-2 (load test), Script-3 (migration), HA and security tests, dashboard
  database/             schema, fictional sample data, least-privilege user + indexes
docs/
  DEPLOYMENT_RUNBOOK.md step-by-step AWS console guide with evidence checklist
  DEMO_AND_QA_GUIDE.md  presentation demo script and Q&A preparation
```

## What changed compared with the provided application

| Area | Original code | This version |
|---|---|---|
| CRUD | List/add/edit; delete only from the edit page | Full CRUD plus a **detail view**; delete from list, detail and edit pages |
| Validation | Name/address/city/state/phone only; **email not validated**; `.escape()` stored HTML entities in the DB (e.g. `O&#x27;Neil`) | Server-side rules for every field (length, format, phone 7–15 digits, valid **unique** email) plus HTML5 client-side checks; clean data stored, output encoded by Mustache |
| Messages | None after create/update/delete; errors returned as raw JSON or with HTTP 200 | Success/warning messages (stateless cookie), error summary, correct status codes (303/404/422/500/503) |
| Delete safety | Modal on the edit page only | Confirmation dialog everywhere, plus a no-JavaScript confirmation page |
| Usability | Unsorted full table, no search, not mobile-friendly (no viewport meta, hidden nav) | **Search**, **state filter**, **sortable columns**, **pagination** (10/25/50), **CSV export**, dashboard, responsive layout (cards on phones) |
| Security | **SQL injection** in `findById`; hard-coded fallback DB password; permissive CORS; PII in logs | Parameterised queries only; credentials only from Secrets Manager; CORS removed; CSP and security headers; TLS to RDS with certificate verification; runs as an unprivileged user |
| Reliability | New DB connection per request, **never closed** (connection leak); a DB error crashed the process | Bounded connection pool; retries with backoff; graceful shutdown; crashed workers restarted; `/health` and `/health/db` endpoints |
| Performance | Single process (half of a 2-vCPU instance), verbose logging | One worker per vCPU, single-query pagination (`COUNT(*) OVER()`), gzip compression, static caching, dashboard micro-cache, indexed DB columns |
| Platform | aws-sdk v2 (end of support), Node 18 | AWS SDK for JavaScript v3, Node.js 22 LTS, Express 5, Bootstrap 5.3 |

## Run locally

```bash
cd app
npm ci
APP_DB_HOST=127.0.0.1 APP_DB_USER=nodeapp APP_DB_PASSWORD=student12 APP_DB_NAME=STUDENTS npm start
# open http://localhost:3000
npm test
```

On AWS the app reads the secret **`Mydbsecret`**, which holds `{"user","password","host","db"}`, from AWS Secrets Manager using the EC2 instance profile. No credentials are stored in this repository.

| Variable | Default | Meaning |
|---|---|---|
| `APP_PORT` | 3000 (80 on EC2) | HTTP port |
| `APP_DB_SECRET_NAME` | `Mydbsecret` | Secrets Manager secret name |
| `APP_DB_POOL_SIZE` | 8 | DB connections per **instance** (shared by workers) |
| `APP_WORKERS` | vCPU count in production | Worker processes |
| `APP_DB_SSL` | auto (on for `*.rds.amazonaws.com`) | TLS to the database |
| `APP_SHOW_SYSTEM_INFO` | true | Show the `/system` diagnostics page (turn off in production) |

## Deploy

Follow [`docs/DEPLOYMENT_RUNBOOK.md`](docs/DEPLOYMENT_RUNBOOK.md).
