#!/usr/bin/env bash
# Deploy the current checkout to a hosting environment: build the API image (Cloud Build), run
# migrations (a Cloud Run job), deploy the API (Cloud Run) and the daily alert job (a Cloud Run
# job that Cloud Scheduler starts at 05:00 Mexico City time), build and deploy the web app
# (Firebase Hosting, which sends /api/** to the API), then check /api/health.
#
#   scripts/deploy.sh staging|production
#
# Run by .github/workflows/deploy.yml, or by a person signed in with gcloud. The project must
# have been set up with scripts/gcp-setup.sh. Secrets stay in Secret Manager and are never printed.
set -euo pipefail

env="${1:-}"
case "$env" in
  staging) project=smartbell-2026-staging domain=staging.smartbell.app ;;
  production) project=smartbell-2026-production domain=smartbell.app ;;
  *) echo "usage: $0 staging|production" >&2; exit 2 ;;
esac
root="$(cd "$(dirname "$0")/.." && pwd)"
region=us-central1
live_firebase=smartbell-app-2025 # Sign-in only: the API checks tokens against its public keys.
# The commit checked out, so the image tag always matches the code it was built from.
sha="$(git -C "$root" rev-parse HEAD)"
if [[ -n "${DEPLOY_SHA:-}" && "$DEPLOY_SHA" != "$sha" ]]; then
  echo "deploy: checkout is $sha but DEPLOY_SHA is $DEPLOY_SHA" >&2
  exit 1
fi
image="$region-docker.pkg.dev/$project/smartbell/api:$sha"
api_sa="smartbell-api@$project.iam.gserviceaccount.com"
sql="$project:$region:smartbell-db"
step() { printf '\n== %s\n' "$*"; }
# Checked by reading the value (discarded): the deploy account may read secrets but not describe
# them, and a failed describe would silently drop the optional ones below. Only a secret that isn't
# there, or is switched off, is a no: any other failure stops the deploy, which would otherwise go
# out without a live feature's settings (the digest's email, push).
has_secret() {
  local error
  error="$(gcloud secrets versions access latest --secret="$1" --project="$project" 2>&1 >/dev/null)" && return 0
  case "$error" in
    *NOT_FOUND* | *"not found"* | *FAILED_PRECONDITION*) return 1 ;;
  esac
  echo "deploy: can't read secret $1: $error" >&2
  exit 1
}

# Production must never fall back to OpenStreetMap's free servers or the local disk.
for name in database-url secret-key maps-server-key web-build-env; do
  size="$(gcloud secrets versions access latest --secret="$name" --project="$project" 2>/dev/null | wc -c | tr -d ' ')"
  [[ "${size:-0}" -gt 0 ]] || { echo "deploy: secret $name is missing or empty; run scripts/gcp-setup.sh $env" >&2; exit 1; }
done

step "API image $sha"
if ! gcloud artifacts docker images describe "$image" >/dev/null 2>&1; then
  gcloud builds submit "$root/app/api" --project="$project" --region="$region" --tag="$image" \
    --suppress-logs
fi

secrets="DATABASE_URL=database-url:latest,SECRET_KEY=secret-key:latest"
secrets+=",GOOGLE_MAPS_API_KEY=maps-server-key:latest"
# Optional until the founder sets them (docs/hosting.md). The webhook refuses every call while
# its secrets are unset, and no one is staff while ADMIN_EMAILS is unset.
for pair in REVENUECAT_WEBHOOK_AUTH=revenuecat-webhook-auth REVENUECAT_SECRET_KEY=revenuecat-secret-key \
  ADMIN_EMAILS=admin-emails; do
  has_secret "${pair#*=}" && secrets+=",$pair:latest"
done
# Web push (docs/roadmap/web-push-pwa.md): on once all three secrets exist. The API only hands out
# the public key; the 06:00 job signs with the private one. Each environment has its own pair, so
# staging's copy of production's database can't push to real customers' phones.
push=1
push_missing=""
for name in vapid-public-key vapid-private-key vapid-subject; do
  has_secret "$name" || { push=""; push_missing+=" $name"; }
done
if [[ -n "$push" ]]; then
  echo "web push: on"
  secrets+=",VAPID_PUBLIC_KEY=vapid-public-key:latest"
else
  echo "web push: off (no secret:$push_missing)"
