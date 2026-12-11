# Presentation, Demonstration and Q&A Guide

The individual demonstration, Q&A and independent-working criterion is worth **20 of each student's 100 marks**. It is broken down as follows:

| Element | Marks |
|---|---|
| Independent demonstration of assigned components | 6 |
| Explanation of architecture, services and configurations | 4 |
| Responses to technical questions | 4 |
| Independent working, problem-solving and troubleshooting | 4 |
| Evidence of individual contribution | 2 |

This guide covers all five. **Every member should be able to answer every question below**, not only the questions about their own part.

---

## 1. 15-minute presentation plan

This follows the timing suggested in the Academy showcase template.

| Time | Slide(s) | Speaker | Key message |
|---|---|---|---|
| 0:00–0:30 | Title, team | A | Who we are, what we built |
| 0:30–1:30 | Business scenario | A | Slow, unavailable admissions site at peak → need HA, scalable, secure, low-cost |
| 1:30–6:30 | Solution overview, design decisions, security, cost | A → B → C | Three-tier design; the Well-Architected pillars; how each requirement is met |
| 6:30–8:30 | Architecture diagram | C | Follow one request: ALB → web tier in 2 AZs → RDS; secrets; scaling loop |
| 8:30–13:30 | **Live demo** | B (app) + C (scaling) + A (security) | See §2 |
| 13:30–15:00 | Lessons learned, next steps | all | Challenges, fixes, skills, future work |

---

## 2. Live demo script (5 minutes)

Open these tabs **before** you start: the ALB URL, the ALB URL `/system`, EC2 → Target groups → `studentapp-tg` → Targets, the ASG Activity tab, the CloudWatch dashboard, and the Cloud9 terminal in `deploy/cloud9`.

1. **Load balancing (45 s)**: open `/system` and refresh 3–4 times. Point at the **instance ID and AZ** changing and at `X-Amzn-Trace-Id`, which proves the request came through the ALB. Say: "two healthy targets, one in each AZ".
2. **Functionality (90 s)**:
   - Add a student with a deliberately **invalid email and phone**. Show the inline messages, then fix them and save. Point out the **success message** and the **highlighted row**.
   - **Search** a name, filter by **state**, **sort** by name, go to **page 2**, then **export CSV**.
   - **Edit** a record.
   - **Delete** one and show the confirmation dialog.
3. **Security (45 s)**: on `/system`, show *Credentials source: AWS Secrets Manager* and *Encryption in transit: TLS*. In Cloud9, show the `security-tests.sh` output (web servers have no public IP, RDS is not public, direct access is denied, IMDSv2 is required).
4. **High availability (60 s)**: run `bash ha-failover-test.sh <ALB>` (or show the recorded result). Terminate one instance while the probe keeps getting HTTP 200 from the other AZ. Show the ASG *Activity* launching the replacement.
5. **Scaling (60 s)**: start `L3_SECONDS=300 bash script2-loadtest.sh <ALB>` at the **start** of the presentation so scaling is already visible by the demo. Show the dashboard (CPU above 50%, in-service instances 2→3/4) and the ASG Activity entries.

**Backup plan:** if the lab is slow or fails, switch to your screenshots (report evidence E21–E30) and a 2-minute screen recording made the day before. The template says demo material can be "screen captures, recordings, a link to your final solution".

**Pre-demo checklist (30 minutes before):**
- Start the lab and check the session timer.
- If RDS was stopped, start it.
- ASG desired = 2 and both targets *healthy*.
- At least 40 records exist.
- `/health` returns 200.
- Close tabs that show secrets or passwords.

---

## 3. Individual demonstration: what each member should show

The marker gives individual marks, so each member must **operate the console themselves** and explain *why*, not just *what*.

- **Member A (Networking & Security)**
  - VPC resource map: public and private subnets in 2 AZs.
  - Route tables (IGW vs NAT; DB subnets have no internet route).
  - The security-group chain `alb-sg → web-sg → db-sg`.
  - Secrets Manager secret metadata, the IAM instance profile, and IMDSv2.
  - Run `security-tests.sh`.
  - Troubleshooting story: e.g. "web servers could not read the secret until the private route table pointed to the NAT gateway".
