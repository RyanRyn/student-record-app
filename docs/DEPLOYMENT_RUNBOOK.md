# Deployment Runbook: Highly Available, Scalable Student Records Web Application

BMIT3273 Cloud Computing practical assignment (AWS Academy capstone). This runbook takes your group from an empty lab account to the finished architecture. It follows the four phases in the brief and lists every console setting you need.

> **Estimated time:** 4–6 hours spread over 2–3 lab sessions. Expect 10–15 minutes of waiting (RDS creation, AMI creation, scaling).
> **Region:** always **US East (N. Virginia) us-east-1**.
> **Screenshots:** every 📸 **Exx** marker matches an evidence placeholder in the report. Capture the browser **with the address bar visible**, and make sure your own lab account and session can be seen, so each image can be traced back to you.

---

## 0. Before you start

### 0.1 Who does what (3-member group)

The marking rubric gives individual marks for demonstration, Q&A and evidence of contribution. Each member should **build their own part in the console**, take their own screenshots and **commit their own work to GitHub**. Everyone must still be able to explain the whole system (see `DEMO_AND_QA_GUIDE.md`).

| Member | Role | Builds |
|---|---|---|
| A | Networking & Security lead | VPC, subnets, route tables, IGW/NAT, security groups, Secrets Manager, IMDSv2/IAM settings, security tests |
| B | Database & Application lead | Phase 2 POC, RDS, data migration, least-privilege DB user, application enhancements, CRUD testing |
| C | Scalability & Performance lead | AMI, launch template, target group, ALB, Auto Scaling group, CloudWatch dashboard, load tests, failover test, cost estimate |

For a 2-member group, merge roles A and C.

### 0.2 Put the application code on GitHub (Member B, about 10 minutes)

1. Create a **public** GitHub repository named `student-records-app`. It can be public because it contains **no credentials**; they live in AWS Secrets Manager.
2. Upload the *contents* of the `student-records-app` folder from this package (the `app/`, `deploy/` and `docs/` folders plus `README.md` and `.gitignore`). Do **not** upload `node_modules`.
3. Each member commits their own changes over the project. The rubric accepts version history as evidence of individual contribution. 📸 **E31** (commit history page).
4. Note your ZIP URL: `https://github.com/<your-username>/student-records-app/archive/refs/heads/main.zip`
5. Edit `deploy/userdata/phase3-appserver-userdata.sh` and replace `YOUR-GITHUB-USERNAME` in `APP_ZIP_URL` with your username.

> **No GitHub?** Zip the folder, create an S3 bucket in the lab account, upload the zip and set `APP_S3_URI="s3://<bucket>/<file>.zip"` in the user-data script instead.

### 0.3 Resource names used throughout (keep them identical; the scripts rely on them)

| Resource | Name |
|---|---|
| VPC | `capstone-vpc` (10.0.0.0/16) |
| Security groups | `poc-sg`, `alb-sg`, `web-sg`, `db-sg`, `web-test-sg` (temporary) |
| Phase 2 instance | `capstone-poc` |
| Cloud9 environment | `capstone-cloud9` |
| RDS instance / subnet group | `studentapp-db` / `studentapp-db-subnet-group` |
| Secret | `Mydbsecret` |
| Phase 3 app server | `studentapp-server-v1` |
| AMI / launch template | `studentapp-golden-ami-v1` / `studentapp-lt` |
| Target group / load balancer | `studentapp-tg` / `studentapp-alb` |
| Auto Scaling group | `studentapp-asg` |
| CloudWatch dashboard | `StudentApp-Operations` |

### 0.4 Protect your lab budget

The lab is long-lived: resources keep running (and billing) after **End Lab**. The finished stack costs about **US$3.60 per day**. The NAT gateway, load balancer and RDS charge even when idle.

- Build Phases 2–3 early, and Phase 4 close to your presentation date.
- When you are not working, set the Auto Scaling group to min 0 / desired 0, and stop the RDS instance (it restarts automatically after 7 days).
- Delete everything after grading (Section 6).

