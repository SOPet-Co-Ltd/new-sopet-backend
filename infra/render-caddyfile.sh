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
CADDY_ALLOW_HTTP_PROXY="${CADDY_ALLOW_HTTP_PROXY:-true}"
CADDY_MAX_BODY_SIZE="${CADDY_MAX_BODY_SIZE:-11MB}"

{
  cat <<EOF
{
	email ${CADDY_ADMIN_EMAIL}
	servers {
		timeouts {
			read_body 30s
			read_header 5s
			write 30s
			idle 60s
		}
	}
}

EOF
  printf '%s {\n' "$CADDY_HOSTNAME"
  if [ "$CADDY_TLS_ENABLED" = "true" ]; then
    printf '\ttls %s %s\n' "$CADDY_TLS_CERT" "$CADDY_TLS_KEY"
  fi
  cat <<EOF
	encode gzip

	request_body {
		max_size ${CADDY_MAX_BODY_SIZE}
	}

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
  if [ "$CADDY_ALLOW_HTTP_PROXY" = "true" ]; then
    cat <<EOF
# Plain HTTP on :80 — Cloudflare Full SSL still uses :443 with the origin cert.
# Set CADDY_ALLOW_HTTP_PROXY=false once all callers use HTTPS to redirect :80 -> :443.
:80 {
	encode gzip

	request_body {
		max_size ${CADDY_MAX_BODY_SIZE}
	}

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
  else
    cat <<EOF
:80 {
	redir https://${CADDY_HOSTNAME}{uri} permanent
}
EOF
  fi
} >"$OUTPUT"

echo "Wrote $OUTPUT for host ${CADDY_HOSTNAME} → 127.0.0.1:${API_PORT}"
