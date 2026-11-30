#!/bin/sh
set -eu

SUPERVISORD_TEMPLATE=/etc/supervisord.conf.template
SUPERVISORD_CONF=/etc/supervisord.conf

if [ -n "${DOMAIN_NAME:-}" ] && [ -n "${DUCKDNS_TOKEN:-}" ]; then
  cp "$SUPERVISORD_TEMPLATE" "$SUPERVISORD_CONF"

  # With ACME_EMAIL, the certificate accounts carry it, and ZeroSSL (which
  # needs one) becomes a second issuer, for when Let's Encrypt refuses (for
  # example its weekly limit).
  ACME_EMAIL_FILE=/etc/caddy/acme-email.caddy
  ZEROSSL_ISSUER=/etc/caddy/zerossl.caddy
  if [ -n "${ACME_EMAIL:-}" ]; then
    echo 'email {$ACME_EMAIL}' > "$ACME_EMAIL_FILE"
    cat > "$ZEROSSL_ISSUER" <<'CADDY'
issuer acme {
	dir https://acme.zerossl.com/v2/DV90
	email {$ACME_EMAIL}
	dns duckdns {env.DUCKDNS_TOKEN}
	propagation_timeout -1
}
CADDY
  else
    rm -f "$ACME_EMAIL_FILE" "$ZEROSSL_ISSUER"
  fi
else
  awk 'BEGIN{skip=0}
       /^\[program:caddy\]/{skip=1; next}
       /^\[program:/{if(skip==1){skip=0}}
       {if(skip==0) print $0}' "$SUPERVISORD_TEMPLATE" > "$SUPERVISORD_CONF"
fi

exec /usr/bin/supervisord -c "$SUPERVISORD_CONF"
