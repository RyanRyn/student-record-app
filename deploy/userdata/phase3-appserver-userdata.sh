#!/bin/bash
# =============================================================================
# PHASE 3/4 - Web/application server for the ENHANCED Student Records app (v2)
#
#  * Installs Node.js 22 LTS (Node 18 shipped by Ubuntu 24.04 is end-of-life)
#  * Downloads the application from your GitHub repository (or S3)
#  * Installs exact dependency versions (npm ci, package-lock.json)
#  * Runs it as a hardened systemd service on port 80 under a dedicated,
#    unprivileged user, with one worker per vCPU
#  * Database credentials are NOT here: the app reads the "Mydbsecret" secret
#    from AWS Secrets Manager using the instance profile (LabInstanceProfile).
#
# This instance is later turned into the "golden AMI" used by the Auto Scaling
# group's launch template, so new instances boot ready to serve in ~1 minute.
#
# Log: /var/log/cloud-init-output.log   App log: sudo journalctl -u studentapp -f
# =============================================================================
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

# ------------------------- EDIT BEFORE LAUNCHING -----------------------------
# Option A (recommended): your public GitHub repository's ZIP download URL
APP_ZIP_URL="https://github.com/YOUR-GITHUB-USERNAME/student-records-app/archive/refs/heads/main.zip"
# Option B: an S3 object, e.g. s3://my-capstone-bucket/student-records-app.zip
# (leave empty to use option A; LabRole must be allowed to read the bucket)
APP_S3_URI=""
AWS_REGION="us-east-1"
SECRET_NAME="Mydbsecret"
# -----------------------------------------------------------------------------

APP_DIR=/opt/studentapp
apt-get update -y
apt-get install -y ca-certificates curl unzip mysql-client

# --- Node.js 22 LTS ----------------------------------------------------------
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ "$(node_major)" -lt 20 ]; then
  if curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh && bash /tmp/nodesource_setup.sh; then
    apt-get install -y nodejs
  else
    echo "NodeSource unavailable - installing the official Node.js 22 binaries from nodejs.org"
    case "$(dpkg --print-architecture)" in arm64) NARCH=arm64 ;; *) NARCH=x64 ;; esac
    TARBALL=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk '{print $2}' | grep "linux-${NARCH}.tar.xz$")
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/${TARBALL}" -o /tmp/node.tar.xz
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
    hash -r
  fi
fi
if [ "$(node_major)" -lt 20 ]; then
  echo "ERROR: Node.js 20+ is required but could not be installed." >&2
  exit 1
fi
NODE_BIN=$(command -v node)
node --version && npm --version

# --- Application code --------------------------------------------------------
rm -rf /tmp/appsrc && mkdir -p /tmp/appsrc
if [ -n "$APP_S3_URI" ]; then
  command -v aws >/dev/null || snap install aws-cli --classic
  /snap/bin/aws s3 cp "$APP_S3_URI" /tmp/appsrc/app.zip --region "$AWS_REGION" || aws s3 cp "$APP_S3_URI" /tmp/appsrc/app.zip --region "$AWS_REGION"
else
  curl -fsSL "$APP_ZIP_URL" -o /tmp/appsrc/app.zip
fi
unzip -q /tmp/appsrc/app.zip -d /tmp/appsrc
SRC=$(dirname "$(find /tmp/appsrc -maxdepth 4 -path '*/app/server.js' | head -1)")
test -f "$SRC/package.json"

id studentapp >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin studentapp
mkdir -p "$APP_DIR"
rm -rf "$APP_DIR/app"
cp -r "$SRC" "$APP_DIR/app"
cd "$APP_DIR/app"
npm ci --omit=dev --no-audit --no-fund
chown -R root:studentapp "$APP_DIR"
chmod -R o-rwx "$APP_DIR"

# --- systemd service -----------------------------------------------------------
cat > /etc/systemd/system/studentapp.service <<EOF
[Unit]
Description=Example University Student Records web application
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=studentapp
Group=studentapp
WorkingDirectory=$APP_DIR/app
Environment=NODE_ENV=production
Environment=APP_PORT=80
Environment=AWS_REGION=$AWS_REGION
Environment=APP_DB_SECRET_NAME=$SECRET_NAME
ExecStart=$NODE_BIN server.js
Restart=always
RestartSec=3
# Bind to port 80 without running as root (least privilege)
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now studentapp

# --- Wait until the app answers its health check -----------------------------
for i in $(seq 1 45); do
  if curl -fs http://localhost/health; then echo; echo "Student Records app is up"; break; fi
  sleep 2
done
systemctl --no-pager status studentapp || true