- **Member B (Database & Application)**
  - RDS configuration (MySQL 8.4, private, encrypted, subnet group).
  - Script-3 migration output and the least-privilege `webapp` user (`SHOW GRANTS`).
  - The application enhancements, and the code: `student.model.js` (parameterised SQL, pagination), `student.validator.js`, `config.js` (Secrets Manager, no hard-coded password), `db.js` (pool + TLS).
  - Troubleshooting story: e.g. migration authentication error → fallback script; double-escaping bug in the original code.
- **Member C (Scalability & Performance)**
  - Golden AMI, launch template (IMDSv2, profile, detailed monitoring), target group health check, ALB listener.
  - ASG settings and why min 2 / max 6 / 50% / 120 s.
  - Load-test results and the CloudWatch dashboard, failover test, and the cost estimate.
  - Troubleshooting story: e.g. CPU never reached the target with one Node process → one worker per vCPU.

Write your **own** troubleshooting notes as you build: error message, what you checked, the fix. These are the strongest evidence of *independent working*.

---

## 4. Likely questions and model answers

### Architecture and high availability
1. **Why two Availability Zones?** An AZ is one or more separate data centres. With web servers and ALB nodes in two AZs, losing a whole AZ (or one instance) still leaves the application serving from the other. The ASG keeps capacity balanced across AZs and replaces failed instances automatically.
2. **What is a single point of failure in your design?** The database: RDS runs Single-AZ, as the brief's assumptions allow, and there is one NAT gateway. If the DB's AZ fails the site cannot read or write until RDS is recovered. Production fix: **RDS Multi-AZ** (synchronous standby in us-east-1b, automatic failover in about 60–120 s) and **one NAT gateway per AZ**. Both were costed (about +US$177/year and +US$438/year).
3. **How does the system recover when a web server fails?** The ALB health check (`GET /health` every 10 s, 2 failures) marks it unhealthy and stops sending it traffic within about 20 s. The ASG uses ELB health checks, terminates the instance and launches a replacement from the golden AMI. It becomes healthy in about 1–2 minutes. We measured this with `ha-failover-test.sh` (E29).
4. **Why is `/health` "shallow" (no DB query)?** If the health check queried the shared database, a short DB problem would mark *every* web server unhealthy at once and the ASG would replace healthy instances (a cascading failure). DB health is reported separately by `/health/db`.
5. **What makes the app stateless and why does it matter?** No session data is kept in server memory: flash messages use a short-lived cookie and all data is in RDS. Any instance can serve any request, so we need no sticky sessions and can add or remove instances freely.
6. **Which Well-Architected pillars did you apply?**
   - *Reliability*: multi-AZ, health checks, auto-healing.
   - *Performance efficiency*: auto scaling, pooling, caching, compression.
   - *Security*: private subnets, least privilege, Secrets Manager, encryption.
   - *Cost optimisation*: right-sized burstable instances, scale-in, MySQL 8.4 to avoid Extended Support, Savings Plans recommendation.
   - *Operational excellence*: golden AMI, scripts, dashboard, runbook.
   - *Sustainability*: scale-in when idle, Graviton option.

### Networking
7. **Public vs private subnet?** A public subnet's route table sends `0.0.0.0/0` to the **internet gateway**. A private subnet has no such route; app subnets send outbound traffic to the **NAT gateway**, and DB subnets have no internet route at all.
8. **Why do the web servers need a NAT gateway?** To call the public AWS Secrets Manager API (HTTPS) and for OS updates. NAT allows outbound-only connections, so nothing on the internet can start a connection to them. Alternative: a Secrets Manager **interface VPC endpoint**, which is cheaper (about US$265/year saved) and keeps traffic on the AWS network.
9. **Why does RDS need a subnet group with two AZs if it is Single-AZ?** RDS requires subnets in at least two AZs so it can place a standby (Multi-AZ) or move the instance during recovery.
10. **What does the internet gateway do?** It is a horizontally scaled, redundant VPC component that allows communication between the VPC and the internet for resources with public IPs (the ALB nodes and the NAT gateway).