---

## Phase 1 – Plan the design and estimate the cost

### Task 1: Architecture diagram
Use `03_Architecture_and_Cost/architecture-diagram.png`, which is already in the report and the slides. Make sure every member can explain each icon and arrow.

### Task 2: Cost estimate in the AWS Pricing Calculator (Member C, about 15 minutes)
Open <https://calculator.aws/> → **Create estimate** → set **US East (N. Virginia)** for every service, and add the following:

| # | Service in the calculator | Settings to enter | Expected ≈ / month |
|---|---|---|---|
| 1 | **Amazon EC2** (web tier, always on) | Linux, Shared tenancy, *Constant usage* **2** instances, **t3.micro**, On-Demand, EBS **gp3 8 GB** per instance, **Detailed monitoring: enabled** | $20.66 |
| 2 | **Amazon EC2** (peak scale-out) | Same as above but **2** instances at **31 hours/month** (Auto Scaling at the admissions peak) | $0.6–1.9 |
| 3 | **Elastic Load Balancing** → Application Load Balancer | 1 ALB; processed bytes (EC2 targets) **181 GB/month**; new connections **2/s**; connection duration **10 s**; requests **7/s** | $18 |
| 4 | **Amazon Virtual Private Cloud (VPC)** | NAT gateways **1**, data processed **5 GB/month**; **3** in-use public IPv4 addresses (2 ALB nodes + NAT EIP) | $44 |
| 5 | **Amazon RDS for MySQL** | 1 node, **db.t3.micro**, 100% utilised, **Single-AZ**, On-Demand; storage **gp3 20 GB**; no extra backup storage | $14.71 |
| 6 | **AWS Secrets Manager** | **1** secret, 30 days, **2,000** API calls/month | $0.41 |
| 7 | **Amazon CloudWatch** | **2** standard alarms (target tracking); 1 dashboard | $0.20 |
| 8 | **Data Transfer** | Outbound internet **181 GB/month** (average); intra-region (inter-AZ) **6 GB/month** | $7–9 |

The total should be about **US$105–110 per month, or roughly US$1,300 for 12 months**. The report's table (built from the AWS Price List API) gives **US$108.53/month and US$1,302.33/year**; small differences come from the calculator's rounding and free-tier handling. Click **Save and share**, copy the **public link** into the report, and **Export → PDF** for the appendix. 📸 **E01** (estimate summary showing the total and the share link).

---

## Phase 2 – Basic functional web application (POC on one VM)

### Task 1: Create the VPC (Member A)
VPC console → **Create VPC** → **VPC and more**:

| Setting | Value |
|---|---|
| Name tag auto-generation | `capstone` |
| IPv4 CIDR | `10.0.0.0/16` |
| Number of AZs | **2**: customise to `us-east-1a`, `us-east-1b` |
| Public subnets | **2** → CIDRs `10.0.1.0/24`, `10.0.2.0/24` |
| Private subnets | **4** → the first one in each AZ is the **app tier**: `10.0.11.0/24` (1a), `10.0.12.0/24` (1b); the second one in each AZ is the **DB tier**: `10.0.21.0/24` (1a), `10.0.22.0/24` (1b) |
| NAT gateways | **In 1 AZ** (cost-optimised; see the report for the trade-off) |
| VPC endpoints | **None** |
| DNS hostnames / resolution | both **enabled** |

After it is created:
1. **Rename the subnets** so screenshots are self-explanatory: `public-1a`, `public-1b`, `private-app-1a`, `private-app-1b`, `private-db-1a`, `private-db-1b`.
2. **Hardening:** open the route tables of the two **DB** subnets and **delete the `0.0.0.0/0 → nat-…` route**. The database tier never needs the internet.
3. 📸 **E02** VPC → *Resource map* tab. 📸 **E03** Subnets list (names, CIDRs, AZs). 📸 **E04** Routes of the public route table (`0.0.0.0/0 → igw-…`) and of an app-tier private route table (`0.0.0.0/0 → nat-…`).

