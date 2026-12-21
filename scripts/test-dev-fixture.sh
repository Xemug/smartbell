#!/usr/bin/env bash
# Tests `scripts/dev.sh --fixture`, and which database dev.sh and fixture-login.sh use, with stubs on
# PATH for docker, node, uv, npx (the auth emulator) and npm (the web app), so it needs no Docker, database or installed packages, only python3 and curl.
# Run: bash scripts/test-dev-fixture.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=dev-checks.sh
source "$root/scripts/dev-checks.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failures=0
pass() { echo "ok   $1"; }
fail() {
  echo "FAIL $1" >&2
  failures=$((failures + 1))
}

mkdir -p "$tmp/bin"
# Every stub appends what it was asked to $CALLS.
# node: passes check_node, and writes the emulator config for the port dev.sh asks for.
cat >"$tmp/bin/node" <<STUB
#!/bin/bash
if [[ "\$1" == -e ]]; then
  echo "{\"emulators\": {\"auth\": {\"port\": \${@: -1}}}}"
else
  echo "v22.0.0 $(machine_arch)"
fi
STUB
cat >"$tmp/bin/uv" <<'STUB'
#!/bin/bash
echo "uv $* [$DATABASE_URL]" >>"$CALLS"
if [[ "$*" == *fixture_herd* && -n "${FAIL_SEED:-}" ]]; then exit 1; fi
if [[ "$*" == *uvicorn* ]]; then exec sleep 60; fi
STUB
# docker: this checkout's compose Postgres, already running on $COMPOSE_PORT.
cat >"$tmp/bin/docker" <<'STUB'
#!/bin/bash
case "$*" in
  *"port db 5432"*) echo "0.0.0.0:$COMPOSE_PORT" ;;
  *exec*) echo "compose psql" >>"$CALLS" ;;
esac
STUB
# A server that answers every request like the emulator does, and logs its path. $1 is the port,
# $2 how long to run.
cat >"$tmp/server.py" <<'STUB'
import http.server, os, sys, threading

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.command == "POST":
            with open(os.environ["CALLS"], "a") as calls:
                calls.write(f"POST {self.path.split('?')[0].rsplit('/', 1)[1]}\n")
        # $EMULATOR: "exists" already has the account, "unverified" can't mark it verified.
        mode = os.environ.get("EMULATOR", "")
        refuse = (mode == "exists" and "signUp" in self.path) or (
            mode == "unverified" and "update" in self.path
        )
        self.send_response(400 if refuse else 200)
        self.end_headers()
        self.wfile.write(b'{"error": "EMAIL_EXISTS"}' if refuse else b'{"localId": "new-uid"}')

    do_POST = do_GET

    def log_message(self, *args):
        pass

server = http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), Handler)
threading.Timer(float(sys.argv[2]), server.shutdown).start()
server.serve_forever()
STUB
cat >"$tmp/bin/npx" <<STUB
#!/bin/bash
port="\$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["emulators"]["auth"]["port"])' "\${@: -1}")"
echo "emulator \$port" >>"\$CALLS"
if [[ "\${EMULATOR:-}" == dead ]]; then exit 1; fi
if [[ "\${EMULATOR:-}" == slow ]]; then exec sleep 60; fi
exec python3 "$tmp/server.py" "\$port" 60
STUB
# The web app stops by itself, which ends dev.sh.
cat >"$tmp/bin/npm" <<STUB
#!/bin/bash
echo "web" >>"\$CALLS"
exec python3 "$tmp/server.py" "\$WEB_PORT" 6
STUB
chmod +x "$tmp/bin/"*

export SMARTBELL_PORT_DIR="$tmp/ports"
database="postgresql+asyncpg://smartbell:smartbell@localhost:5999/smartbell"
web_port="$(first_free_port 47500)"

skip_docker=1

# run_dev <args>: dev.sh with the stubs; its output in $out, its exit status in $status.
run_dev() {
  : >"$tmp/calls"
  status=0
  out="$(env -u SKIP_AUTH_EMULATOR -u FIREBASE_AUTH_EMULATOR_HOST CALLS="$tmp/calls" \
    PATH="$tmp/bin:$PATH" SKIP_DOCKER="$skip_docker" COMPOSE_PORT=5998 DATABASE_URL="$database" WEB_PORT="$web_port" \
    bash "$root/scripts/dev.sh" "$@" 2>&1)" || status=$?
  calls="$(cat "$tmp/calls")"
}

run_dev --fixture
# The emulator starts in the background, so its line can land anywhere.
want="uv run alembic upgrade head [$database]
uv run python -m smartbell.seed.fixture_herd [$database]
POST accounts:signUp
POST accounts:update
uv run python - dueno@fixture.smartbell.test new-uid [$database]"
got="$(grep -v -e '^emulator' -e uvicorn -e '^web' <<<"$calls" || true)"
if [[ "$status" == 0 && "$got" == "$want" ]]; then
  pass "--fixture migrates, seeds and sets up the login on DATABASE_URL and the emulator's port"
else
  fail "--fixture: exit $status. Calls: $calls. Output: $out"
fi
line="Ready: open http://localhost:$web_port, sign in as dueno@fixture.smartbell.test / secreto123"
if [[ "$(grep -c 'secreto123' <<<"$out")" == 1 && "$out" == *"$line"* ]]; then
  pass "--fixture prints one line saying where to sign in"
else
  fail "--fixture didn't print '$line' once. Output: $out"
fi

