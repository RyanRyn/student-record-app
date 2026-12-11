#!/bin/bash
# =============================================================================
# PHASE 2 - Proof of concept (POC) on ONE Ubuntu EC2 instance
# Web app (ORIGINAL capstone code) + MySQL on the same virtual machine.
#
# Based on the course's UserdataScript-phase-2.sh, with compatibility fixes:
#   * Works on Ubuntu 24.04 (MySQL 8.0) AND Ubuntu 26.04 (MySQL 8.4), where the
#     mysql_native_password plugin is disabled by default and the original
#     "CREATE USER ... IDENTIFIED WITH mysql_native_password" line fails.
#   * Uses IMDS-independent settings (localhost) instead of an IMDSv1 call,
#     which returns 401 when the instance requires IMDSv2.
#   * Runs the app as a systemd service (restarts after a crash or reboot)
#     instead of "npm start &" + /etc/rc.local.
# The JavaScript application code itself is used exactly as provided.
#
# Log: /var/log/cloud-init-output.log   App log: sudo journalctl -u studentapp-poc
# =============================================================================
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

# Optional: URL of 02-sample-data.sql (e.g. the "Raw" GitHub URL) to preload
# fictional student records. Leave empty to start with an empty table.
SAMPLE_DATA_URL=""

apt-get update -y
apt-get install -y nodejs npm unzip wget curl mysql-server

# --- MySQL: listen on the private network and allow the legacy auth plugin ---
cat > /etc/mysql/mysql.conf.d/zz-capstone.cnf <<'EOF'
[mysqld]
bind-address = 0.0.0.0
# MySQL 8.4 disables mysql_native_password by default; older clients (e.g. the
# MariaDB client used by Cloud9 for the Script-3 migration) still need it.
# "loose-" makes MySQL 8.0 ignore the option instead of refusing to start.
loose-mysql-native-password = ON
EOF
systemctl enable mysql
systemctl restart mysql

mysql -u root -e "CREATE USER IF NOT EXISTS 'nodeapp'@'%' IDENTIFIED WITH mysql_native_password BY 'student12'" \
  || mysql -u root -e "CREATE USER IF NOT EXISTS 'nodeapp'@'%' IDENTIFIED BY 'student12'"
# NOTE (POC only): the original script grants ALL privileges. The production
# design on Amazon RDS uses a least-privilege user instead (see 03-rds-post-migration.sql).
mysql -u root -e "GRANT ALL PRIVILEGES ON *.* TO 'nodeapp'@'%'; FLUSH PRIVILEGES;"
mysql -u root -e "CREATE DATABASE IF NOT EXISTS STUDENTS;"
mysql -u root -e "USE STUDENTS; CREATE TABLE IF NOT EXISTS students(
            id INT NOT NULL AUTO_INCREMENT,
            name VARCHAR(255) NOT NULL,
            address VARCHAR(255) NOT NULL,
            city VARCHAR(255) NOT NULL,
            state VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL,
            phone VARCHAR(100) NOT NULL,
            PRIMARY KEY ( id ));"

if [ -n "$SAMPLE_DATA_URL" ]; then
  curl -fsSL "$SAMPLE_DATA_URL" -o /tmp/sample-data.sql && mysql -u root STUDENTS < /tmp/sample-data.sql || echo "Sample data not loaded"
fi

# --- Original application code (unchanged) ---
cd /home/ubuntu
wget -q https://aws-tc-largeobjects.s3.us-west-2.amazonaws.com/CUR-TF-200-ACCAP1-1-91571/1-lab-capstone-project-1/code.zip -O code.zip
unzip -o code.zip -x "resources/codebase_partner/node_modules/*"
cd resources/codebase_partner
npm install aws aws-sdk

# --- Run it as a service on port 80 ---
cat > /etc/systemd/system/studentapp-poc.service <<'EOF'
[Unit]
Description=Capstone POC - original student records app
After=network-online.target mysql.service
Wants=network-online.target

[Service]
WorkingDirectory=/home/ubuntu/resources/codebase_partner
Environment=APP_PORT=80
Environment=APP_DB_HOST=localhost
Environment=APP_DB_USER=nodeapp
Environment=APP_DB_PASSWORD=student12
Environment=APP_DB_NAME=STUDENTS
ExecStart=/usr/bin/env node index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now studentapp-poc

for i in $(seq 1 30); do
  if curl -fs -o /dev/null http://localhost/; then echo "POC web app is up"; break; fi
  sleep 2
done
