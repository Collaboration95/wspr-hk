#!/usr/bin/env bash
# Idempotent deploy / redeploy script for Sollu on AWS Lightsail (ap-south-1) + CloudFront HTTPS.
# Usage:
#   ./deploy/lightsail.sh [--env-file .env] [--clear-env] [--profile aisgp-admin] [--region ap-south-1]
#
# Never prints environment variable values or SSH key material.

set -euo pipefail

PROFILE="${AWS_PROFILE:-aisgp-admin}"
REGION="${AWS_REGION:-ap-south-1}"
INSTANCE="${SOLLU_INSTANCE:-sollu}"
STATIC_IP_NAME="${SOLLU_STATIC_IP:-sollu-ip}"
DISTRIBUTION_ID="${SOLLU_CF_DISTRIBUTION_ID:-E318Z7P3EKHO99}"
ENV_FILE=""
CLEAR_ENV=0

usage() {
  cat <<'EOF'
Usage: ./deploy/lightsail.sh [options]

Options:
  --env-file <path>        Upload KEY=VALUE env vars for the container (never printed)
  --clear-env              Clear all container env vars (boot with no keys)
  --profile <name>         AWS CLI profile (default: aisgp-admin)
  --region <region>        AWS Lightsail region (default: ap-south-1)
  --instance <name>        Lightsail instance name (default: sollu)
  --distribution-id <id>   CloudFront distribution ID (default: E318Z7P3EKHO99)
  -h, --help               Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      [[ $# -ge 2 ]] || { echo "Error: --env-file requires a path" >&2; exit 2; }
      ENV_FILE="$2"
      shift 2
      ;;
    --clear-env)
      CLEAR_ENV=1
      shift
      ;;
    --profile)
      [[ $# -ge 2 ]] || { echo "Error: --profile requires a value" >&2; exit 2; }
      PROFILE="$2"
      shift 2
      ;;
    --region)
      [[ $# -ge 2 ]] || { echo "Error: --region requires a value" >&2; exit 2; }
      REGION="$2"
      shift 2
      ;;
    --instance)
      [[ $# -ge 2 ]] || { echo "Error: --instance requires a value" >&2; exit 2; }
      INSTANCE="$2"
      shift 2
      ;;
    --distribution-id)
      [[ $# -ge 2 ]] || { echo "Error: --distribution-id requires a value" >&2; exit 2; }
      DISTRIBUTION_ID="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -n "$ENV_FILE" && "$CLEAR_ENV" -eq 1 ]]; then
  echo "Error: cannot combine --env-file and --clear-env" >&2
  exit 2
fi

if [[ -n "$ENV_FILE" && ! -f "$ENV_FILE" ]]; then
  echo "Error: env file not found: $ENV_FILE" >&2
  exit 2
fi

for cmd in aws ssh tar python3 curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Error: required command not found: $cmd" >&2; exit 1; }
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

TMPDIR_DEPLOY="$(mktemp -d)"
chmod 700 "$TMPDIR_DEPLOY"
trap 'rm -rf "$TMPDIR_DEPLOY"' EXIT

echo "[1/5] Fetching ephemeral Lightsail SSH credentials for ${INSTANCE} (${REGION}, profile=${PROFILE})..."
ACCESS_JSON="$TMPDIR_DEPLOY/access.json"
umask 077
aws lightsail get-instance-access-details \
  --instance-name "$INSTANCE" \
  --protocol ssh \
  --region "$REGION" \
  --profile "$PROFILE" \
  --output json > "$ACCESS_JSON"

python3 - "$ACCESS_JSON" "$TMPDIR_DEPLOY" <<'PY'
import json, os, sys
data = json.load(open(sys.argv[1]))["accessDetails"]
out = sys.argv[2]
with open(os.path.join(out, "key"), "w") as f:
    f.write(data["privateKey"])
os.chmod(os.path.join(out, "key"), 0o600)
with open(os.path.join(out, "key-cert.pub"), "w") as f:
    f.write(data["certKey"])
os.chmod(os.path.join(out, "key-cert.pub"), 0o600)
with open(os.path.join(out, "target.txt"), "w") as f:
    f.write(f'{data["username"]}@{data["ipAddress"]}\n')
PY

SSH_TARGET="$(cat "$TMPDIR_DEPLOY/target.txt")"
SSH_OPTS=(
  -o BatchMode=yes
  -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
  -o ConnectTimeout=15
  -o ServerAliveInterval=15
  -o LogLevel=ERROR
  -i "$TMPDIR_DEPLOY/key"
  -o "CertificateFile=$TMPDIR_DEPLOY/key-cert.pub"
)

echo "[2/5] Syncing checkout to ${INSTANCE} (/opt/sollu/src)..."
ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'mkdir -p /opt/sollu/src /opt/sollu/env && chmod 700 /opt/sollu/env && rm -rf /opt/sollu/src/* /opt/sollu/src/.[!.]* /opt/sollu/src/..?* 2>/dev/null || true'

# Copy current checkout while excluding local secrets, git metadata, and build artifacts.
COPYFILE_DISABLE=1 tar \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='hack' \
  --exclude='.env' \
  --exclude='.env.*' \
  --exclude='*.pem' \
  --exclude='.DS_Store' \
  -czf - . | ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'tar -xzf - -C /opt/sollu/src'

echo "[3/5] Configuring container environment..."
if [[ -n "$ENV_FILE" ]]; then
  # Parse KEY=VALUE safely (stripping optional surrounding quotes) without printing any values.
  KEY_COUNT="$(python3 - "$ENV_FILE" <<'PY' | ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'umask 077 && cat > /opt/sollu/env/sollu.env && wc -l < /opt/sollu/env/sollu.env'
import sys
path = sys.argv[1]
for raw in open(path, "r", encoding="utf-8"):
    line = raw.strip()
    if not line or line.startswith("#"):
        continue
    if line.startswith("export "):
        line = line[7:].strip()
    if "=" not in line:
        continue
    k, v = line.split("=", 1)
    k = k.strip()
    v = v.strip()
    if not k:
        continue
    if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
        v = v[1:-1]
    # Docker --env-file does not allow embedded newlines; single-line values only.
    if "\n" in v or "\r" in v:
        continue
    sys.stdout.write(f"{k}={v}\n")
PY
)"
  echo "      Updated /opt/sollu/env/sollu.env (${KEY_COUNT// /} variables loaded; values hidden)."
elif [[ "$CLEAR_ENV" -eq 1 ]]; then
  ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'umask 077 && : > /opt/sollu/env/sollu.env'
  echo "      Cleared /opt/sollu/env/sollu.env (no API keys)."
else
  ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'umask 077 && [ -f /opt/sollu/env/sollu.env ] || : > /opt/sollu/env/sollu.env'
  echo "      Preserved existing server env (pass --env-file <path> to update or --clear-env to wipe)."
fi

echo "[4/5] Building linux/amd64 Docker image and restarting sollu container..."
ssh "${SSH_OPTS[@]}" "$SSH_TARGET" 'bash -s' <<'REMOTE'
set -euo pipefail
cd /opt/sollu/src
docker build --platform linux/amd64 -t sollu:latest .
docker rm -f sollu >/dev/null 2>&1 || true
docker run -d \
  --name sollu \
  --restart unless-stopped \
  -p 80:3000 \
  --env-file /opt/sollu/env/sollu.env \
  sollu:latest >/dev/null

for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:80/api/health >/dev/null 2>&1; then
    echo "      Origin health check passed: $(curl -fsS http://127.0.0.1:80/api/health)"
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "Error: container failed health check on port 80" >&2
    docker logs --tail 50 sollu >&2 || true
    exit 1
  fi
  sleep 1
done

docker image prune -f >/dev/null 2>&1 || true
REMOTE

echo "[5/5] Resolving stable public HTTPS URL..."
CF_DOMAIN="$(aws cloudfront get-distribution \
  --id "$DISTRIBUTION_ID" \
  --profile "$PROFILE" \
  --query 'Distribution.DomainName' \
  --output text)"
PUBLIC_URL="https://${CF_DOMAIN}"

echo ""
echo "Deployed Sollu successfully."
echo "Public HTTPS URL: ${PUBLIC_URL}"
