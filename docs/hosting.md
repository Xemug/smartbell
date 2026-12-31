# Hosting: staging and production

The new app runs on Google Cloud, in two projects, each with its own database and photo bucket:

|                      | Staging                                                                    | Production                                                                          |
| -------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Google Cloud project | `smartbell-2026-staging` (Smartbell-2026-staging)                          | `smartbell-2026-production` (Smartbell-2026-production)                             |
| Address              | https://staging.smartbell.app (and https://smartbell-2026-staging.web.app) | https://smartbell.app (and https://smartbell-2026-production.web.app)               |
| Deploys              | Automatically, after every green CI run on `main`                          | Only when a person presses **Run workflow** in GitHub (see "Release to production") |

The pieces, all in `us-central1` (Iowa):

- **Web app:** Firebase Hosting. It also forwards `/api/**` to the API, so the app and API share one address.
- **API:** Cloud Run service `smartbell-api`. It scales to zero when nobody is using it.
- **Daily alert job:** Cloud Run job `smartbell-daily` (`python -m smartbell.jobs.daily`), started by the Cloud Scheduler job `smartbell-daily` every day at 05:00 Mexico City time. It moves alerts on a day and applies date-driven changes (a cow going SECA). The API can't do this itself because it scales to zero. To run it by hand: `gcloud run jobs execute smartbell-daily --project=<project> --region=us-central1 --wait`.
- **Daily email digest:** Cloud Run job `smartbell-digest` (`python -m smartbell.jobs.digest`), started by the Cloud Scheduler job `smartbell-digest` every day at 06:00 Mexico City time. It emails each member their ranches' open automatic tasks through Resend. The deploy creates this job and its schedule only once the `resend-api-key` secret exists; until then it prints `digest: skipped (no resend-api-key)` and creates nothing. Its log line `email usage: N/100 today, M/3000 this month` tracks the Resend free-tier limits (`EMAIL_DAILY_LIMIT`, `EMAIL_MONTHLY_LIMIT`). Before the digests, this job emails Smartbell staff (the `admin-emails` secret) each SINIIGA transfer request nobody answered in 14 days; a staff address needs a Smartbell account with a verified email to get it. Without the secret or that account the job logs an error and tries again the next day. Going live: `docs/roadmap/email-digest.md`. On staging, whose data is a copy of real customers', it only emails the addresses and domains in the `email-allowlist` secret (`EMAIL_ALLOWLIST`); without a usable secret (missing or blank) the deploy prints `digest: held on staging (…)`, deploys no digest job and pauses its schedule. Once the secret is added, the next deploy resumes the schedule if a held deploy paused it. A schedule a person paused stays paused, and the deploy prints the `gcloud scheduler jobs resume` command. See `docs/roadmap/staging-never-emails-real-customers-email-allowlist.md`.
- **OneSignal events:** the API tells OneSignal when someone signs up, registers their first animal, logs milk or gains or loses Pro, and the 05:00 job adds who has been away 7 or 30 days. The founder's journeys in OneSignal send the messages. On once the secrets `onesignal-app-id` and `onesignal-api-key` both exist (staging also needs `email-allowlist`, and an app of its own); until then the deploy prints `onesignal: off` and nothing is queued or sent. When on, the Cloud Run job `smartbell-onesignal` (`python -m smartbell.jobs.onesignal`) runs every 5 minutes, resends what failed and logs `gave up on` for anything still failing after 3 hours. Cloud Run bills each run at least a minute, so expect up to about $10 a month per environment. Removing either secret and deploying turns it all off. See `docs/roadmap/connect-onesignal-to-the-new-app.md`.
- **Database:** Cloud SQL PostgreSQL 16, instance `smartbell-db` (db-f1-micro), with daily backups kept 7 days. Production also has point-in-time recovery.
- **Photos:** private bucket `gs://<project>-media`. The API serves photos from it, so they survive redeploys.
- **Addresses:** Google Geocoding, called through `/api/geocode/*` with a server-side key.
- **Map tiles:** Google Map Tiles, with a browser key that only works on the addresses above.
- **Secrets:** Secret Manager. They never go in git: `database-url`, `secret-key`, `maps-server-key`, `web-build-env`, plus the optional `revenuecat-webhook-auth`, `revenuecat-secret-key`, `admin-emails`, `resend-api-key`, `onesignal-app-id`, `onesignal-api-key` and (staging only) `email-allowlist`.
- **Sign-in:** the live Firebase project `smartbell-app-2025`, so users keep their logins. The API only checks sign-in tokens against Google's public keys and never reads that project's data.

