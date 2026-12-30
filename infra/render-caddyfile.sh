#!/usr/bin/env bash
# Render infra/ec2/Caddyfile from GitHub Environment variables.
set -euo pipefail

OUTPUT="${1:-.caddy.deploy}"

: "${CADDY_HOSTNAME:?CADDY_HOSTNAME is required (e.g. api-new-uat.sopet.org)}"

CADDY_ADMIN_EMAIL="${CADDY_ADMIN_EMAIL:-admin@sopet.org}"
API_PORT="${PORT:-3002}"
CADDY_TLS_CERT="${CADDY_TLS_CERT:-/certs/origin.pem}"
CADDY_TLS_KEY="${CADDY_TLS_KEY:-/certs/origin-key.pem}"
CADDY_TLS_ENABLED="${CADDY_TLS_ENABLED:-true}"

{
  printf '{\n\temail %s\n}\n\n' "$CADDY_ADMIN_EMAIL"
  printf '%s {\n' "$CADDY_HOSTNAME"
  if [ "$CADDY_TLS_ENABLED" = "true" ]; then
    printf '\ttls %s %s\n' "$CADDY_TLS_CERT" "$CADDY_TLS_KEY"
  fi
  cat <<EOF
	encode gzip

	log {
		output file /var/log/caddy/access.log {
			roll_size 20mb
			roll_keep 3
			roll_keep_for 72h
		}
		format filter {
			wrap json
			fields {
				request>headers>Authorization delete
				request>headers>Cookie delete
				request>headers>X-Sopet-Ssr-Bypass delete
				resp_headers>Set-Cookie delete
			}
		}
	}

	reverse_proxy 127.0.0.1:${API_PORT}
}

# Plain HTTP on :80 — Cloudflare Full SSL still uses :443 with the origin cert.
# Vercel SSR/BFF may call the EC2 public IP on :80 to avoid Cloudflare bot challenges
# that return HTML challenge pages (which break GraphQL JSON parsing).
:80 {
	encode gzip

	log {
		output file /var/log/caddy/access.log {
			roll_size 20mb
			roll_keep 3
			roll_keep_for 72h
		}
		format filter {
			wrap json
			fields {
				request>headers>Authorization delete
				request>headers>Cookie delete
				request>headers>X-Sopet-Ssr-Bypass delete
				resp_headers>Set-Cookie delete
			}
		}
	}

	reverse_proxy 127.0.0.1:${API_PORT}
}
EOF
} >"$OUTPUT"

echo "Wrote $OUTPUT for host ${CADDY_HOSTNAME} → 127.0.0.1:${API_PORT}"