### Task 2: Security group and POC instance (Member B)
1. **Security group `poc-sg`** (VPC `capstone-vpc`) inbound rules:
   - HTTP 80 from `0.0.0.0/0` (POC only)
   - SSH 22 from the prefix list `com.amazonaws.us-east-1.ec2-instance-connect` (allows browser-based EC2 Instance Connect)
2. EC2 → **Launch instance**:
   - Name `capstone-poc`; AMI **Ubuntu Server (latest LTS)**, 64-bit x86; **t3.micro**; key pair `vockey`
   - Network: `capstone-vpc`, subnet `public-1a`, **auto-assign public IP: Enable**, security group `poc-sg`
   - Advanced details → **User data**: paste `deploy/userdata/phase2-poc-userdata.sh`. It is the course's script with compatibility fixes, and it still installs the **original** application code. Optionally set `SAMPLE_DATA_URL` to the raw GitHub URL of `deploy/database/02-sample-data.sql`.
3. Wait 4–6 minutes. Log in with EC2 Instance Connect and run `sudo tail -f /var/log/cloud-init-output.log` until you see `POC web app is up`.

### Task 3: Test the POC
Browse to `http://<public-IPv4>/` (**http**, not https). Add, edit, view and delete a few records. If you did not preload sample data, add at least 10 records so the migration has something to move. 📸 **E05** instance details. 📸 **E06** the original application in the browser: this is your **"before"** picture for the interface-enhancement section.

---

## Phase 3 – Decouple the application components

### Task 1: VPC changes
The VPC from Phase 2 already contains the private app and DB subnets in **two AZs**. Nothing more is needed. Explain in the report that the network was designed for the final architecture from the start (Phase 1 planning).

**Security groups (Member A)**: create them in `capstone-vpc`:

| SG | Inbound rules | Purpose |
|---|---|---|
| `alb-sg` | HTTP 80 from `0.0.0.0/0` | The only internet-facing entry point |
| `web-sg` | HTTP 80 **from `alb-sg`** (security-group reference) | Web servers accept traffic only from the ALB |
| `db-sg` | MySQL/Aurora 3306 **from `web-sg`** | Database accepts connections only from web servers |
| `web-test-sg` (temporary) | HTTP 80 from **My IP** | Lets you test the Phase 3 server directly; delete it later |

📸 **E07** the inbound rules of `alb-sg`, `web-sg` and `db-sg`.

### Task 2: Amazon RDS for MySQL (Member B)
1. RDS → **Subnet groups → Create**: `studentapp-db-subnet-group`, VPC `capstone-vpc`, AZs 1a + 1b, subnets **private-db-1a** and **private-db-1b**.
2. RDS → **Create database** → *Standard create*:

| Setting | Value | Why |
|---|---|---|
| Engine / version | MySQL **8.4.x (latest)** | **Do not choose 8.0**: it is past end of standard support and is billed for *RDS Extended Support* (about +US$146/month on db.t3.micro) |
| Template | Dev/Test (or Free tier if shown) | |
| Availability | **Single-AZ DB instance** | The brief says the DB is in a single AZ (Multi-AZ = future work) |
| DB identifier | `studentapp-db` | |
| Master username | `admin`, **Self managed** password (write it down) | Master user is for administration only |
| Instance class | Burstable → **db.t3.micro** | Right-sized for thousands of rows |
| Storage | **gp3, 20 GiB**, storage autoscaling **off** | Minimum size, predictable cost |
| Connectivity | Don't connect to an EC2 resource; VPC `capstone-vpc`; subnet group `studentapp-db-subnet-group`; **Public access: No**; security group **`db-sg` only**; AZ `us-east-1a` | Private, unreachable from the internet |
| Monitoring | **Enhanced monitoring: off** (as required); Database Insights: Standard | |
| Additional configuration | Initial database name **`STUDENTS`**; automated backups **1 day**; **encryption enabled** (default `aws/rds` key); deletion protection off (lab) | |

