#!/usr/bin/env bash
# Runs on EC2 (installed to /opt/sopet/deploy.sh by bootstrap.sh).
set -euo pipefail

IMAGE_URI="${IMAGE_URI:?IMAGE_URI is required}"
ENV_FILE="${ENV_FILE:-/opt/sopet/.env}"
CONTAINER_NAME="${CONTAINER_NAME:-sopet-api}"
PORT="${PORT:-3002}"
DOCKER_MEMORY_LIMIT="${DOCKER_MEMORY_LIMIT:-1024m}"
DOCKER_MEMORY_SWAP="${DOCKER_MEMORY_SWAP:-1792m}"

echo "=== deploy.sh: start ==="

# SSM Default Host Management may inject AWS_SHARED_CREDENTIALS_FILE pointing at
# AWSSystemsManagerDefaultEC2InstanceManagementRole (often lacks ECR). Prefer the
# EC2 instance profile via IMDS for aws/ecr calls.
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN \
  AWS_PROFILE AWS_DEFAULT_PROFILE AWS_SHARED_CREDENTIALS_FILE || true

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing env file: $ENV_FILE" >&2
  exit 1
fi

PORT="$(grep -E '^PORT=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
PORT="${PORT:-3002}"

ECR_REGISTRY="${IMAGE_URI%%/*}"
AWS_REGION_FROM_IMAGE=$(echo "$ECR_REGISTRY" | sed -n 's/.*\.ecr\.\([^.]*\)\.amazonaws\.com/\1/p')
if [ -n "$AWS_REGION_FROM_IMAGE" ]; then
  AWS_REGION="$AWS_REGION_FROM_IMAGE"
elif [ -z "${AWS_REGION:-}" ]; then
  TOKEN=$(curl -fsS --max-time 2 -X PUT "http://169.254.169.254/latest/api/token" \
    -H "X-aws-ec2-metadata-token-ttl-seconds: 21600" 2>/dev/null || true)
  if [ -n "$TOKEN" ]; then
    AWS_REGION=$(curl -fsS --max-time 2 \
      -H "X-aws-ec2-metadata-token: $TOKEN" \
      "http://169.254.169.254/latest/meta-data/placement/region" 2>/dev/null || true)
  else
    AWS_REGION=$(curl -fsS --max-time 2 \
      "http://169.254.169.254/latest/meta-data/placement/region" 2>/dev/null || true)
  fi
fi
AWS_REGION="${AWS_REGION:-ap-southeast-7}"

if docker image inspect "$IMAGE_URI" >/dev/null 2>&1; then
  echo "Using local image $IMAGE_URI"
else
  echo "Logging in to ECR registry $ECR_REGISTRY (region $AWS_REGION)"
  ECR_PASSWORD=$(aws ecr get-login-password --region "$AWS_REGION")
  if [ -z "$ECR_PASSWORD" ]; then
    echo "aws ecr get-login-password returned empty — check EC2 instance IAM role (ecr:GetAuthorizationToken)" >&2
    exit 1
  fi
  printf '%s' "$ECR_PASSWORD" | docker login --username AWS --password-stdin "$ECR_REGISTRY"
  echo "Pulling $IMAGE_URI"
  docker pull --quiet "$IMAGE_URI"
fi

echo "Restarting container $CONTAINER_NAME"
docker stop "$CONTAINER_NAME" 2>/dev/null || true
docker rm "$CONTAINER_NAME" 2>/dev/null || true

if ! docker run -d \
  --name "$CONTAINER_NAME" \
  --restart unless-stopped \
  --memory "$DOCKER_MEMORY_LIMIT" \
  --memory-swap "$DOCKER_MEMORY_SWAP" \
  --log-opt max-size=20m \
  --log-opt max-file=3 \
  --env-file "$ENV_FILE" \
  -p "127.0.0.1:${PORT}:${PORT}" \
  "$IMAGE_URI"; then
  echo "ERROR: docker run failed" >&2
  exit 1
fi

echo "Waiting for container to stay up..."
for _ in 1 2 3 4 5 6; do
  if docker ps --filter "name=$CONTAINER_NAME" --filter "status=running" -q | grep -q .; then
    break
  fi
  sleep 5
done

if ! docker ps --filter "name=$CONTAINER_NAME" --filter "status=running" -q | grep -q .; then
  echo "ERROR: container $CONTAINER_NAME is not running. Logs:" >&2
  docker logs "$CONTAINER_NAME" --tail 100 2>&1 || true
  exit 1
fi

echo "Waiting for /health (Postgres ping)..."
health_ok=0
for _ in $(seq 1 24); do
  if curl -fsS --max-time 5 "http://127.0.0.1:${PORT}/health" -o /dev/null; then
    health_ok=1
    break
  fi
  sleep 5
done

if [ "$health_ok" != 1 ]; then
  echo "ERROR: /health failed after ~120s. Container logs:" >&2
  docker logs "$CONTAINER_NAME" --tail 150 2>&1 || true
  exit 1
fi

BFF_SIGNING_SECRET="$(grep -E '^BFF_SIGNING_SECRET=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
BFF_SIGNING_HEADERS=()
if [ -n "$BFF_SIGNING_SECRET" ]; then
  ts="$(date +%s)"
  nonce="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || openssl rand -hex 16)"
  sig="$(printf '%s.%s.POST./graphql' "$ts" "$nonce" | openssl dgst -sha256 -hmac "$BFF_SIGNING_SECRET" -hex | awk '{print $NF}')"
  BFF_SIGNING_HEADERS=(
    -H "x-sopet-ts: ${ts}"
    -H "x-sopet-nonce: ${nonce}"
    -H "x-sopet-sig: ${sig}"
  )
fi

if ! curl -fsS --max-time 15 "http://127.0.0.1:${PORT}/graphql" -o /dev/null \
  -H 'content-type: application/json' \
  "${BFF_SIGNING_HEADERS[@]}" \
  --data '{"query":"{ __typename }"}'; then
  echo "ERROR: GraphQL health check failed. Container logs:" >&2
  docker logs "$CONTAINER_NAME" --tail 150 2>&1 || true
  exit 1
fi

# After the new container is confirmed running, drop unused tags + build cache.
# Keeps only images still referenced by a container (the one we just started).
echo "Cleaning unused Docker images and build cache..."
docker image prune -af >/dev/null 2>&1 || true
docker builder prune -af >/dev/null 2>&1 || true
echo "Disk after cleanup: $(df -h / | awk 'NR==2{print $3" used / "$4" free ("$5")"}')"

docker ps --filter "name=$CONTAINER_NAME"
echo "=== deploy.sh: done ($IMAGE_URI) ==="