run_dev
if [[ "$status" == 0 && "$calls" == *"alembic upgrade head"* && "$calls" == *web* &&
  "$calls" != *fixture* && "$calls" != *POST* && "$out" != *"Ready:"* ]]; then
  pass "without --fixture nothing is seeded"
else
  fail "plain dev.sh: exit $status. Calls: $calls. Output: $out"
fi

FAIL_SEED=1 run_dev --fixture
if [[ "$status" != 0 && "$calls" != *web* && "$out" != *"Ready:"* ]]; then
  pass "a failed seed stops dev.sh"
else
  fail "failed seed: exit $status. Calls: $calls. Output: $out"
fi

for mode in dead unverified; do
  started=$SECONDS
  EMULATOR=$mode run_dev --fixture
  if [[ "$status" != 0 && "$calls" != *web* && "$out" != *"Ready:"* && $((SECONDS - started)) -lt 20 ]]; then
    pass "a login that can't be set up stops dev.sh ($mode emulator)"
  else
    fail "$mode emulator: exit $status after $((SECONDS - started)) s. Calls: $calls. Output: $out"
  fi
done

EMULATOR=exists run_dev --fixture
if [[ "$status" == 0 && "$calls" == *"POST accounts:update"*"smartbell.test new-uid"* && "$out" == *"$line"* ]]; then
  pass "an account that already exists is still verified and unlinked from an old uid"
else
  fail "existing account: exit $status. Calls: $calls. Output: $out"
fi

# Stopping dev.sh while it waits for the emulator. (A background job ignores SIGINT, so SIGTERM.)
: >"$tmp/calls"
env -u SKIP_AUTH_EMULATOR EMULATOR=slow CALLS="$tmp/calls" PATH="$tmp/bin:$PATH" SKIP_DOCKER=1 \
  DATABASE_URL="$database" WEB_PORT="$web_port" bash "$root/scripts/dev.sh" --fixture >"$tmp/out" 2>&1 &
dev_pid=$!
for _ in $(seq 100); do grep -q "waiting for the auth" "$tmp/out" && break || sleep 0.1; done
kill -TERM "$dev_pid"
for _ in $(seq 80); do kill -0 "$dev_pid" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$dev_pid" 2>/dev/null; then
  kill -KILL "$dev_pid"
  fail "dev.sh went on after SIGTERM while waiting for the emulator"
else
  status=0
  wait "$dev_pid" || status=$?
  if [[ "$status" == 143 ]]; then
    pass "dev.sh stops at once while waiting for the emulator"
  else
    fail "dev.sh stopped with $status after SIGTERM. Output: $(cat "$tmp/out")"
  fi
fi

run_dev --fixtures
if [[ "$status" == 2 && -z "$calls" && "$out" == *"unknown option --fixtures"* ]]; then
  pass "an unknown option stops"
else
  fail "unknown option: exit $status. Calls: $calls. Output: $out"
fi

database=""
run_dev --fixture
if [[ "$status" == 1 && -z "$calls" && "$out" == *"needs DATABASE_URL"* ]]; then
  pass "--fixture with SKIP_DOCKER and no DATABASE_URL stops"
else
  fail "no DATABASE_URL: exit $status. Calls: $calls. Output: $out"
fi

# With the compose Postgres (on 5998 here), a DATABASE_URL left over from another checkout loses.
expect_db() {
  if is_other_local_db "$1" 5998; then got=other; else got=keep; fi
  if [[ "$got" == "$2" ]]; then pass "$1: $2"; else fail "$1: $got, want $2"; fi
}
expect_db "postgresql+asyncpg://u:p@localhost:5999/smartbell" other
expect_db "postgresql://u:p@127.0.0.1/smartbell?ssl=off" other
expect_db "postgresql+asyncpg://u:p@[::1]:5999/smartbell" other
expect_db "postgresql+asyncpg://u:p@localhost:5998/smartbell" keep
expect_db "postgresql+asyncpg://u:p@db.example.com:5999/smartbell" keep

skip_docker=""
database="postgresql+asyncpg://smartbell:smartbell@localhost:5999/smartbell"
run_dev --fixture
ours="[postgresql+asyncpg://smartbell:smartbell@localhost:5998/smartbell]"
if [[ "$status" == 0 && "$out" == *"ignoring this Terminal's DATABASE_URL"* && "$calls" != *5999* &&
  "$calls" == *"uvicorn"*"$ours"* && "$calls" == *"dueno@fixture.smartbell.test new-uid $ours"* ]]; then
  pass "a leftover DATABASE_URL is ignored by the api, the seed and the login"
else
  fail "leftover DATABASE_URL: exit $status. Calls: $calls. Output: $out"
fi

# fixture-login.sh run by hand in the same Terminal.
port="$(first_free_port 47600)"
CALLS="$tmp/calls" python3 "$tmp/server.py" "$port" 10 &
wait_for_url "http://127.0.0.1:$port/" 10
: >"$tmp/calls"
status=0
out="$(env -u SKIP_DOCKER CALLS="$tmp/calls" PATH="$tmp/bin:$PATH" COMPOSE_PORT=5998 \
  DATABASE_URL="$database" bash "$root/scripts/fixture-login.sh" "$port" 2>&1)" || status=$?
calls="$(cat "$tmp/calls")"
if [[ "$status" == 0 && "$calls" == *"compose psql"* && "$calls" != *5999* ]]; then
  pass "fixture-login.sh by hand ignores a leftover DATABASE_URL too"
else
  fail "fixture-login.sh: exit $status. Calls: $calls. Output: $out"
fi

if [[ "$failures" -gt 0 ]]; then
  echo "$failures failed" >&2
  exit 1
fi
echo "all passed"