Creation takes about 10 minutes. Copy the **endpoint** from *Connectivity & security*. 📸 **E08** database summary (engine version, class, Single-AZ, status). 📸 **E09** *Connectivity & security* (endpoint, subnet group, `db-sg`, Publicly accessible = **No**) plus the *Configuration* tab showing **Encryption: Enabled**.

### Task 3: AWS Cloud9 (Member A)
Cloud9 → **Create environment**: name `capstone-cloud9`; *New EC2 instance*; **t3.micro**; Amazon Linux 2023; timeout 30 minutes; **Connection: Secure Shell (SSH)**; VPC `capstone-vpc`, subnet **public-1a**. Open the IDE. 📸 **E10**.

In the Cloud9 terminal:
```bash
git clone https://github.com/<your-username>/student-records-app.git
cd student-records-app/deploy/cloud9
```
Add two **temporary** rules for the migration (Cloud9's security group is named `aws-cloud9-capstone-cloud9-…`):
- `poc-sg`: MySQL/Aurora 3306 from the Cloud9 SG
- `db-sg`: MySQL/Aurora 3306 from the Cloud9 SG

> **Cloud9 not available in your lab?** Launch an Amazon Linux 2023 t3.micro named `admin-box` in `public-1a` with IAM profile `LabInstanceProfile`, then connect with EC2 Instance Connect and run `sudo dnf install -y git mariadb105 nodejs npm`. Use it exactly like Cloud9.

### Task 4: Secrets Manager (Member A)
Choose a **strong password for the application database user `webapp`**: 12+ characters, letters and digits, avoiding `"`, `'` and `\`. Then run Script-1:
```bash
bash script1-create-secret.sh
```
Enter the RDS endpoint, user `webapp`, that password and database `STUDENTS`. The password prompt is hidden and is not stored in shell history. 📸 **E11** Secrets Manager → `Mydbsecret` overview (**do not** click "Retrieve secret value" in the screenshot) plus the terminal output.

### Task 5: New web/application server (Member B)
EC2 → **Launch instance**:
- Name `studentapp-server-v1`; Ubuntu Server (latest LTS); **t3.micro**; key pair `vockey`
- Network: `capstone-vpc`, subnet **public-1a**, auto-assign public IP **Enable** (temporary, for direct testing); security groups **`web-sg` + `web-test-sg`**
- Advanced details: **IAM instance profile `LabInstanceProfile`**; **Metadata version: V2 only (token required)**; **User data**: paste `deploy/userdata/phase3-appserver-userdata.sh` (with your GitHub URL)

📸 **E12** instance details showing the IAM role and IMDSv2 = Required.

### Task 6: Migrate the database (Member B)
```bash
bash script3-migrate-database.sh
```
It asks for the POC's **private** IPv4, the RDS endpoint, the master password, and the `webapp` password (the **same** one as in the secret). The script:
1. exports `STUDENTS` from the POC (`mysqldump --single-transaction`)
2. imports it into RDS **over TLS**
3. compares row counts
4. creates the **least-privilege** user `webapp`@`10.0.%` with only SELECT/INSERT/UPDATE/DELETE on `STUDENTS.*`
5. adds indexes on `state` and `email`

📸 **E13** the verification output (matching row counts, `SHOW GRANTS`, `DESCRIBE students`, sample rows, `Ssl_cipher`).

> If you get *"Authentication plugin 'caching_sha2_password' cannot be loaded"*, the Cloud9 client is too old. Add a temporary `db-sg` rule *3306 from `poc-sg`*, connect to the POC with EC2 Instance Connect, and run `script3b-migrate-from-poc-instance.sh` there instead.

### Task 7: Test the application
Browse to `http://<studentapp-server-v1 public IP>/`. The new dashboard should show the migrated records. Test add, view, edit, delete, search, filter, sort, pagination and CSV export. Open **System** and check: *Credentials source: AWS Secrets Manager (Mydbsecret)* and *Encryption in transit: TLS*. 📸 **E14**.

If the page says *database temporarily unavailable*, see Troubleshooting §7.1.

---

## Phase 4 – High availability and scalability

### Task 1a: Golden AMI (Member C)
EC2 → select `studentapp-server-v1` → **Actions → Image and templates → Create image**: name `studentapp-golden-ami-v1`, description "Student Records v2 (Node 22, app enabled at boot)". Wait until the status is **Available** (5–10 minutes). 📸 **E15**.

### Task 1b: Target group and Application Load Balancer (Member C)
1. EC2 → **Target groups → Create**: *Instances*; name `studentapp-tg`; HTTP **80**; VPC `capstone-vpc`; health check **HTTP `/health`**; advanced: healthy threshold **2**, unhealthy threshold **2**, timeout **5 s**, interval **10 s**, success codes **200**. Do **not** register targets (the ASG does that).
   After creation → *Attributes → Edit*: **deregistration delay 30 s** (faster, still graceful, scale-in); stickiness **off** (the app is stateless).
2. EC2 → **Load balancers → Create → Application Load Balancer**: `studentapp-alb`; **Internet-facing**; IPv4; VPC `capstone-vpc`; mappings **us-east-1a → public-1a** and **us-east-1b → public-1b**; security group **`alb-sg` only**; listener **HTTP:80 → forward to `studentapp-tg`**.
3. Copy the **DNS name**. 📸 **E18** load balancer details (scheme, AZs, SG, listener).

### Task 2: Launch template and Auto Scaling group (Member C)
1. EC2 → **Launch templates → Create**:

| Setting | Value |
|---|---|
| Name | `studentapp-lt` (tick *Auto Scaling guidance*) |
| AMI | My AMIs → `studentapp-golden-ami-v1` |
| Instance type | **t3.micro** |
| Key pair | `vockey` (or *Don't include*) |
| Subnet | *Don't include* (the ASG chooses) |
| Security group | **`web-sg`** |
| Storage | 8 GiB **gp3**; Encrypted: **Yes** (use *Don't include* if your lab refuses KMS) |
| IAM instance profile | **`LabInstanceProfile`** |
| Detailed CloudWatch monitoring | **Enable** (1-minute metrics, so scaling reacts faster) |
| Metadata version | **V2 only (token required)**; hop limit 1 |
| User data | *empty* (the AMI already contains and starts the app) |

📸 **E16**.

2. EC2 → **Auto Scaling groups → Create**:

| Step | Value |
|---|---|
| Launch template | `studentapp-lt`, version *Latest* |
| Network | VPC `capstone-vpc`; subnets **private-app-1a** and **private-app-1b** (no public IPs) |
| Load balancing | Attach to existing load balancer → target group **`studentapp-tg`** |
| Health checks | **Turn on ELB health checks**; grace period **120 s** |
| Additional settings | **Enable group metrics collection in CloudWatch**; default instance warm-up **120 s** |
| Group size | Desired **2**, Min **2**, Max **6** |
| Scaling | **Target tracking**: *Average CPU utilisation*, target **50**; scale-in enabled |
| Instance maintenance policy | **Launch before terminating** (prioritise availability) |
| Tags | `Name = studentapp-web` (applied to instances) |

Within about 3 minutes both targets in `studentapp-tg` should become **healthy**, one in each AZ. 📸 **E17** target group → Targets (2 healthy, 2 AZs) and → Health checks. 📸 **E19** ASG details. 📸 **E20** ASG → Automatic scaling (target-tracking policy).

**Why these numbers?**
- **Min 2** keeps one instance per AZ, so one AZ can fail without an outage.
- **Max 6** caps cost and protects the database: 6 instances × 8 pooled connections = 48, below db.t3.micro's ~60–80 connection limit.
- **50% CPU** leaves headroom for bursts while new instances start. Each instance runs one Node.js worker per vCPU, so CPU% reflects real load.
- **120 s warm-up/grace** fits the golden AMI, which serves traffic about 60 s after launch.

### Task 3: Access the application through the load balancer
Browse to `http://<ALB DNS name>/`. Refresh several times: the **instance ID and AZ** in the top-right pill and the footer change. That is load balancing across two AZs.
- 📸 **E21**: two screenshots showing different instances/AZs, with the ALB DNS name visible in the address bar.
- 📸 **E22**: the **System** page showing *Via load balancer: Yes*, `X-Amzn-Trace-Id`, *AWS Secrets Manager*, *TLS*.
- 📸 **E23**: add a student (success message with the highlighted row); submit invalid data (validation messages); edit; delete (confirmation dialog); search + state filter + sort + page 2; CSV export.
- 📸 **E24**: in Cloud9 (while the temporary `db-sg` rule exists), run the command below to show the table, fields and records:
  ```bash
  mysql -h <RDS endpoint> -u admin -p --ssl -e "DESCRIBE STUDENTS.students; SELECT * FROM STUDENTS.students ORDER BY id DESC LIMIT 10;"
  ```

Then clean up the temporary pieces: **terminate `studentapp-server-v1`** and **`capstone-poc`**, delete `web-test-sg`, and remove the temporary **3306 rule from `poc-sg`**. Keep the Cloud9 → `db-sg` rule until §4.6.

### Task 4: Monitoring dashboard and load testing (Member C)
```bash
bash create-cloudwatch-dashboard.sh          # creates "StudentApp-Operations"
bash script2-loadtest.sh <ALB-DNS-name> /    # about 20 minutes: 3 workload levels
```
During **level 3** (1,000 req/s, 500 users), refresh the console every minute:
- 📸 **E26** CloudWatch dashboard (requests, p50/p90/p99 latency, CPU against the 50% line, in-service instances rising)
- 📸 **E27** ASG → *Activity* (launch events: "...changing the desired capacity from 2 to 3...")
- 📸 **E28** CloudWatch → Alarms (`TargetTracking-…-AlarmHigh` in ALARM)
- 📸 **E25** the summary table printed at the end (`loadtest-*/summary.md`). Paste it into the report.

After the test, wait about 15–20 minutes and capture the **scale-in** activity, back to 2 instances (E27 again).

> **CPU never reaches 50%?** One Cloud9 t3.micro may not generate enough load. Run the script in **two** terminals at once, or *temporarily* set the policy target to **30%** for the demonstration (explain why in the report), then restore 50%.

### 4.5 High-availability test (Member C or A)
```bash
bash ha-failover-test.sh <ALB-DNS-name>
```
It terminates one web server while probing the site every second. It reports how many requests failed, which AZ served them, and how long the ASG took to launch and register a healthy replacement. 📸 **E29** (script result + ASG activity + target group during recovery).

### 4.6 Security tests (Member A)
```bash
bash security-tests.sh <ALB-DNS-name>
```
Run it **once with** the temporary Cloud9 → `db-sg` rule (Cloud9 → RDS shows *ALLOWED*). Then **delete that rule** and run it again: now it is **DENIED**. 📸 **E30** both outputs and the security-group tables.

*Optional hardening (extra marks for least privilege):*
- In `alb-sg`, replace the default *all traffic* outbound rule with **HTTP 80 → `web-sg`** only.
- Remove all outbound rules from `db-sg`.

---

## 5. Evidence checklist (for the report)

| ID | Screenshot | Report section |
|---|---|---|
| E01 | Pricing Calculator estimate + share link | 4.2 Cost estimate |
| E02–E04 | VPC resource map, subnets, route tables | 5.1 Networking |
| E05–E06 | POC instance, original app ("before") | 5.2 Phase 2 |
| E07 | Security group rules | 6.5 Security |
| E08–E09 | RDS summary, connectivity, encryption | 5.3 Database |
| E10 | Cloud9 environment | 5.3 |
| E11 | Secrets Manager secret | 5.3 / 6.5 |
| E12 | App server: IAM role + IMDSv2 | 5.3 |
| E13 | Migration output | 5.3 |
| E14 | App on app server | 5.3 |
| E15–E16 | AMI, launch template | 5.4 |
| E17–E20 | Target group, ALB, ASG, scaling policy | 5.4 |
| E21–E23 | App through ALB (LB proof, System page, CRUD) | 5.5 / 6.1 |
| E24 | Database table, fields, records | 5.5 |
| E25–E28 | Load test results, dashboard, ASG activity, alarms | 6.7 |
| E29 | Failover test | 6.4 |
| E30 | Security tests | 6.5 |
| E31 | GitHub commit history | Appendix / individual evidence |

---

## 6. Clean-up (after grading)

Delete in this order:
1. Auto Scaling group
2. Load balancer, then target group
3. Launch template
4. AMI → *Deregister*, then delete its EBS snapshot
5. RDS instance (no final snapshot) and its subnet group
6. NAT gateway, then release its Elastic IP
7. Cloud9 environment
8. Secrets Manager secret
9. VPC (this removes subnets, route tables and the IGW)

---

## 7. Troubleshooting

### 7.1 Page says "The student database is temporarily unavailable" (HTTP 503)
Connect to the instance and run `sudo journalctl -u studentapp -n 50`. Match the error:

| Log message | Fix |
|---|---|
| `Could not load database settings … AccessDenied / CredentialsProviderError` | The instance has no IAM profile → attach `LabInstanceProfile` (launch template: Advanced details) |
| `… ResourceNotFoundException` | The secret name or region is wrong → it must be `Mydbsecret` in us-east-1 |
| `… connect ETIMEDOUT` (secret) | The private subnet has no route to the NAT gateway, or `web-sg` outbound was removed |
| `Database is not reachable yet (ETIMEDOUT)` | `db-sg` has no inbound 3306 from `web-sg`, or the RDS host in the secret is wrong |
| `ER_ACCESS_DENIED_ERROR` | The `webapp` password differs from the secret → re-run Script-1 or the `ALTER USER` in Script-3. The user host must be `10.0.%` (or your VPC range) |
| `HANDSHAKE_SSL_ERROR` / certificate errors | Very unlikely with RDS. To test, add `"ssl":"false"` to the secret JSON. Restore TLS afterwards |

### 7.2 Load balancer returns 502/503, or targets are *unhealthy*
- The health check path must be `/health` on port 80.
- `web-sg` must allow 80 **from `alb-sg`**.
- On the instance: `curl -i localhost/health` should return 200, and `systemctl status studentapp` should be *active*.

### 7.3 ASG keeps replacing instances
The AMI was created before the app was ready, or the grace period is too short. Re-check `studentapp-server-v1` (if you still have it), re-create the AMI, then create a new launch-template version → ASG → *Instance refresh*.

### 7.4 POC page does not load
Wait 5 minutes. Check `/var/log/cloud-init-output.log`. Use **http://**. `poc-sg` must allow HTTP 80.

### 7.5 Script-3 cannot connect
Check that the temporary rules from the Cloud9 SG exist on **both** `poc-sg` and `db-sg`. Use the POC's **private** IP.

### 7.6 RDS creation fails (lab restrictions)
Keep db.t3.micro, 20 GiB storage, Single-AZ, enhanced monitoring off. Try gp2 if gp3 is rejected.

### 7.7 Updating the application later
Push the change to GitHub → launch a temporary server with the Phase 3 user data → create `studentapp-golden-ami-v2` → new launch-template version → ASG **Start instance refresh** (minimum healthy 100%, so it launches before terminating). The result is a rolling, zero-downtime deployment.