fi
# Staging's copy of the production data holds real customers, so there nothing may reach them
# without the email-allowlist secret. Blank (or only commas) would mean "anyone": the app refuses
# it, and it counts as missing here.
has_allowlist() {
  local allowlist
  has_secret email-allowlist || return 1
  allowlist="$(gcloud secrets versions access latest --secret=email-allowlist --project="$project" \
    | tr -d ' ,\t\r\n')" || exit 1
  [[ -n "$allowlist" ]]
}
# OneSignal (docs/roadmap/connect-onesignal-to-the-new-app.md): on once both secrets exist. Staging
# needs a OneSignal app of its own, never production's key, and the allowlist.
onesignal=1
onesignal_secrets=""
for name in onesignal-app-id onesignal-api-key; do
  has_secret "$name" || onesignal=""
done
if [[ -z "$onesignal" ]]; then
  echo "onesignal: off (needs the secrets onesignal-app-id and onesignal-api-key)"
elif [[ "$env" == staging ]] && ! has_allowlist; then
  onesignal=""
  echo "onesignal: off on staging (no usable email-allowlist secret, so it could reach real customers)"
else
  echo "onesignal: on"
  onesignal_secrets=",ONESIGNAL_APP_ID=onesignal-app-id:latest,ONESIGNAL_API_KEY=onesignal-api-key:latest"
  [[ "$env" == staging ]] && onesignal_secrets+=",EMAIL_ALLOWLIST=email-allowlist:latest"
fi
secrets+="$onesignal_secrets"
env_file="$(mktemp)"
trap 'rm -f "$env_file"' EXIT
cat >"$env_file" <<EOF
ENV: prod
FIREBASE_PROJECT_ID: $live_firebase
MEDIA_BUCKET: $project-media
CORS_ORIGINS: '["https://$domain","https://$project.web.app","https://$project.firebaseapp.com"]'
REVENUECAT_ALLOW_SANDBOX: '$([[ "$env" == staging ]] && echo true || echo false)'
APP_BASE_URL: https://$domain
EOF

step "migrations"
gcloud run jobs deploy smartbell-migrate --project="$project" --region="$region" \
  --image="$image" --service-account="$api_sa" --set-cloudsql-instances="$sql" \
  --set-secrets="DATABASE_URL=database-url:latest,SECRET_KEY=secret-key:latest" \
  --env-vars-file="$env_file" --command=alembic --args=upgrade,head \
  --max-retries=0 --task-timeout=10m --quiet >/dev/null
gcloud run jobs execute smartbell-migrate --project="$project" --region="$region" --wait

step "API (Cloud Run)"
gcloud run deploy smartbell-api --project="$project" --region="$region" --image="$image" \
  --service-account="$api_sa" --add-cloudsql-instances="$sql" \
  --set-secrets="$secrets" --env-vars-file="$env_file" \
  --allow-unauthenticated --min-instances=0 --max-instances=3 --memory=512Mi \
  --quiet >/dev/null

step "daily alert job (Cloud Run job, started by Cloud Scheduler at 05:00 Mexico City)"
# The API scales to zero, so it can't keep a clock: Cloud Scheduler starts this job instead.
gcloud run jobs deploy smartbell-daily --project="$project" --region="$region" \
  --image="$image" --service-account="$api_sa" --set-cloudsql-instances="$sql" \
  --set-secrets="DATABASE_URL=database-url:latest,SECRET_KEY=secret-key:latest$onesignal_secrets" \
  --env-vars-file="$env_file" --command=python --args=-m,smartbell.jobs.daily \
  --max-retries=1 --task-timeout=30m --quiet >/dev/null
schedule=(--project="$project" --location="$region" --schedule="0 5 * * *"
  --time-zone=America/Mexico_City --http-method=POST
  --uri="https://run.googleapis.com/v2/projects/$project/locations/$region/jobs/smartbell-daily:run"
  --oauth-service-account-email="$api_sa")
if gcloud scheduler jobs describe smartbell-daily --project="$project" --location="$region" \
  >/dev/null 2>&1; then
  gcloud scheduler jobs update http smartbell-daily "${schedule[@]}" --quiet >/dev/null
else
  gcloud scheduler jobs create http smartbell-daily "${schedule[@]}" --quiet >/dev/null
fi