### Load balancing
11. **ALB vs NLB?** ALB works at layer 7 (HTTP). It understands paths and headers, supports HTTP health checks, and adds `X-Forwarded-For` and `X-Amzn-Trace-Id`. That fits a web app. NLB is layer 4 (TCP/UDP) for extreme throughput or static IPs.
12. **How do you prove traffic is balanced?** The instance ID and AZ shown on every page and on `/system` change between refreshes. The target group shows 2 healthy targets in 2 AZs. The ALB `RequestCount` metric is split across targets.
13. **What is the deregistration delay and why 30 s?** When an instance is removed (scale-in), the ALB stops sending new requests but lets in-flight ones finish for up to this time. Our requests take milliseconds, so 30 s is safe and faster than the 300 s default.
14. **What is cross-zone load balancing?** Each ALB node distributes requests to targets in **all** enabled AZs, not just its own. It is always on for ALBs, so load stays even if the AZs have different instance counts.

### Auto scaling
15. **Explain your scaling policy.** Target tracking on *Average CPU utilisation = 50%*. CloudWatch creates two alarms. The high alarm (CPU > 50% for 3 one-minute datapoints) **scales out**. The low alarm (well below target for about 15 minutes) **scales in**, deliberately slowly to avoid flapping. Capacity stays between 2 and 6.
16. **Why 50%?** It leaves headroom for traffic spikes while new instances boot (about 1–2 minutes), and t3 burstable instances keep good performance below their bursting limits. A higher target saves money but risks latency during spikes.
17. **What is instance warm-up / the health-check grace period?** Warm-up (120 s) stops a newly launched instance's start-up CPU from counting towards the group average, so the policy does not over-react. The grace period (120 s) gives the app time to start before failed health checks can terminate it.
18. **Why a golden AMI instead of installing everything in user data?** Boot time falls from about 4 minutes (apt + npm) to about 1 minute, so scaling reacts faster. It also removes the dependency on external package repositories during a traffic spike, and every instance is identical (immutable infrastructure).
19. **Why do you run one Node.js worker per vCPU?** Node runs JavaScript on one core. On a 2-vCPU t3.micro a single process could only drive CPU to about 50%, so a 50% CPU policy would be inaccurate and half the instance would sit idle. The Node `cluster` module uses both cores and restarts crashed workers.
20. **Why is the maximum 6?** It caps cost, and it **protects the database**: 6 instances × 8 pooled connections = 48 connections, safely under the ~60–80 a db.t3.micro allows.

### Database and migration
21. **Why Amazon RDS instead of MySQL on EC2?** RDS is managed: automated backups and point-in-time recovery, patching, monitoring, encryption, easy Multi-AZ and scaling. The team does not manage the OS or database software, and the database is decoupled from the web tier so each scales independently.
22. **How did you migrate the data?** Script-3: `mysqldump --single-transaction` from the POC MySQL, imported over **TLS** into RDS, then verified with matching row counts (E13).
23. **Why MySQL 8.4 and not 8.0?** MySQL 8.0 is past end of standard support on RDS, so new 8.0 instances are billed for **RDS Extended Support** (US$0.10 per vCPU-hour, about US$1,752/year on db.t3.micro). That is more than the whole stack. 8.4 is the current LTS.
24. **What is the `webapp` user?** A least-privilege account with only `SELECT, INSERT, UPDATE, DELETE` on `STUDENTS.*`, allowed only from `10.0.%` (inside the VPC). Even if the app were compromised, it could not drop tables or read other schemas. The master `admin` account is used only for administration.
25. **What indexes did you add?** On `state` (filter and dashboard `GROUP BY`) and `email` (duplicate check). Free-text search uses `LIKE '%term%'`, which cannot use a B-tree index. That is acceptable for thousands of rows; at larger scale use a FULLTEXT index or OpenSearch.