Expected cost: about $22 a month for both environments ($10 to $12 each). A budget alert is set on each project.

## How a deploy works

`.github/workflows/deploy.yml` runs `scripts/deploy.sh <env>`. That script:

1. Builds the API image with Cloud Build.
2. Runs `alembic upgrade head` as the Cloud Run job `smartbell-migrate`.
3. Deploys the API, then the daily alert job and its 05:00 schedule.
4. Builds the web app with the values in `web-build-env` and deploys it to Hosting.
5. Checks that `/api/health` answers.

GitHub signs in to Google Cloud with Workload Identity Federation, so no key file exists. Each project only trusts jobs running in its own GitHub environment (`staging` or `production`).

### Release to production

A merge to `main` only updates staging. To release:

1. Try the change on https://staging.smartbell.app.
2. Open the repository's **Actions** tab and click **Deploy** in the list on the left.
3. Click **Run workflow**, leave the branch on **main**, and click the green **Run workflow** button.
4. While the repository is public, the run also pauses before production: open it, click **Review deployments**, tick **production**, then click **Approve and deploy**. On a private repository there is no pause: **step 3 is the approval**.
5. When the run is green, production is updated. Open https://smartbell.app to check.

The run takes the latest commit on `main` at the moment you press. It checks that this commit's CI is green, deploys it to staging again, and only then to production. If staging fails, production isn't touched.

If the first job (**check**) is red, nothing was deployed, and its message says why: another branch was chosen, or the commit's CI is still running, failed or never ran. CI takes about 10 minutes after a merge. **Re-run jobs** on an old run deploys that run's old commit, so press **Run workflow** for a new release. If the run shows as cancelled, a newer deploy took its place in the queue: press **Run workflow** again.

**First-time setup** has already been run once per environment: `BILLING_ACCOUNT=... scripts/gcp-setup.sh staging|production`. It is safe to re-run.

## The founder's checklist

These steps need your accounts. Do them in order; each one says how to check it worked.

1. **Point the addresses at the app (GoDaddy).**
   - Sign in at godaddy.com and open **My Products**. Next to `smartbell.app`, click **DNS**.
   - Add each record below exactly as written, leaving TTL at the default (1 hour). Delete any other A record on `@` if GoDaddy added one (a "Parked" record).

     | Type  | Name      | Value                                    | For                           |
     | ----- | --------- | ---------------------------------------- | ----------------------------- |
     | CNAME | `staging` | `smartbell-2026-staging.web.app`         | staging.smartbell.app         |
     | A     | `@`       | `199.36.158.100`                         | smartbell.app                 |
     | TXT   | `@`       | `hosting-site=smartbell-2026-production` | proves smartbell.app is yours |

   - Wait up to a few hours. Google issues the padlock certificates by itself.
   - Check: https://staging.smartbell.app opens the app with a padlock. smartbell.app shows a Firebase "Site not found" page until the first production deploy, and that is expected.
2. **Allow sign-in from the new addresses (live Firebase project, only this setting).**
   - Go to console.firebase.google.com and open **Smartbell 2025** (`smartbell-app-2025`).
   - Open **Authentication**, then the **Settings** tab, then **Authorized domains**.
   - Click **Add domain** once for each of these four: `staging.smartbell.app`, `smartbell.app`, `smartbell-2026-staging.web.app`, `smartbell-2026-production.web.app`.
   - Change nothing else there.
   - Check: on staging, click **Continuar con Google** and the Google window opens.
