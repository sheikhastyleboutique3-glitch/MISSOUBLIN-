#!/bin/sh
# Lets the Android apps open the site full screen (no address bar): publishes /.well-known/assetlinks.json
# for the three app ids when ANDROID_CERT_SHA256 is set (the SHA-256 fingerprint(s) of the signing key, comma-separated).
set -eu
out=/usr/share/nginx/html/.well-known/assetlinks.json
rm -f "$out"
[ -n "${ANDROID_CERT_SHA256:-}" ] || exit 0
fps=""
for f in $(echo "$ANDROID_CERT_SHA256" | tr ',' ' '); do
  echo "$f" | grep -Eq '^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$' || { echo "ANDROID_CERT_SHA256: not a SHA-256 fingerprint: $f" >&2; exit 1; }
  fps="$fps${fps:+,}\"$(echo "$f" | tr a-f A-F)\""
done
mkdir -p "$(dirname "$out")"
items=""
for p in shop merchant driver; do
  items="$items${items:+,}{\"relation\":[\"delegate_permission/common.handle_all_urls\"],\"target\":{\"namespace\":\"android_app\",\"package_name\":\"dz.missoublin.$p\",\"sha256_cert_fingerprints\":[$fps]}}"
done
echo "[$items]" > "$out"
echo "assetlinks.json published for 3 Android apps"
