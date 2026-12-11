#!/bin/bash
# =============================================================================
# Script-1 (improved): store the database connection details in AWS Secrets
# Manager as the secret "Mydbsecret". The web application reads this secret at
# start-up using the EC2 instance profile, so no credentials live in the code.
#
# Improvements over the course's one-line command:
#   * the password is typed at a hidden prompt, so it is NOT saved in the shell
#     history and does not appear on screen;
#   * the JSON is generated safely (quotes or backslashes in a password work);
#   * running it again updates the secret instead of failing.
#
# Store the LEAST-PRIVILEGE application user (default "webapp", created by
# ../database/03-rds-post-migration.sql), not the RDS master user.
#
# Usage (Cloud9):  bash script1-create-secret.sh
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ./config.env

read -rp "RDS endpoint (e.g. studentapp-db.xxxxxxxx.us-east-1.rds.amazonaws.com): " DB_HOST
read -rp "Application database user [webapp]: " DB_USER
DB_USER=${DB_USER:-webapp}
read -rsp "Password for ${DB_USER} (hidden): " DB_PASS; echo
read -rsp "Confirm password: " DB_PASS2; echo
[ "$DB_PASS" = "$DB_PASS2" ] || { echo "Passwords do not match." >&2; exit 1; }
read -rp "Database name [STUDENTS]: " DB_NAME
DB_NAME=${DB_NAME:-STUDENTS}

# Build the JSON with Python (values passed through the environment, not argv)
SECRET_JSON=$(DB_HOST="$DB_HOST" DB_USER="$DB_USER" DB_PASS="$DB_PASS" DB_NAME="$DB_NAME" python3 -c '
import json, os
print(json.dumps({"user": os.environ["DB_USER"], "password": os.environ["DB_PASS"],
                  "host": os.environ["DB_HOST"], "db": os.environ["DB_NAME"]}))')

if aws secretsmanager describe-secret --secret-id "$SECRET_NAME" >/dev/null 2>&1; then
  echo "Secret $SECRET_NAME exists - storing a new version."
  aws secretsmanager put-secret-value --secret-id "$SECRET_NAME" --secret-string "$SECRET_JSON" >/dev/null
else
  aws secretsmanager create-secret --name "$SECRET_NAME" \
    --description "Database secret for web app" \
    --secret-string "$SECRET_JSON" >/dev/null
fi
unset DB_PASS DB_PASS2 SECRET_JSON

echo "Done. Secret metadata (the value itself is never printed):"
aws secretsmanager describe-secret --secret-id "$SECRET_NAME" \
  --query '{Name:Name,ARN:ARN,LastChanged:LastChangedDate}' --output table