3. **Apple sign-in on the web.**
   - In the Apple Developer account, open **Certificates, Identifiers & Profiles**, then **Identifiers**, then **Services IDs**.
   - Open the Smartbell Services ID, or create one, and turn on **Sign in with Apple**.
   - Under **Domains**, add `smartbell-app-2025.firebaseapp.com`.
   - Under **Return URLs**, add `https://smartbell-app-2025.firebaseapp.com/__/auth/handler`.
   - In Firebase, open **Authentication**, then **Sign-in method**, then **Apple**. Paste in the Services ID, the Team ID, the Key ID and the private key, if they aren't there already.
   - Check: on staging, **Continuar con Apple** signs you in.
4. **Staff emails (ADMIN_EMAILS).**
   - Tell the agent which emails are Smartbell staff. It stores them as the `admin-emails` secret in each project, and the next deploy picks them up.
   - Never paste them into GitHub.
5. **RevenueCat webhook.**
   - In the RevenueCat dashboard, open **Project settings**, then **Integrations**, then **Webhooks**, and add a webhook.
   - URL: `https://smartbell.app/api/webhooks/revenuecat`. For a staging test, use `https://staging.smartbell.app/api/webhooks/revenuecat` instead.
   - Authorization header: a long random value. Share it with the agent privately, together with RevenueCat's secret API key (**Project settings**, **API keys**).
   - The agent stores them as `revenuecat-webhook-auth` and `revenuecat-secret-key`. Until then the webhook refuses every call, which is safe.
6. **Budget alerts.**
   - In console.cloud.google.com, open **Billing**, then **Budgets & alerts**.
   - Check there is a budget for each new project at $20 a month, so about $40 in total. Add any that are missing.
7. **Production approval.**
   - Only while the repository is public: in GitHub, open **Settings**, then **Environments**, then **production**, and check that **Required reviewers** includes you.
   - On a private repository that rule does nothing. Pressing **Run workflow** is the approval (see "Release to production").

8. **Phone notifications (web push).**
   - Ask the agent to create the keys, once for staging and once for production. They must be two different pairs. It runs this for each project, and nothing secret is printed:

     ```bash
     project=smartbell-2026-staging   # then again with smartbell-2026-production
     keys="$(mktemp -d)"
     (cd app/api && uv run python -m smartbell.notifications.vapid "$keys")
     printf %s "mailto:<an address you read>" > "$keys/vapid-subject"
     for name in vapid-public-key vapid-private-key vapid-subject; do
       gcloud secrets create "$name" --replication-policy=automatic --data-file="$keys/$name" --project="$project"
     done
     rm -r "$keys"
     ```

   - The next deploy turns notifications on. Until then the app doesn't offer them.
   - Don't replace the keys later: every phone stops getting notifications until its owner opens the app again.
   - Check: on staging, open **Configuración**, then **Notificaciones**, and tap **Activar notificaciones**. The next morning at 06:00 a notification arrives if that ranch has something pending.

9. **Card payments on the web (RevenueCat and Stripe).**
   - The setup, step by step, is in `docs/roadmap/card-payments-on-the-web-stripe-through-revenuecat.md`. Prices can't be changed once saved, so read them back first.
   - RevenueCat's web app has two public keys: a test one, which starts with `rcb_sb_`, and a live one, which starts with `rcb_`. The agent adds the line `VITE_REVENUECAT_WEB_KEY=<key>` to the `web-build-env` secret: the **test** key on staging, the **live** key on production. Never the other way round: staging only accepts test payments, and production ignores them.
   - In Stripe, under **Settings**, then **Payment method domains**, add `smartbell.app` and `staging.smartbell.app`, so Apple Pay and Google Pay can show.
   - The next deploy turns card payments on. Until then the plans open WhatsApp, without a price.
   - Check: on staging, open `/membresia` as an owner without Pro. The prices show, and Stripe's test card 4242 4242 4242 4242 buys the plan.

