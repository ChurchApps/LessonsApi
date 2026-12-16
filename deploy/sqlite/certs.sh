#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$1"
for name in client server; do
  test ! -e "$name.key"
  openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 365 -nodes \
    -subj "/CN=lessons-$name" -addext "subjectAltName=DNS:lessons.internal" \
    -keyout "$name.key" -out "$name.pem" 2>/dev/null
done
