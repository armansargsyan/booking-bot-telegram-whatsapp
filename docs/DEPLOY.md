# Deploy runbook (production)

How the demo goes live on **`booking-bot-demo-as`** (Firebase / Google Cloud, Firestore in `europe-west1`). The architecture is in [PLAN.md → Deployment](PLAN.md#deployment-m4). This file is for Arman: every console and cloud step is his to run, in order. The code side (Dockerfile, `firebase.json`, the deploy workflow) is in the repo.

> **Warning: the gcloud default project on this machine is a different (work) project.** Every command below passes `--project "$PROJECT"` explicitly. Never drop it, and don't rely on `gcloud config set project`. Firebase CLI commands pass `--project` too (`.firebaserc` also points at `booking-bot-demo-as`).

```
                      ┌──────────────── Firebase Hosting (admin, CSP) ───────────────┐
owner's browser ────▶ │ https://booking-bot-demo-as.web.app   /api/** ──rewrite──┐   │
                      └──────────────────────────────────────────────────────────┼───┘
Telegram / Meta ──webhooks──┐                                                   ▼
Cloud Scheduler ──OIDC──────┴──────▶ Cloud Run  booking-bot-api (europe-west1) ──▶ Firestore
                                      secrets ◀── Secret Manager
GitHub Actions (main, after CI) ──WIF──▶ Artifact Registry · Cloud Run · Hosting · Firestore rules/indexes/TTL
```

| Thing                    | Name                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Cloud Run service        | `booking-bot-api`, region `europe-west1`, URL `https://booking-bot-api-<PROJECT_NUMBER>.europe-west1.run.app`                       |
| Cloud Run job (scripts)  | `booking-bot-task` (seed-demo, grant-owner, telegram-webhook)                                                                       |
| Artifact Registry        | `europe-west1-docker.pkg.dev/booking-bot-demo-as/booking-bot/api:<commit>`                                                          |
| Service accounts         | `booking-bot-api` (runtime), `booking-bot-ops` (job), `booking-bot-scheduler` (OIDC), `github-deployer` (CI)                        |
| Secrets (Secret Manager) | `telegram-bot-token`, `telegram-webhook-secret`, `whatsapp-token`, `whatsapp-verify-token`, `whatsapp-app-secret`, `openai-api-key` |
| Scheduler job            | `booking-bot-reminders`, every 15 minutes                                                                                           |
| Admin                    | `https://booking-bot-demo-as.web.app`                                                                                               |

Webhooks and the scheduler call the **Cloud Run URL** directly (one hop fewer); the admin uses the Hosting domain, which rewrites `/api/**` to the same service, so the admin needs no CORS.

## 0. Shell setup (every session)

```sh
export PROJECT=booking-bot-demo-as
export REGION=europe-west1
export REPO_SLUG=armansargsyan/booking-bot-telegram-whatsapp
export PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
export API_URL="https://booking-bot-api-$PROJECT_NUMBER.$REGION.run.app"
export RUNTIME_SA="booking-bot-api@$PROJECT.iam.gserviceaccount.com"
export OPS_SA="booking-bot-ops@$PROJECT.iam.gserviceaccount.com"
export SCHEDULER_SA="booking-bot-scheduler@$PROJECT.iam.gserviceaccount.com"
export DEPLOY_SA="github-deployer@$PROJECT.iam.gserviceaccount.com"
echo "$PROJECT ($PROJECT_NUMBER) → $API_URL"   # check before going on
```

`gcloud auth login` with the account that owns the project; `firebase login` for the Firebase CLI steps.

Typing a secret without echoing it (works in zsh and bash). Every secret below goes through this. It never lands in a file or the shell history:

```sh
ask() { printf '%s: ' "$1" >&2; stty -echo; IFS= read -r REPLY; stty echo; printf '\n' >&2; printf '%s' "$REPLY"; unset REPLY; }
```

## 1. Enable the APIs

```sh
gcloud services enable --project "$PROJECT" \
  run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  cloudscheduler.googleapis.com iam.googleapis.com iamcredentials.googleapis.com \
  sts.googleapis.com firestore.googleapis.com firebasehosting.googleapis.com \
  firebaserules.googleapis.com identitytoolkit.googleapis.com \
  cloudresourcemanager.googleapis.com serviceusage.googleapis.com
```

## 2. Artifact Registry (with a cleanup policy)

```sh
gcloud artifacts repositories create booking-bot --project "$PROJECT" \
  --location "$REGION" --repository-format docker \
  --description "booking-bot api images"

# Keep the 5 newest images, delete the rest after 7 days (storage stays in the free tier).
cat > /tmp/ar-cleanup.json <<'EOF'
[
  {"name": "keep-recent", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 5}},
  {"name": "delete-old", "action": {"type": "Delete"}, "condition": {"olderThan": "7d"}}
]
EOF
gcloud artifacts repositories set-cleanup-policies booking-bot --project "$PROJECT" \
  --location "$REGION" --policy /tmp/ar-cleanup.json --no-dry-run
```

## 3. Service accounts and least-privilege roles

```sh
gcloud iam service-accounts create booking-bot-api --project "$PROJECT" --display-name "booking-bot api (Cloud Run runtime)"
gcloud iam service-accounts create booking-bot-ops --project "$PROJECT" --display-name "booking-bot scripts (Cloud Run job)"
gcloud iam service-accounts create booking-bot-scheduler --project "$PROJECT" --display-name "booking-bot reminders (Cloud Scheduler OIDC)"
gcloud iam service-accounts create github-deployer --project "$PROJECT" --display-name "GitHub Actions deploy (WIF)"

grant() { gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$1" --role "$2" --condition None --quiet >/dev/null && echo "$2 → $1"; }

# Runtime: read/write Firestore; read users to check ID-token revocation.
grant "$RUNTIME_SA" roles/datastore.user
grant "$RUNTIME_SA" roles/firebaseauth.viewer

# Scripts job: seed the demo (Firestore) and set owner claims (Auth admin).
grant "$OPS_SA" roles/datastore.user
grant "$OPS_SA" roles/firebaseauth.admin

# GitHub deployer: Hosting, rules, indexes/TTL. Cloud Run only on the one service
# (step 7), not project-wide: it can't touch the scripts job or change IAM.
grant "$DEPLOY_SA" roles/firebasehosting.admin
grant "$DEPLOY_SA" roles/firebaserules.admin
grant "$DEPLOY_SA" roles/datastore.indexAdmin
grant "$DEPLOY_SA" roles/serviceusage.serviceUsageConsumer
# …push images to this one repository only,
gcloud artifacts repositories add-iam-policy-binding booking-bot --project "$PROJECT" \
  --location "$REGION" --member "serviceAccount:$DEPLOY_SA" --role roles/artifactregistry.writer
# …and deploy as the runtime account only (not as any other account).
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --project "$PROJECT" \
  --member "serviceAccount:$DEPLOY_SA" --role roles/iam.serviceAccountUser
```

Nobody gets a JSON key. The deployer's Cloud Run role (on the service only) is granted in step 7, once the service exists; the scheduler account gets its single role (invoker on the service) in step 11.

## 4. Workload Identity Federation for GitHub Actions

The provider accepts only GitHub tokens from **this repository** (by its immutable numeric id, so a renamed or re-created repo can't reuse it), on **`main`**, running **`.github/workflows/deploy.yml`**, in the job that uses the **`production` environment** (only the workflow's `deploy` job does; its `build` job has no token permission at all). GitHub creates the environment on the first run; add required reviewers to it under **Settings → Environments** if you want to approve each deploy.

```sh
REPO_ID=$(gh api "repos/$REPO_SLUG" --jq .id)   # read-only

gcloud iam workload-identity-pools create github --project "$PROJECT" \
  --location global --display-name "GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github-oidc --project "$PROJECT" \
  --location global --workload-identity-pool github \
  --display-name "booking-bot deploy" \
  --issuer-uri "https://token.actions.githubusercontent.com" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref,attribute.workflow_ref=assertion.workflow_ref,attribute.environment=assertion.environment" \
  --attribute-condition "assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO_SLUG/.github/workflows/deploy.yml@refs/heads/main' && assertion.environment == 'production'"

gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --project "$PROJECT" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"

export WIF_PROVIDER="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github-oidc"
```

## 5. Secrets (Secret Manager)

Typed, or generated, and piped straight in, never echoed. The runtime account can read exactly these secrets (per-secret bindings, no project-wide accessor role).

```sh
new_secret() {  # name, then the value on stdin
  gcloud secrets create "$1" --project "$PROJECT" --replication-policy automatic --data-file=- >/dev/null \
    && gcloud secrets add-iam-policy-binding "$1" --project "$PROJECT" \
         --member "serviceAccount:$RUNTIME_SA" --role roles/secretmanager.secretAccessor >/dev/null \
    && echo "created $1"
}

ask 'Telegram bot token (BotFather)' | new_secret telegram-bot-token
openssl rand -hex 32 | tr -d '\n' | new_secret telegram-webhook-secret

# The scripts job sets the Telegram webhook, so it reads these two as well.
for s in telegram-bot-token telegram-webhook-secret; do
  gcloud secrets add-iam-policy-binding "$s" --project "$PROJECT" \
    --member "serviceAccount:$OPS_SA" --role roles/secretmanager.secretAccessor >/dev/null
done
```

WhatsApp (step 12) and OpenAI (step 13) add theirs later. **Rotating:** `ask '…' | gcloud secrets versions add <name> --project "$PROJECT" --data-file=-`, then redeploy (Actions → Deploy → Run workflow), because Cloud Run resolves `:latest` when a revision starts. After rotating `telegram-webhook-secret`, set the webhook again (step 10).

## 6. Firebase console

1. **Authentication → Sign-in method:** Google enabled (done in #11).
2. **Authentication → Settings → Authorized domains:** `booking-bot-demo-as.web.app` and `booking-bot-demo-as.firebaseapp.com` are there by default; check them. Add a custom domain here if you ever add one (and to the CSP's `frame-src` in `firebase.json`).
3. **Project settings → Your apps → Web app:** copy the config (`apiKey`, `authDomain`, `appId`). It's public by design (it identifies the project; access is enforced by Auth, the api and the deny-all Firestore rules) and goes into repository variables, not the repo. Keep `authDomain` = `booking-bot-demo-as.firebaseapp.com` (the CSP allows the Auth iframe from it).
4. **Google Cloud console → APIs & Services → Credentials → the "Browser key":** restrict it to the HTTP referrers `https://booking-bot-demo-as.web.app/*` and `https://booking-bot-demo-as.firebaseapp.com/*` (plus `http://localhost:4200/*` for local dev with the real project). Optional but cheap.

## 7. Create the Cloud Run service once (placeholder image)

CI's deployer can update this service but not change who may call it (`run.developer` on the service only, no `run.admin`, on purpose). So create the service once, with Google's public sample image, the runtime account and **public access**: Telegram, Meta, Cloud Scheduler and Hosting must reach it, and the app authenticates every route itself (Firebase ID tokens, webhook secret and signature, scheduler OIDC). CI's deploys keep this IAM setting.

```sh
gcloud run deploy booking-bot-api --project "$PROJECT" --region "$REGION" \
  --image us-docker.pkg.dev/cloudrun/container/hello \
  --service-account "$RUNTIME_SA" --allow-unauthenticated \
  --min-instances 0 --max-instances 2
gcloud run services describe booking-bot-api --project "$PROJECT" --region "$REGION" --format 'value(status.url)'
# → must equal $API_URL (the deterministic URL). If it differs, use the printed one from here on.

# The deployer may update this service (and nothing else in Cloud Run).
gcloud run services add-iam-policy-binding booking-bot-api --project "$PROJECT" --region "$REGION" \
  --member "serviceAccount:$DEPLOY_SA" --role roles/run.developer
```

## 8. GitHub repository variables

Variables, not secrets: none of these is secret, and the workflow never prints a secret. In a public repo the Actions logs are public, so nothing secret may ever go into a variable.

```sh
gh variable set GCP_PROJECT_ID --repo "$REPO_SLUG" --body "$PROJECT"
gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --repo "$REPO_SLUG" --body "$DEPLOY_SA"
gh variable set GCP_RUNTIME_SERVICE_ACCOUNT --repo "$REPO_SLUG" --body "$RUNTIME_SA"
gh variable set SCHEDULER_AUDIENCE --repo "$REPO_SLUG" --body "$API_URL/api/internal/reminders/run"
gh variable set SCHEDULER_SERVICE_ACCOUNT --repo "$REPO_SLUG" --body "$SCHEDULER_SA"
gh variable set FIREBASE_WEB_API_KEY --repo "$REPO_SLUG" --body '<apiKey from step 6>'
gh variable set FIREBASE_AUTH_DOMAIN --repo "$REPO_SLUG" --body "$PROJECT.firebaseapp.com"
gh variable set FIREBASE_APP_ID --repo "$REPO_SLUG" --body '<appId from step 6>'
# Last: setting this one switches the Deploy workflow on.
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$REPO_SLUG" --body "$WIF_PROVIDER"
```

Optional: `BUSINESS_ID` (default `fade-and-co`); WhatsApp and OpenAI ones (incl. `AI_DAILY_LIMIT`) in steps 12 and 13.

## 9. First deploy

Merge the PR (CI passes on main → **Deploy** runs), or run it by hand: `gh workflow run deploy.yml --repo "$REPO_SLUG" --ref main`. The `build` job (no cloud credentials) checks the variables, skips the run if the commit is no longer the tip of main (CI runs can finish out of order), runs `npm ci` and both Nx builds; the `deploy` job (WIF, `production` environment) installs the pinned Firebase CLI from `tools/deploy` without install scripts, then deploys in order: Firestore rules, indexes and TTL policies → the api image (Artifact Registry) → Cloud Run → the admin (Hosting) → a health check of both URLs. Watch it with `gh run watch --repo "$REPO_SLUG"`.

Then:

```sh
curl -fsS "$API_URL/api/health"
curl -fsS "https://$PROJECT.web.app/api/health"
# TTL policies (from firestore.indexes.json → fieldOverrides: conversations,
# processedUpdates, whatsappMenus, aiUsage): state ACTIVE after a few minutes
gcloud firestore fields ttls list --project "$PROJECT"
```

## 10. Scripts job: Telegram webhook, demo data, owner

One Cloud Run job runs the script entries baked into the image (`node <script>.js …`), as `booking-bot-ops`, with the Telegram secrets from Secret Manager. No secret is ever on your disk, and the scripts' own safety checks still apply (`--confirm` for the real project).

```sh
IMAGE=$(gcloud run services describe booking-bot-api --project "$PROJECT" --region "$REGION" \
  --format 'value(spec.template.spec.containers[0].image)')

gcloud run jobs deploy booking-bot-task --project "$PROJECT" --region "$REGION" \
  --image "$IMAGE" --service-account "$OPS_SA" \
  --set-env-vars "FIREBASE_PROJECT_ID=$PROJECT,BUSINESS_ID=fade-and-co" \
  --set-secrets "TELEGRAM_BOT_TOKEN=telegram-bot-token:latest,TELEGRAM_WEBHOOK_SECRET=telegram-webhook-secret:latest" \
  --args telegram-webhook.js,info \
  --max-retries 0 --task-timeout 300 --memory 512Mi

task() { gcloud run jobs execute booking-bot-task --project "$PROJECT" --region "$REGION" --wait --args "$1"; }
```

`BUSINESS_ID` must match the service's (the `BUSINESS_ID` repository variable, default `fade-and-co`). Before using the job after a later deploy, update its image to the current one: re-run the `IMAGE=…` line, then `gcloud run jobs update booking-bot-task --project "$PROJECT" --region "$REGION" --image "$IMAGE"`. Output is in **Cloud Run → Jobs → booking-bot-task → Logs**.

```sh
task telegram-webhook.js,set,"$API_URL"     # Telegram → $API_URL/api/telegram/webhook, with the secret token
task telegram-webhook.js,info               # check: URL set, 0 pending, no last error
task seed-demo.js,--confirm                 # reset the Fade & Co demo (run while the bot is idle)
```

**Owner:** sign in once at `https://booking-bot-demo-as.web.app` with your Google account (the no-access page is expected), then:

```sh
task grant-owner.js,you@example.com,--confirm
```

Press **Check again** on the no-access page.

## 11. Cloud Scheduler: reminders every 15 minutes

The job calls the reminders endpoint with an OIDC token signed as `booking-bot-scheduler`, audience = the endpoint URL. The api checks signature, audience (`SCHEDULER_AUDIENCE`) and the account (`SCHEDULER_SERVICE_ACCOUNT`) itself. The service is public, so `run.invoker` isn't strictly needed, but it keeps working if the service is ever made private.

```sh
gcloud run services add-iam-policy-binding booking-bot-api --project "$PROJECT" --region "$REGION" \
  --member "serviceAccount:$SCHEDULER_SA" --role roles/run.invoker

gcloud scheduler jobs create http booking-bot-reminders --project "$PROJECT" --location "$REGION" \
  --schedule '*/15 * * * *' --time-zone 'Etc/UTC' \
  --uri "$API_URL/api/internal/reminders/run" --http-method POST \
  --oidc-service-account-email "$SCHEDULER_SA" \
  --oidc-token-audience "$API_URL/api/internal/reminders/run" \
  --attempt-deadline 60s \
  --max-retry-attempts 3 --min-backoff 30s --max-backoff 300s --max-doublings 3
```

UTC vs Asia/Yerevan makes no difference for "every 15 minutes" (Yerevan is UTC+4 with no DST). The endpoint answers **503 when a send failed**, so the retries send what is still unsent. Claims make them idempotent, and the 30-minute catch-up window covers a skipped run (PLAN.md → Reminders). Check it now: `gcloud scheduler jobs run booking-bot-reminders --project "$PROJECT" --location "$REGION"`, then in the service logs: `POST /api/internal/reminders/run` → 200 with counts. A 401 means the audience or account doesn't match the `SCHEDULER_*` variables.

## 12. WhatsApp (after #17)

```sh
ask 'WhatsApp access token' | new_secret whatsapp-token
ask 'WhatsApp app secret (32 hex)' | new_secret whatsapp-app-secret
openssl rand -hex 32 | tr -d '\n' | new_secret whatsapp-verify-token
gh variable set WHATSAPP_PHONE_NUMBER_ID --repo "$REPO_SLUG" --body '<phone number id>'   # enables WhatsApp in the deploy
# optional, once the template is approved (PLAN.md → Reminders):
gh variable set WHATSAPP_REMINDER_TEMPLATE --repo "$REPO_SLUG" --body visit_reminder
gh workflow run deploy.yml --repo "$REPO_SLUG" --ref main
```

Then **Meta app → WhatsApp → Configuration → Webhook**: callback URL `$API_URL/api/whatsapp/webhook`. For the verify token, copy it to the clipboard without printing it (`gcloud secrets versions access latest --secret whatsapp-verify-token --project "$PROJECT" | pbcopy`), paste it, then clear the clipboard. **Verify and save**, then subscribe to the **`messages`** field.

Then **subscribe the app to the WhatsApp Business Account** (its ID is on WhatsApp → API Setup). Without this, Meta sends dashboard test events but no real messages:

```sh
WABA_ID='<WhatsApp Business Account ID>'
node --env-file=.env -e "fetch('https://graph.facebook.com/v21.0/$WABA_ID/subscribed_apps',{method:'POST',headers:{Authorization:'Bearer '+process.env.WHATSAPP_TOKEN}}).then(r=>r.json()).then(console.log)"   # { success: true }
```

## 13. OpenAI (free-text booking)

1. platform.openai.com → a dedicated project for this bot → **Limits**: set a monthly budget (e.g. $5) as the hard cap. The bot's own brake is a daily limit per customer: `AI_DAILY_LIMIT` typed messages a day (Asia/Yerevan) reach the model, default 15, counted in Firestore (`aiUsage`, TTL policy on `expiresAt` from step 9) so it holds across instances and deploys (PLAN.md → AI). At about $0.002 per typed message with `gpt-5.4-mini`, that is at most ≈ $0.03 per customer a day. Create the API key in that project.
2. ```sh
   ask 'OpenAI API key (sk-…)' | new_secret openai-api-key
   gh variable set OPENAI_ENABLED --repo "$REPO_SLUG" --body true
   # optional: gh variable set OPENAI_MODEL --repo "$REPO_SLUG" --body gpt-5.4-mini
   # optional: typed messages per customer per day, 1–1000 (default 15)
   # gh variable set AI_DAILY_LIMIT --repo "$REPO_SLUG" --body 15
   gh workflow run deploy.yml --repo "$REPO_SLUG" --ref main
   ```

   `AI_DAILY_LIMIT` is passed to Cloud Run only when the variable is non-empty (and `OPENAI_ENABLED` is `true`); the deploy's first check rejects anything but a whole number from 1 to 1000. To go back to the default, delete the variable (`gh variable delete AI_DAILY_LIMIT --repo "$REPO_SLUG"`) and redeploy.

## 14. Budget

The $5 budget alert on the billing account exists. Check that it covers this project (**Billing → Budgets & alerts**), with emails at 50 / 90 / 100 %.

## 15. Smoke test

- [ ] `curl -fsS "$API_URL/api/health"` and `https://booking-bot-demo-as.web.app/api/health` → `{"status":"ok",…}`
- [ ] `curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API_URL/api/telegram/webhook"` → 401 (no secret); same for `/api/internal/reminders/run` → 401; `/api/admin/me` → 401
- [ ] Admin: sign in with Google (popup) → bookings calendar with the demo bookings. DevTools console: **no CSP violations**
- [ ] Telegram: `/start` → Book → service → barber → date → time → Confirm → "Booked"
- [ ] The booking shows in the admin calendar (right day and time in Yerevan)
- [ ] Reminder: book a slot about **2h05m** ahead, wait for the next quarter-hour run (or run the scheduler job by hand once the start is within 2h), and the reminder arrives with Keep / Cancel / Reschedule
- [ ] Cancel from the reminder → the admin shows it cancelled
- [ ] (after #17) the same on WhatsApp; (after step 13) "can I get a haircut tomorrow after 6?" offers matching times

## Rollback

```sh
# api: list revisions, send all traffic to a known-good one
gcloud run revisions list --service booking-bot-api --project "$PROJECT" --region "$REGION"
gcloud run services update-traffic booking-bot-api --project "$PROJECT" --region "$REGION" \
  --to-revisions <REVISION>=100
# Traffic now stays pinned: later deploys create revisions without traffic.
# When main is fixed and deployed, go back to "latest":
gcloud run services update-traffic booking-bot-api --project "$PROJECT" --region "$REGION" --to-latest
```

Admin: **Firebase console → Hosting → Release history → ⋮ → Rollback** on the previous release. Rules and indexes: revert the commit and let CI deploy (or redeploy an older commit with `gh workflow run deploy.yml --ref main` after the revert). To pause automatic deploys, delete the `GCP_WORKLOAD_IDENTITY_PROVIDER` variable (the workflow skips).

## Cost notes

- Cloud Run: min instances **0** (scales to zero; a cold start is a few seconds), max **2**, 1 vCPU / 512 MiB, CPU only while a request runs. Webhooks plus 96 scheduler calls a day sit far inside the free tier (2M requests, 180k vCPU-s per month).
- Firestore, Hosting, Secret Manager (6 secrets, under 10k accesses), Cloud Scheduler (3 free jobs per account) and Artifact Registry (0.5 GB free, cleanup policy above): free tier for a demo.
- OpenAI: ≈ $0.002 per typed message (`gpt-5.4-mini`), at most `AI_DAILY_LIMIT` (15) per customer a day; capped by the project budget (step 13).
- The $5 budget alert is the tripwire.

## Troubleshooting

| Symptom                                                                                                                                               | Cause / fix                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy workflow shows **skipped**                                                                                                                     | `GCP_WORKLOAD_IDENTITY_PROVIDER` unset, or CI didn't succeed on a push to main, or (notice in `build`) a newer commit is on main and its own run deploys                                                                                                                                                                                                                |
| `gcloud run deploy`, `describe` or the Hosting deploy: Cloud Run `PERMISSION_DENIED` (`run.services.list`, `run.operations.get`, `run.revisions.get`) | keep `run.developer` on the service only and add a narrow read-only custom role at project level: `gcloud iam roles create runReadMeta --project "$PROJECT" --title 'Cloud Run read metadata' --permissions run.services.get,run.services.list,run.operations.get,run.revisions.get,run.revisions.list` then `grant "$DEPLOY_SA" "projects/$PROJECT/roles/runReadMeta"` |
| `auth` step: `unauthorized_client` / attribute condition                                                                                              | the run isn't `deploy.yml` on main of this repo in the `production` environment, or `REPO_ID` in the provider is wrong (step 4)                                                                                                                                                                                                                                         |
| `Permission 'iam.serviceAccounts.actAs' denied`                                                                                                       | step 3, the `serviceAccountUser` binding on `$RUNTIME_SA`                                                                                                                                                                                                                                                                                                               |
| Cloud Run revision fails: `Invalid environment configuration`                                                                                         | a variable or secret is missing or malformed; the log names it (never the value)                                                                                                                                                                                                                                                                                        |
| `Permission denied on secret` at deploy                                                                                                               | the runtime account lacks `secretAccessor` on that secret (step 5)                                                                                                                                                                                                                                                                                                      |
| Hosting deploy: `serviceusage` / `apikeys` permission error                                                                                           | grant `$DEPLOY_SA` `roles/serviceusage.apiKeysViewer` (only some firebase-tools versions read the web API key during deploy)                                                                                                                                                                                                                                            |
| Admin sign-in popup closes with an error                                                                                                              | CSP violation in the console (a new Google origin): add it to `firebase.json`; or the domain isn't an authorized domain (step 6)                                                                                                                                                                                                                                        |
| Reminders: 401 in the logs                                                                                                                            | the scheduler job's audience ≠ `SCHEDULER_AUDIENCE`, or its account ≠ `SCHEDULER_SERVICE_ACCOUNT`                                                                                                                                                                                                                                                                       |
