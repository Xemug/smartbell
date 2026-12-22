#!/usr/bin/env bash
# Lets you sign in as the fixture herd's owner (dueno@fixture.smartbell.test / secreto123) on the
# local stack. The Auth emulator forgets its accounts whenever dev.sh restarts, so run this after
# each start, once the herd is seeded. `dev.sh --fixture` does both for you.
#
#   scripts/fixture-login.sh [auth-port]
#
# auth-port is the Authentication port dev.sh printed (default 9099). It also unlinks the owner's
# old emulator account in the database, which would otherwise block the sign-in: the one in
# DATABASE_URL when that's set, else this checkout's docker compose Postgres. Like dev.sh, it ignores
# a DATABASE_URL left over from another checkout (unless SKIP_DOCKER=1).
set -euo pipefail

port="${1:-9099}"
email="dueno@fixture.smartbell.test"
password="secreto123"
base="http://127.0.0.1:$port/identitytoolkit.googleapis.com/v1"
root="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=dev-checks.sh
source "$root/scripts/dev-checks.sh"

if ! curl -s -o /dev/null "http://127.0.0.1:$port"; then
  echo "fixture-login: nothing answers on port $port. Use the Authentication port dev.sh printed." >&2
  exit 1
fi

reply="$(curl -sS -X POST "$base/accounts:signUp?key=fake" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$email\",\"password\":\"$password\"}")"
if [[ "$reply" == *EMAIL_EXISTS* ]]; then
  # Made earlier, maybe by another checkout: this database may still hold another uid.
  reply="$(curl -sS -X POST "$base/accounts:signInWithPassword?key=fake" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\",\"password\":\"$password\"}")"
fi
id="$(printf '%s' "$reply" | python3 -c 'import sys, json; print(json.load(sys.stdin).get("localId", ""))')"

if [[ -z "$id" ]]; then
  echo "fixture-login: the emulator refused the account: $reply" >&2
  exit 1
fi

if ! curl -fsS -o /dev/null -X POST "$base/projects/demo-smartbell/accounts:update" \
  -H 'Authorization: Bearer owner' \
  -H 'Content-Type: application/json' \
  -d "{\"localId\":\"$id\",\"emailVerified\":true}"; then
  echo "fixture-login: the emulator didn't mark $email as verified, so the api would refuse it." >&2
  exit 1
fi

# A new emulator account has a new uid; the owner's row may still hold the old one.
if [[ -z "${SKIP_DOCKER:-}" && -n "${DATABASE_URL:-}" ]]; then
  running="$(cd "$root" && docker compose port db 5432 2>/dev/null | head -n 1 || true)"
  running="${running##*:}"
  if [[ "$running" =~ ^[1-9][0-9]*$ ]] && is_other_local_db "$DATABASE_URL" "$running"; then
    echo "fixture-login: ignoring this Terminal's DATABASE_URL: it isn't this checkout's Postgres (port $running)." >&2
    unset DATABASE_URL
  fi
fi
if [[ -n "${DATABASE_URL:-}" ]]; then
  (cd "$root/app/api" && uv run python - "$email" "$id") <<'PY'
import asyncio
import sys

from sqlalchemy import update

from smartbell.db import make_engine
from smartbell.models import User
from smartbell.settings import get_settings


async def main() -> None:
    engine = make_engine(get_settings().database_url)
    async with engine.begin() as connection:
        await connection.execute(
            update(User)
            .where(User.email == sys.argv[1], User.firebase_uid != sys.argv[2])
            .values(firebase_uid=None)
        )
    await engine.dispose()


asyncio.run(main())
PY
else
  (cd "$root" && docker compose exec -T db psql -q -U smartbell -d smartbell \
    -c "update users set firebase_uid = null where email = '$email' and firebase_uid <> '$id';") >/dev/null 2>&1 || true
fi

echo "login ready: $email / $password"