# Whether its schedule exists. Any failure to tell stops the deploy, so a schedule that should go
# isn't left running.
has_onesignal_schedule() {
  local error
  error="$(gcloud scheduler jobs describe smartbell-onesignal --project="$project" \
    --location="$region" 2>&1 >/dev/null)" && return 0
  [[ "$error" == *NOT_FOUND* || "$error" == *"not found"* ]] && return 1
  echo "deploy: can't read the smartbell-onesignal schedule: $error" >&2
  exit 1
}
step "OneSignal resend job (Cloud Run job, started by Cloud Scheduler every 5 minutes)"
if [[ -n "$onesignal" ]]; then
  gcloud run jobs deploy smartbell-onesignal --project="$project" --region="$region" \
    --image="$image" --service-account="$api_sa" --set-cloudsql-instances="$sql" \
    --set-secrets="DATABASE_URL=database-url:latest,SECRET_KEY=secret-key:latest$onesignal_secrets" \
    --env-vars-file="$env_file" --command=python --args=-m,smartbell.jobs.onesignal \
    --max-retries=0 --task-timeout=5m --quiet >/dev/null
  onesignal_schedule=(--project="$project" --location="$region" --schedule="*/5 * * * *"
    --time-zone=America/Mexico_City --http-method=POST
    --uri="https://run.googleapis.com/v2/projects/$project/locations/$region/jobs/smartbell-onesignal:run"
    --oauth-service-account-email="$api_sa")
  if has_onesignal_schedule; then
    gcloud scheduler jobs update http smartbell-onesignal "${onesignal_schedule[@]}" --quiet >/dev/null
  else
    gcloud scheduler jobs create http smartbell-onesignal "${onesignal_schedule[@]}" --quiet >/dev/null
  fi
elif has_onesignal_schedule; then
  # Switched off since the last deploy: the job would still hold the old settings.
  gcloud scheduler jobs delete smartbell-onesignal --project="$project" --location="$region" \
    --quiet >/dev/null
  echo "onesignal: removed the smartbell-onesignal schedule"
else
  echo "onesignal: skipped"
fi

step "daily digest: email and push (Cloud Run job, started by Cloud Scheduler at 06:00 Mexico City)"
# Created only once the founder has added the resend-api-key secret (docs/roadmap/email-digest.md,
# "Going live") or the three for web push above: without either, the deploy creates nothing new for
# the digest. With only push, the job gets no email settings, so it can't email anyone.
# Staging's copy of the production data holds real customers, so there the digest only emails the
# addresses in the email-allowlist secret (EMAIL_ALLOWLIST), and without that secret the email is
# held: nothing deployed and the schedule paused or, with push on, the job deployed without email
# (docs/roadmap/staging-never-emails-real-customers-email-allowlist.md).
digest_secrets="DATABASE_URL=database-url:latest,SECRET_KEY=secret-key:latest"
digest_email=""
has_secret resend-api-key && digest_email=1
# A field of the digest schedule (state: ENABLED or PAUSED; description), or empty when there is
# none yet. Any other failure to read it stops the deploy, so a schedule that should be paused is
# never left running.
digest_schedule_field() {
  local out
  if out="$(gcloud scheduler jobs describe smartbell-digest --project="$project" \
    --location="$region" --format="value($1)" 2>&1)"; then
    echo "$out"
  elif [[ "$out" == *NOT_FOUND* || "$out" == *"not found"* ]]; then
    echo ""
  else
    echo "deploy: can't read the smartbell-digest schedule: $out" >&2
    return 1
  fi
}
# The description a held deploy gives the schedule it pauses, so that a later deploy resumes only a
# pause it made itself and never one a person made on purpose.
digest_held_marker="Held by deploy.sh: no usable email-allowlist secret"
digest_held=""
if [[ "$env" == staging ]]; then
  if has_allowlist; then
    digest_secrets+=",EMAIL_ALLOWLIST=email-allowlist:latest"
  else
    digest_held=1
    digest_email=""
  fi
fi
if [[ -n "$digest_email" ]]; then
  digest_secrets+=",RESEND_API_KEY=resend-api-key:latest"
  # Staff to email about SINIIGA requests no one answered (smartbell.notifications.siniiga_escalation).
  has_secret admin-emails && digest_secrets+=",ADMIN_EMAILS=admin-emails:latest"
fi
if [[ -n "$push" ]]; then
  digest_secrets+=",VAPID_PUBLIC_KEY=vapid-public-key:latest,VAPID_PRIVATE_KEY=vapid-private-key:latest"
  digest_secrets+=",VAPID_SUBJECT=vapid-subject:latest"