### Security
26. **How are credentials protected?** They are stored in **AWS Secrets Manager** (encrypted with KMS) and read at start-up through the instance's IAM role (LabRole via LabInstanceProfile). Nothing is in the code or the repository. The original code had a hard-coded fallback password, which we removed. Script-1 reads the password at a hidden prompt, so it is not saved in shell history.
27. **Describe the security-group chain.** `alb-sg` allows HTTP 80 from the internet. `web-sg` allows 80 **only from `alb-sg`**. `db-sg` allows 3306 **only from `web-sg`**. Security-group references instead of IP ranges mean new auto-scaled instances are covered automatically. Temporary migration rules were removed afterwards (E30 shows *DENIED*).
28. **What is IMDSv2 and why require it?** The Instance Metadata Service provides the instance's temporary IAM credentials. v2 requires a session token obtained with a PUT request, which blocks SSRF-style attacks from stealing those credentials.
29. **What vulnerabilities did you fix in the application?**
    - **SQL injection** in `findById` (the id was concatenated into SQL).
    - HTML double-escaping that corrupted data.
    - Permissive CORS.
    - PII written to the logs.
    - Error pages returned HTTP 200.
    - A connection leak that could exhaust the database.

    We added parameterised queries, output encoding, CSP and security headers, input validation and CSV-injection protection.
30. **Encryption at rest and in transit?** At rest: RDS storage and EBS volumes are encrypted with KMS keys. In transit: app → RDS uses TLS with RDS CA certificate verification (shown on `/system`). User → ALB is HTTP in this POC because the brief excludes HTTPS. In production we would add an ACM certificate, an HTTPS listener and an HTTP→HTTPS redirect.
31. **Is the website protected from attacks like DDoS or SQL injection at the edge?** AWS Shield Standard protects the ALB by default. Next steps would be AWS WAF (managed rule groups for SQLi/XSS and rate limiting) and authentication (e.g. Amazon Cognito or the university's SSO).

### Cost
32. **What does it cost?** About **US$108.53 per month, US$1,302.33 per year** (us-east-1, on-demand, AWS Price List December 2026). The biggest items are the NAT gateway (30%), the ALB (17%), EC2 (15%) and RDS (14%).
33. **How would you reduce it?**
    - A Secrets Manager **interface endpoint** instead of NAT (−US$265.50/year).
    - 1-year Savings Plan / RIs for the always-on web servers (−US$68.33) and the database (−US$43.80). That gives **≈ US$925/year (−29%)**.
    - Graviton (t4g) instances save a further ~US$45/year.
34. **Why t3.micro?** The app uses about 60–100 MB of RAM per worker and little CPU per request. Burstable instances suit spiky admissions traffic, and we scale **out** (more small instances) rather than up, which also improves availability.
35. **Why not put the web servers in public subnets to avoid the NAT cost?** It would be about US$350/year cheaper but would expose the servers directly to the internet. The brief's security requirement and defence in depth justify the NAT, or better, the VPC endpoint option.

### Performance and load testing
36. **How did you test performance?** With `loadtest` from Cloud9 at three controlled levels: 50, 300 and 1,000 requests per second, with 10, 100 and 500 concurrent users. We recorded completed requests, errors, effective rps, mean/p50/p90/p99 latency, CPU, healthy hosts and instance count (E25–E28).
37. **What bottlenecks did you find?** Fill in from your results. Typical findings:
    - The single Cloud9 t3.micro load generator limits achievable rps.
    - Latency rises before new instances are in service (the warm-up window).
    - The db.t3.micro CPU is the next bottleneck for DB-heavy pages.

    Mitigations: the dashboard cache, the connection pool, indexes, a larger RDS class or read replicas.
38. **What did you do in the code for performance?** One worker per vCPU, a connection pool (no per-request TCP + auth handshake), gzip compression, 7-day browser caching of static files, 30-second caches for the dashboard and the state list, and server-side pagination that fetches the page and the total in **one** query (`COUNT(*) OVER()`). That last change took the 1,000 req/s test from 54% errors to 0%. Indexes on `state` and `email` were also added.

### Troubleshooting scenarios the lecturer might pose
39. *"The ALB shows 502."* Targets are unhealthy or the app is down. Check target health reasons → `web-sg` from `alb-sg` → `systemctl status studentapp` → `journalctl -u studentapp`.
40. *"The site shows 'database unavailable'."* Check the app log: secret not found (name/region/IAM), NAT route, `db-sg` rule, `webapp` password/host, RDS status.
41. *"Scaling doesn't happen under load."* Check alarm state and datapoints; detailed monitoring; whether CPU really exceeds the target (load generator limits); max capacity; instance warm-up; ASG activity errors (e.g. launch template problems).
42. *"How would you deploy a new version without downtime?"* New AMI → new launch-template version → ASG **instance refresh** with *launch before terminating*, which replaces instances gradually behind the ALB.
