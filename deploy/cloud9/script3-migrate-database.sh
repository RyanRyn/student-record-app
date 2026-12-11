#!/bin/bash
# =============================================================================
# Script-3 (improved): migrate the STUDENTS database from the Phase 2 POC
# instance (MySQL on EC2) to Amazon RDS for MySQL, then create the
# least-privilege application user and indexes.
#
# Prerequisites (temporary security-group rules, remove them afterwards):
#   * POC instance SG : inbound MySQL/Aurora 3306 from the Cloud9 SG
#   * Database SG     : inbound MySQL/Aurora 3306 from the Cloud9 SG
#
# Usage (Cloud9):  bash script3-migrate-database.sh
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ./config.env

if ! command -v mysqldump >/dev/null; then
  echo "Installing a MySQL-compatible client..."
  sudo dnf install -y mariadb105 2>/dev/null || sudo yum install -y mariadb 2>/dev/null || sudo apt-get install -y mysql-client
fi

# Encrypt the connection to RDS (and verify the server if the CA bundle downloads)
CA=rds-global-bundle.pem
curl -fsSL -o "$CA" https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem || rm -f "$CA"
if mysql --version | grep -qi mariadb; then
  TLS_OPTS=(--ssl); [ -f "$CA" ] && TLS_OPTS=(--ssl --ssl-ca="$CA" --ssl-verify-server-cert)
else
  TLS_OPTS=(--ssl-mode=REQUIRED); [ -f "$CA" ] && TLS_OPTS=(--ssl-mode=VERIFY_IDENTITY --ssl-ca="$CA")
fi

read -rp "Private IPv4 address of the Phase 2 POC instance: " POC_IP
DEFAULT_RDS=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
  --query 'DBInstances[0].Endpoint.Address' --output text 2>/dev/null || true)
read -rp "RDS endpoint [${DEFAULT_RDS:-none found}]: " RDS_HOST
RDS_HOST=${RDS_HOST:-$DEFAULT_RDS}
read -rp "RDS master username [admin]: " RDS_USER
RDS_USER=${RDS_USER:-admin}
read -rsp "RDS master password (hidden): " RDS_PASS; echo

# Pass passwords through option files, not the command line
MYCNF_POC=$(mktemp); MYCNF_RDS=$(mktemp)
trap 'rm -f "$MYCNF_POC" "$MYCNF_RDS"' EXIT
printf '[client]\nuser=nodeapp\npassword=student12\n' > "$MYCNF_POC"
printf '[client]\nuser=%s\npassword="%s"\n' "$RDS_USER" "${RDS_PASS//\"/\\\"}" > "$MYCNF_RDS"

echo; echo "== 1/4 Exporting STUDENTS from the POC instance ($POC_IP)..."
mysqldump --defaults-extra-file="$MYCNF_POC" -h "$POC_IP" \
  --single-transaction --no-tablespaces --databases STUDENTS > data.sql
SRC_ROWS=$(mysql --defaults-extra-file="$MYCNF_POC" -h "$POC_IP" -N -e "SELECT COUNT(*) FROM STUDENTS.students")
echo "   exported data.sql ($(wc -c < data.sql) bytes, $SRC_ROWS rows)"

echo "== 2/4 Importing into Amazon RDS ($RDS_HOST) over TLS..."
mysql --defaults-extra-file="$MYCNF_RDS" "${TLS_OPTS[@]}" -h "$RDS_HOST" < data.sql
DST_ROWS=$(mysql --defaults-extra-file="$MYCNF_RDS" "${TLS_OPTS[@]}" -h "$RDS_HOST" -N -e "SELECT COUNT(*) FROM STUDENTS.students")
echo "   rows in RDS: $DST_ROWS (source: $SRC_ROWS)"
[ "$SRC_ROWS" = "$DST_ROWS" ] && echo "   ROW COUNTS MATCH" || echo "   WARNING: row counts differ"

echo "== 3/4 Creating the least-privilege application user and indexes..."
read -rp "Application user name [webapp]: " APP_USER
APP_USER=${APP_USER:-webapp}
read -rsp "Password for ${APP_USER} (use the SAME one you put in Mydbsecret): " APP_PASS; echo
ESC_PASS=${APP_PASS//\'/\'\'}
mysql --defaults-extra-file="$MYCNF_RDS" "${TLS_OPTS[@]}" -h "$RDS_HOST" <<SQL
CREATE USER IF NOT EXISTS '${APP_USER}'@'10.0.%' IDENTIFIED BY '${ESC_PASS}';
ALTER USER '${APP_USER}'@'10.0.%' IDENTIFIED BY '${ESC_PASS}';
GRANT SELECT, INSERT, UPDATE, DELETE ON STUDENTS.* TO '${APP_USER}'@'10.0.%';
FLUSH PRIVILEGES;
SQL
mysql --defaults-extra-file="$MYCNF_RDS" "${TLS_OPTS[@]}" -h "$RDS_HOST" STUDENTS -e \
  "ALTER TABLE students ADD INDEX idx_students_state (state), ADD INDEX idx_students_email (email);" 2>/dev/null \
  && echo "   indexes created" || echo "   indexes already exist"
unset RDS_PASS APP_PASS ESC_PASS

echo "== 4/4 Verification (take a screenshot of this output)"
mysql --defaults-extra-file="$MYCNF_RDS" "${TLS_OPTS[@]}" -h "$RDS_HOST" -t -e "
  SHOW GRANTS FOR '${APP_USER}'@'10.0.%';
  SELECT COUNT(*) AS total_students FROM STUDENTS.students;
  DESCRIBE STUDENTS.students;
  SELECT id, name, city, state, email FROM STUDENTS.students ORDER BY id LIMIT 5;
  SHOW SESSION STATUS LIKE 'Ssl_cipher';"
echo
echo "NEXT: remove the temporary 3306 rule from the POC security group once you"
echo "      no longer need the POC (keep the Cloud9 -> DB rule until you have run"
echo "      security-tests.sh, then remove it and run the test again)."
