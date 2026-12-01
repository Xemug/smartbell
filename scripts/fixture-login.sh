#!/usr/bin/env bash
# Lets you sign in as the fixture herd's owner (dueno@fixture.smartbell.test / secreto123) on the
# local stack. The Auth emulator forgets its accounts whenever dev.sh restarts, so run this after
# each start, once the herd is seeded.
#
#   scripts/fixture-login.sh [auth-port]
#
# auth-port is the Authentication port dev.sh printed (default 9099). It also unlinks the owner's
# old emulator account in this checkout's database, which would otherwise block the sign-in.
set -euo pipefail

port="${1:-9099}"
email="dueno@fixture.smartbell.test"
password="secreto123"
base="http://127.0.0.1:$port/identitytoolkit.googleapis.com/v1"
root="$(cd "$(dirname "$0")/.." && pwd)"

if ! curl -s -o /dev/null "http://127.0.0.1:$port"; then
  echo "fixture-login: nothing answers on port $port. Use the Authentication port dev.sh printed." >&2
  exit 1
fi

reply="$(curl -s -X POST "$base/accounts:signUp?key=fake" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$email\",\"password\":\"$password\"}")"
id="$(printf '%s' "$reply" | python3 -c 'import sys, json; print(json.load(sys.stdin).get("localId", ""))')"

if [[ -z "$id" ]]; then
  if [[ "$reply" == *EMAIL_EXISTS* ]]; then
    echo "login ready (the account already existed): $email / $password"
    exit 0
  fi
  echo "fixture-login: the emulator refused the account: $reply" >&2
  exit 1
fi

curl -s -o /dev/null -X POST "$base/projects/demo-smartbell/accounts:update" \
  -H 'Authorization: Bearer owner' \
  -H 'Content-Type: application/json' \
  -d "{\"localId\":\"$id\",\"emailVerified\":true}"

# A new emulator account has a new uid; the owner's row may still hold the old one.
(cd "$root" && docker compose exec -T db psql -q -U smartbell -d smartbell \
  -c "update users set firebase_uid = null where email = '$email';") >/dev/null 2>&1 || true

echo "login ready: $email / $password"