10. **Session recordings (Microsoft Clarity).** Production only: staging and local runs would fill it with our own tests. Do these in order, because masking can't be applied to sessions already recorded.

- In clarity.microsoft.com, open the **Smartbell** project, then **Settings**, then **Masking**, and choose **Strict**. On 2026-12-30 it was on **Relaxed**. The app also masks every screen by itself, so this is a second lock. Never unmask an element there by CSS selector: that would beat the app's own mask.
- On the same **Masking** page, under URL parameters, choose **Add parameter** and add `q`: it is what someone types in the Vacas search.
- In **Settings**, change the **Website URL** from `www.smartbell.app` to `smartbell.app`.
- Wait until the aviso de privacidad and the términos are public on smartbell.app (founder, 2026-12-31).
- Ask the agent to add the line `VITE_CLARITY_PROJECT_ID=fxgsm5pu2w` to **production's** `web-build-env` secret, never staging's. The next production deploy starts the recordings; removing the line and deploying stops them.
- Anyone can switch it off in **Configuración**, then **Mi cuenta**: "Ayúdanos a mejorar: registrar cómo uso la app". Off, it stops at once, and from the next page load their browser asks Clarity for nothing. On a new device nothing is recorded until someone signs in, because the app doesn't know their answer yet. On a shared phone, the pages before signing in follow the answer of the last person who used it.
- Check: use smartbell.app on your phone for a minute. Within about 2 hours the session is in **Recordings**, with every text and photo hidden. Filter by the custom tag `is_demo` to separate the demo ranch from real ones.
- Not hidden: the address of each page and of any link clicked. The app puts no people's names or emails in them, but without the `q` step above they carry what someone types in the Vacas search, such as a cow's name. A browser tab that opened an invite link isn't recorded at all, because that address holds the invite's secret token.

11. **OneSignal messages (welcome, sales, comeback).** Production stays off until the privacy notice is public on smartbell.app and names OneSignal.

- In onesignal.com, open the Smartbell app, then **Settings**, then **Keys & IDs**. Create a **new** API key and copy it, together with the App ID. Don't reuse the key from the FlutterFlow app.
- Send both to the agent privately. It stores them in production as `onesignal-api-key` and `onesignal-app-id`. Never put them in staging: staging needs a separate OneSignal app, or stays off.
- The next production deploy turns it on. Events start from then; nothing is sent for the past.
- Check: sign up on smartbell.app with a new Google account. In OneSignal, under **Audience**, then **Users**, it appears within a minute.

12. **Events (Mixpanel).** What is counted, and the reports to build, are in `docs/analytics/tracking-plan.md`. Staging has its own Mixpanel project, so tests stay out of the real numbers.

- In Mixpanel, create a second project called **Smartbell staging**. Before it gets any event, open **Project Settings** in both projects and compare the identity merge setting. The new one must match the real one. If the real one says "Simplified", choose **Simplified**.
- In each project's **Project Settings**, copy the **Project Token** and send both to the agent. A token only lets an app send events, not read them.
- Ask the agent to add the line `VITE_MIXPANEL_TOKEN=<the staging project's token>` to **staging's** `web-build-env` secret. The next staging deploy starts it.
- Check: sign up on staging with a test account. In the **Smartbell staging** project, open **Events**: within a minute or two, your steps are there, from `Signup start` on.
- Production comes last. Wait until the aviso de privacidad and the términos are public on smartbell.app and the aviso names Mixpanel (founder, 2026-12-31). Then the real project's token goes into **production's** `web-build-env`. Removing the line and deploying stops it.
- The same switch as the recordings turns it off: **Configuración**, then **Mi cuenta**. Off, it stops at once, and from the next page load Mixpanel isn't loaded. Unlike the recordings, visitors on a new device are counted before they sign in, without a name or an account (founder, 2026-12-31).

## Old projects

These 2021 projects still have App Engine apps serving and are billed to the same account:

- `smartbell-frontend-prod`
- `smartbell-frontend-stg`
- `smartbell-frontend-dev`

They are not part of this setup. Shutting them down is a separate decision.
