#!/bin/bash
# =============================================================================
# FALLBACK for Script-3 - run this ON THE PHASE 2 POC INSTANCE (Ubuntu) if the
# Cloud9 MySQL/MariaDB client cannot log in to RDS (for example the error
# "Authentication plugin 'caching_sha2_password' cannot be loaded").
# Ubuntu's MySQL 8 client supports every RDS authentication method and TLS.
#
# Temporary prerequisite: Database SG inbound 3306 from the POC instance's SG.
# Connect: EC2 > Instances > (POC) > Connect > EC2 Instance Connect, then
#   curl -fsSLO <raw URL of this file> && bash script3b-migrate-from-poc-instance.sh
# =============================================================================
set -euo pipefail
read -rp "RDS endpoint: " RDS_HOST
read -rp "RDS master username [admin]: " RDS_USER; RDS_USER=${RDS_USER:-admin}
read -rsp "RDS master password (hidden): " RDS_PASS; echo
read -rp "Application user name [webapp]: " APP_USER; APP_USER=${APP_USER:-webapp}
read -rsp "Password for ${APP_USER} (same as in Mydbsecret): " APP_PASS; echo

curl -fsSL -o /tmp/rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
CNF=$(mktemp); trap 'rm -f "$CNF"' EXIT
printf '[client]\nuser=%s\npassword="%s"\nssl-mode=VERIFY_IDENTITY\nssl-ca=/tmp/rds-ca.pem\n' "$RDS_USER" "${RDS_PASS//\"/\\\"}" > "$CNF"

sudo mysqldump --single-transaction --no-tablespaces --databases STUDENTS > /tmp/data.sql
echo "Exported $(sudo mysql -N -e 'SELECT COUNT(*) FROM STUDENTS.students') rows"
mysql --defaults-extra-file="$CNF" -h "$RDS_HOST" < /tmp/data.sql
ESC=${APP_PASS//\'/\'\'}
mysql --defaults-extra-file="$CNF" -h "$RDS_HOST" <<SQL
CREATE USER IF NOT EXISTS '${APP_USER}'@'10.0.%' IDENTIFIED BY '${ESC}';
ALTER USER '${APP_USER}'@'10.0.%' IDENTIFIED BY '${ESC}';
GRANT SELECT, INSERT, UPDATE, DELETE ON STUDENTS.* TO '${APP_USER}'@'10.0.%';
FLUSH PRIVILEGES;
SQL
mysql --defaults-extra-file="$CNF" -h "$RDS_HOST" STUDENTS -e \
  "ALTER TABLE students ADD INDEX idx_students_state (state), ADD INDEX idx_students_email (email);" 2>/dev/null || true
mysql --defaults-extra-file="$CNF" -h "$RDS_HOST" -t -e "
  SELECT COUNT(*) AS rows_in_rds FROM STUDENTS.students;
  SHOW GRANTS FOR '${APP_USER}'@'10.0.%';
  SHOW SESSION STATUS LIKE 'Ssl_cipher';"
rm -f /tmp/data.sql
echo "Migration complete. Remove the temporary POC -> DB security group rule."