fi
if [[ -n "$digest_held" && -z "$push" ]]; then
  echo "digest: held on staging (no usable email-allowlist secret, so it could email real customers)"
  state="$(digest_schedule_field state)"
  if [[ "$state" == ENABLED ]]; then
    gcloud scheduler jobs update http smartbell-digest --project="$project" --location="$region" \
      --description="$digest_held_marker" --quiet >/dev/null
    gcloud scheduler jobs pause smartbell-digest --project="$project" --location="$region" \
      --quiet >/dev/null
    echo "digest: paused the smartbell-digest schedule"
  fi
elif [[ -n "$digest_email" || -n "$push" ]]; then
  if [[ -n "$digest_held" ]]; then
    echo "digest: push only on staging (no usable email-allowlist secret, so no email)"
  elif [[ -z "$digest_email" ]]; then
    echo "digest: push only (no resend-api-key)"
  fi
  digest_env="$(mktemp)"
  trap 'rm -f "$env_file" "$digest_env"' EXIT
  cp "$env_file" "$digest_env"
  if [[ -n "$digest_email" ]]; then
    cat >>"$digest_env" <<EOF
EMAIL_PROVIDER: resend
EMAIL_FROM: Smartbell <alertas@smartbell.farm>
EOF
  fi
  gcloud run jobs deploy smartbell-digest --project="$project" --region="$region" \
    --image="$image" --service-account="$api_sa" --set-cloudsql-instances="$sql" \
    --set-secrets="$digest_secrets" \
    --env-vars-file="$digest_env" --command=python --args=-m,smartbell.jobs.digest \
    --max-retries=0 --task-timeout=30m --quiet >/dev/null
  digest_schedule=(--project="$project" --location="$region" --schedule="0 6 * * *"
    --time-zone=America/Mexico_City --http-method=POST
    --uri="https://run.googleapis.com/v2/projects/$project/locations/$region/jobs/smartbell-digest:run"
    --oauth-service-account-email="$api_sa" --description="Daily digest: email and push")
  # Read before the update below, which resets the description.
  state="$(digest_schedule_field state)"
  description="$(digest_schedule_field description)"
  if [[ -n "$state" ]]; then
    gcloud scheduler jobs update http smartbell-digest "${digest_schedule[@]}" --quiet >/dev/null
  else
    gcloud scheduler jobs create http smartbell-digest "${digest_schedule[@]}" --quiet >/dev/null
  fi
  # Resume a pause this script made while the digest was held; leave one a person made alone.
  if [[ "$state" == PAUSED && "$description" == "$digest_held_marker" ]]; then
    gcloud scheduler jobs resume smartbell-digest --project="$project" --location="$region" \
      --quiet >/dev/null
    echo "digest: resumed the smartbell-digest schedule (held until now)"
  elif [[ "$state" == PAUSED ]]; then
    echo "digest: the smartbell-digest schedule is PAUSED; to send, run: gcloud scheduler jobs" \
      "resume smartbell-digest --project=$project --location=$region"
  fi
else
  echo "digest: skipped (no resend-api-key and no vapid-* secrets)"
fi

step "web app (Firebase Hosting)"
(
  cd "$root/app/web"
  npm ci --no-audit --no-fund
  # Read line by line (macOS's bash 3.2 can't `source <(...)`); values are never printed.
  while IFS= read -r line; do
    name="${line%%=*}"
    [[ "$name" =~ ^VITE_[A-Z_]+$ ]] && export "$name=${line#*=}"
  done < <(gcloud secrets versions access latest --secret=web-build-env --project="$project")
  [[ -n "${VITE_GOOGLE_MAPS_API_KEY:-}" && "${VITE_GEOCODE_VIA_API:-}" == true ]] || {
    echo "deploy: web-build-env must set the Google maps key and VITE_GEOCODE_VIA_API=true" >&2
    exit 1
  }
  # Goes with every Mixpanel event, to see whether a release changed a number.
  export VITE_APP_VERSION="${sha:0:8}"
  npm run build
)
(cd "$root/app" && npx --yes firebase-tools@15.37.0 deploy --only hosting \
  --project="$project" --non-interactive --message="$sha")

step "health"
url="https://$project.web.app/api/health"
for _ in 1 2 3 4 5 6; do
  body="$(curl -fsS "$url" 2>/dev/null || true)"
  if [[ "$body" == *'"ok"'* ]]; then
    echo "$url answers ok"
    exit 0
  fi
  sleep 10
done
echo "deploy: $url did not answer ok" >&2
exit 1
