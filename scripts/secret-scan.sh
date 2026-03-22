#!/usr/bin/env bash
set -euo pipefail

PATTERN='AIza[0-9A-Za-z_-]{35}|-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----|"private_key"\s*:\s*"|client_secret|x-api-key|Bearer[[:space:]]+[A-Za-z0-9._-]{20,}'

if git grep -nIE "${PATTERN}" -- . \
  ':(exclude).env.example' \
  ':(exclude)scripts/secret-scan.sh' \
  ':(exclude)package-lock.json'; then
  echo "❌ Potential secret detected. Remove secrets from tracked files."
  exit 1
fi

echo "✅ Secret scan passed."
