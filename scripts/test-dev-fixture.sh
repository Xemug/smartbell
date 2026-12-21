#!/usr/bin/env bash
# Tests `scripts/dev.sh --fixture` with stubs on PATH for node, uv, npx (the auth emulator) and npm
# (the web app), so it needs no Docker, database or installed packages, only python3 and curl.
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
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"localId": "new-uid"}')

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
exec python3 "$tmp/server.py" "\$port" 60
STUB
# The web app stops by itself, which ends dev.sh.
cat >"$tmp/bin/npm" <<STUB
#!/bin/bash
echo "web" >>"\$CALLS"
exec python3 "$tmp/server.py" "\$WEB_PORT" 4
STUB
chmod +x "$tmp/bin/"*

export SMARTBELL_PORT_DIR="$tmp/ports"
database="postgresql+asyncpg://smartbell:smartbell@localhost:5999/smartbell"
web_port="$(first_free_port 47500)"

# run_dev <args>: dev.sh with the stubs; its output in $out, its exit status in $status.
run_dev() {
  : >"$tmp/calls"
  status=0
  out="$(env -u SKIP_AUTH_EMULATOR -u FIREBASE_AUTH_EMULATOR_HOST CALLS="$tmp/calls" \
    PATH="$tmp/bin:$PATH" SKIP_DOCKER=1 DATABASE_URL="$database" WEB_PORT="$web_port" \
    bash "$root/scripts/dev.sh" "$@" 2>&1)" || status=$?
  calls="$(cat "$tmp/calls")"
}

run_dev --fixture
# The emulator starts in the background, so its line can land anywhere.
want="uv run alembic upgrade head [$database]
uv run python -m smartbell.seed.fixture_herd [$database]
POST accounts:signUp
POST accounts:update
uv run python - dueno@fixture.smartbell.test [$database]"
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

if [[ "$failures" -gt 0 ]]; then
  echo "$failures failed" >&2
  exit 1
fi
echo "all passed"
