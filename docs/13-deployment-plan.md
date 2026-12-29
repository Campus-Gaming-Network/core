# Campus Gaming Network Railway Deployment Guide

> Open tasks now live in [GitHub Issues](https://github.com/Campus-Gaming-Network/core/issues) and the [CGN core project board](https://github.com/orgs/Campus-Gaming-Network/projects/4). This document remains as reference; its checklists are no longer updated.

This is the operator runbook for deploying the public Campus Gaming Network (CGN) product to Railway with a private Go API and PostgreSQL database, a public TanStack Start web service, Resend transactional email, and Cloudflare DNS and edge protection. Follow the staging procedure completely before creating a production deployment.

The instructions are dashboard-first and do not require the Railway CLI. Provider screens change over time; when a label has moved, use the linked official page, which includes current screenshots.

The public deployment below does not include the Admin Console. Staging runs it as a separate `admin` service, described in [Deploy the Admin Console to staging](#deploy-the-admin-console-to-staging). In production, keep `ADMIN_ENABLED=false` and do not deploy `apps/admin` until the production-hardening and independent-review gate in [20 — Admin Console v1 engineering plan](./20-admin-console-v1-engineering-plan.md) is complete. The separate [22 — Admin Console access runbook](./22-admin-console-access-runbook.md) governs first-admin bootstrap and recovery.

## The finished public deployment

```mermaid
flowchart LR
  Visitor[Browser] --> CF[Cloudflare DNS and edge]
  CF -->|HTTPS and trusted origin header| Web[Railway web service]
  Web -->|HTTP over Railway private network| API[Railway api service]
  API -->|Railway private DATABASE_URL| DB[(Railway PostgreSQL)]
  API -->|HTTPS| Resend[Resend]
  Seed[Temporary seed service] -. one-time import .-> DB
```

Only `web` is publicly addressable. `api` and `postgres` communicate inside the Railway environment and must not receive public domains or TCP proxies. Railway provides a private DNS name for every service, scoped to its project and environment, and recommends plain HTTP for traffic that stays on that private network.<sup>[[1]](#source-1)</sup>

## Read this before creating services

### The checked-in Railway TOML files are legacy references

The repository contains `railway/web.toml`, `railway/api.toml`, and `railway/seed.toml`. They accurately describe the intended commands and health checks, but Railway deprecated service-level Config as Code in 2026. New services cannot opt into those TOML files, and existing users face a December 1, 2026 cutoff. Railway now prefers project-level Infrastructure as Code in `.railway/railway.ts`.<sup>[[2]](#source-2)</sup>

For the first deployment:

1. Configure the values from this guide directly in the Railway dashboard.
2. Do **not** set `/railway/web.toml`, `/railway/api.toml`, or `/railway/seed.toml` as a service config-file path.
3. After staging is accepted, migrate the live project to `.railway/railway.ts` using `railway config pull`, review the result, and then manage it with `railway config plan` and `railway config apply`.<sup>[[3]](#source-3)</sup>

This avoids making the first launch depend on Railway's still-evolving IaC SDK while also avoiding a dead-end legacy configuration.

### Keep the repository root as the build context

Both application Dockerfiles copy files from multiple top-level directories. The web build needs the root lockfile and workspace manifests; the API image copies `db/migrations` and `data/schools_seed.csv`. Therefore:

- Set **Root Directory** to `/` or leave it at the repository root.
- Do not set the root to `/apps/web` or `/apps/api`.
- Set a custom Dockerfile path for each service instead.

Railway supports custom Dockerfile paths, and its monorepo guidance distinguishes the build root from the Dockerfile location.<sup>[[4]](#source-4)</sup>

### Plan and cost controls

Hobby is sufficient for a staging rehearsal. Pro is recommended for a public production launch because CGN is a production service and benefits from higher limits, longer log retention, workspace controls, and priority support. Railway bills running resources by the minute in addition to its plan minimum; all environments in the project contribute to usage.<sup>[[5]](#source-5)</sup>

Before deploying, open **Workspace → Usage → Set Usage Limits** and configure:

- A custom email alert at the amount that should prompt investigation.
- A hard limit with enough headroom that ordinary growth does not unexpectedly take the site offline.

A Railway hard limit stops workloads when reached, so it is a last-resort control rather than an ordinary budget notification.<sup>[[6]](#source-6)</sup>

## Values and access to prepare

Complete this worksheet before creating services. Do not place secret values in Git, issue trackers, screenshots, or chat transcripts.

| Item                  | Recommended value or decision                            | Ready |
| --------------------- | -------------------------------------------------------- | ----- |
| Railway workspace     | Workspace that will own production billing               | [ ]   |
| Railway project name  | `campus-gaming-network`                                  | [ ]   |
| Staging branch        | `next`                                                   | [ ]   |
| Production branch     | `main`                                                   | [ ]   |
| Railway region        | One US region for `web`, `api`, and `postgres`           | [ ]   |
| GitHub access         | Railway GitHub App can read `Campus-Gaming-Network/core` | [ ]   |
| Production domain     | `campusgamingnetwork.com` in Cloudflare                  | [ ]   |
| Resend domain         | `campusgamingnetwork.com` verified for sending           | [ ]   |
| Staging Resend key    | Sending-only key, stored in a password manager           | [ ]   |
| Production Resend key | Different sending-only key, stored in a password manager | [ ]   |
| Alert recipient       | Monitored operational email address                      | [ ]   |
| Launch operator       | Person responsible for deploy and rollback               | [ ]   |

Choose **US West Metal (`us-west2`)** when the initial community and operator are primarily on the West Coast. Choose **US East Metal (`us-east4-eqdc4a`)** when the initial audience is concentrated in the eastern United States. Keep all three long-running services in the same region; cross-region database calls add latency, and moving a database volume later causes downtime.<sup>[[7]](#source-7)</sup>

### Generate environment-specific secrets

Generate two secrets for staging and two different secrets for production:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Label and save them in a password manager:

| Environment | Secret                     | Used by                                                                      |
| ----------- | -------------------------- | ---------------------------------------------------------------------------- |
| Staging     | `API_PROXY_SHARED_SECRET`  | `web` and `api`; values must match                                           |
| Staging     | `CLOUDFLARE_ORIGIN_SECRET` | `web` and the staging Cloudflare request-header transform; values must match |
| Production  | `API_PROXY_SHARED_SECRET`  | `web` and `api`; values must match                                           |
| Production  | `CLOUDFLARE_ORIGIN_SECRET` | `web` and the Cloudflare request-header transform                            |

Each generated value is 64 hexadecimal characters, exceeding the application's 32-character minimum. Never reuse a staging value in production.

## Prepare GitHub and Resend

### GitHub

1. Sign in to Railway with the account that should own or administer the deployment.
2. Connect Railway to GitHub.
3. In the Railway GitHub App installation, grant access to `Campus-Gaming-Network/core`.
4. Confirm the repository's GitHub Actions workflow passes on `next`. The existing workflow runs on both `next` and `main`.
5. In each Railway source service, enable **Wait for CI** after connecting the repository. Railway will wait for GitHub Actions check suites and skip a deploy when a workflow fails.<sup>[[8]](#source-8)</sup>

For production, protect `main` with required status checks and disallow force pushes. GitHub branch protection can require successful checks before a pull request merges.<sup>[[9]](#source-9)</sup>

### Resend

The API refuses to start in staging or production without a Resend API key and valid sender addresses.

1. In Resend, add `campusgamingnetwork.com` as a sending domain.
2. Add the exact DKIM, SPF, and MX records Resend displays to Cloudflare. Keep Resend's verification records DNS-only. Resend can also add the records with its Cloudflare Domain Connect flow.<sup>[[10]](#source-10)</sup>
3. Do not enable Resend inbound receiving for this deployment. Existing inbound mail, if any, should stay with its current provider.
4. Wait until Resend reports the domain as **Verified**.
5. Create two API keys:
   - `CGN Staging` — **Sending access**, restricted to the verified domain.
   - `CGN Production` — **Sending access**, restricted to the verified domain.
6. Copy each key once into the password manager. Resend only displays a newly created key once.<sup>[[11]](#source-11)</sup>

Once a domain is verified, Resend permits sending from any address on that domain; no separate sender identity is required.<sup>[[12]](#source-12)</sup> This deployment uses:

```text
account@campusgamingnetwork.com
events@campusgamingnetwork.com
```

Staging sends real email—Resend does not have a production-approval sandbox—so use only controlled tester addresses during rehearsal.<sup>[[13]](#source-13)</sup>

## Build the staging environment

### 1. Create the project and environment

1. Open the [Railway dashboard](https://railway.com/dashboard).
2. Choose **New Project → Empty Project**.
3. Name it `campus-gaming-network`.
4. Open the environment selector and create a persistent environment named `staging`.
5. Switch to `staging` before adding resources.
6. Select the chosen region for every service created below.

Railway creates a `production` environment by default. Leave it empty or undeployed until the entire staging acceptance checklist passes. Railway settings, services, variables, and data are isolated by environment.<sup>[[14]](#source-14)</sup>

### 2. Create PostgreSQL

1. In the staging canvas, choose **New → Database → PostgreSQL**.
2. Rename the service exactly `postgres`.
3. Verify a persistent volume is attached.
4. Verify the service is in the selected region.
5. Under **Networking**, confirm there is no public TCP proxy.
6. Under **Variables**, confirm `DATABASE_URL` exists.

Railway's PostgreSQL template is private by default and supplies `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE`.<sup>[[15]](#source-15)</sup> CGN only references `DATABASE_URL`.

The application and CI are validated against PostgreSQL 16. Confirm the service image uses PostgreSQL major version 16. If Railway's template defaults to a different major, use Railway's official `postgres-ssl:16` major tag or pause and validate the new major before proceeding. Railway's official image project publishes major tags and recommends a major rather than a minor pin when using PITR.<sup>[[16]](#source-16)</sup>

### 3. Create the `api` service

Create the source service without starting a deployment so its configuration can be staged first.

1. Choose **New → GitHub Repo**, select `Campus-Gaming-Network/core`, and choose **Add Variables** rather than **Deploy Now**. If that choice is not shown, create an empty service and disable autodeploy before connecting the source.
2. Rename the service exactly `api`. Under **Settings → Source**, select branch `next`.
3. Set **Root Directory** to `/`.
4. Select the Dockerfile builder and set **Dockerfile Path** to `/apps/api/Dockerfile`. If the dashboard exposes only a variable, add `RAILWAY_DOCKERFILE_PATH=/apps/api/Dockerfile`.
5. Configure the deployment values below.

| API setting             | Value                          |
| ----------------------- | ------------------------------ |
| Start command           | `cgn-api`                      |
| Pre-deploy command      | `cgn-migrate -dir /migrations` |
| Pre-deploy timeout      | `120` seconds                  |
| Health-check path       | `/ready`                       |
| Health-check timeout    | `120` seconds                  |
| Restart policy          | `On Failure`                   |
| Maximum restarts        | `10`                           |
| Draining time           | `10` seconds                   |
| Replicas                | `1`                            |
| Public domain/TCP proxy | None                           |

The pre-deploy command runs inside the private network with service variables. If it exits nonzero, Railway does not activate the new deployment.<sup>[[17]](#source-17)</sup> The API image contains both `cgn-migrate` and `/migrations`, and `/ready` succeeds only when PostgreSQL is reachable.

Keep the API at one replica for the first release. The current rate limiter is process-local, so multiple replicas would each enforce an independent quota.

Recommended API watch paths:

```text
.dockerignore
apps/api/**
db/migrations/**
data/schools_seed.csv
```

### 4. Add staging API variables

Open `api` → **Variables → Raw Editor** and add:

```text
DEPLOYMENT_ENV=staging
API_DATABASE_URL=${{postgres.DATABASE_URL}}
API_SITE_URL=https://REPLACE-WITH-STAGING-WEB-DOMAIN
API_SESSION_COOKIE=cgn_session
API_COOKIE_SECURE=true
API_RESEND_API_KEY=REPLACE-WITH-STAGING-RESEND-KEY
API_ACCOUNT_EMAIL_FROM=CGN Accounts <account@campusgamingnetwork.com>
API_EVENTS_EMAIL_FROM=CGN Events <events@campusgamingnetwork.com>
API_NOTIFICATIONS_EMAIL_FROM=CGN Notifications <notifications@campusgamingnetwork.com>
API_CATALOG_REFRESH_INTERVAL=24h
API_PROXY_SHARED_SECRET=REPLACE-WITH-STAGING-SHARED-SECRET
ADMIN_ENABLED=false
SENTRY_DSN=REPLACE-WITH-CGN-API-SENTRY-DSN
```

`SENTRY_DSN` is the DSN of the `cgn-api` Sentry project. Staging and production share the project and are told apart by `DEPLOYMENT_ENV`, which the API sends as the Sentry environment. Without it the API starts, logs a warning, and reports nothing. Events carry the error, a stack trace, and the request method and path, or for a failed game import the tag `task:game_import`; they carry no headers, cookies, query strings, bodies, or user, and Admin API failures are not reported. To confirm reporting, set `API_MAINTENANCE_TOKEN` temporarily and send `POST /internal/error-monitoring/test` with it as a bearer token from inside the private network, for example from a shell in the `api` service, because `api` has no public domain. The request answers 500 and the panic appears in Sentry. Unset the token afterwards.

To import games from IGDB, also set `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` to a Twitch developer application's client ID and secret. They are optional and must be set together; without them the game search and refresh routes answer `igdb_not_configured`. With them the API imports popular games in the background when it first starts and then weekly. A failed run is logged, reported to Sentry, recorded in `game_import_runs`, and tried again after six hours. A run stopped by a shutdown is not reported to Sentry. The Admin Console's System page lists the ten newest runs. To see what a run would add without storing anything, run `cgn-games import -dry-run` in the API service. Leave `IGDB_API_URL`, `IGDB_TOKEN_URL`, and `IGDB_IMAGE_URL` unset outside local development. IGDB asks for the attribution on the FAQ page; the partnership itself is tracked in [issue #93](https://github.com/Campus-Gaming-Network/core/issues/93).

Do not deploy yet because the staging web domain does not exist. Keep `ADMIN_ENABLED=false`; the additive Admin Console migrations may be present while its privileged routes remain disabled. Do not add any `API_DEV_SEED_USER_*` variables outside local development. `API_MAINTENANCE_TOKEN` is optional and should remain unset until the immediate catalog-refresh endpoint is operationally needed.

Railway reference-variable syntax keeps the database URL synchronized without copying credentials by hand.<sup>[[18]](#source-18)</sup>

### 5. Create the `web` service and staging domain

1. Choose **New → GitHub Repo**, select the same repository, and choose **Add Variables** rather than **Deploy Now**. If necessary, use an empty service with autodeploy disabled during setup.
2. Rename the service exactly `web` and select source branch `next`.
3. Set **Root Directory** to `/`.
4. Set **Dockerfile Path** to `/apps/web/Dockerfile`, using `RAILWAY_DOCKERFILE_PATH=/apps/web/Dockerfile` if necessary.
5. Configure the following deployment values.

| Web setting          | Value                              |
| -------------------- | ---------------------------------- |
| Start command        | `node src/production-preflight.ts` |
| Health-check path    | `/api/health`                      |
| Health-check timeout | `120` seconds                      |
| Restart policy       | `On Failure`                       |
| Maximum restarts     | `10`                               |
| Draining time        | `10` seconds                       |
| Replicas             | `1` initially                      |

6. Open **Settings → Networking → Public Networking** and choose **Generate Domain**.
7. Copy the full HTTPS origin, for example `https://cgn-staging-example.up.railway.app`. Do not include a trailing path.
8. To serve it from your own hostname, add a custom domain to the service (Railway shows a CNAME target and a `_railway-verify` TXT record), create both records in Cloudflare with the CNAME proxied, and once the hostname answers over HTTPS set the web `SITE_URL`, the API `API_SITE_URL`, and the admin `PUBLIC_SITE_URL` to it. Staging is served at `https://staging.campusgamingnetwork.com`; the generated Railway address keeps working but is no longer canonical.

Recommended web watch paths:

```text
.dockerignore
apps/admin/package.json
apps/docs/package.json
apps/web/**
package.json
pnpm-lock.yaml
pnpm-workspace.yaml
```

Railway injects `PORT` and uses the same port for health checks. Both CGN services already listen on that variable, so do not create or hard-code a `PORT` variable.<sup>[[19]](#source-19)</sup>

### 6. Add staging web variables

Open `web` → **Variables → Raw Editor** and add:

```text
DEPLOYMENT_ENV=staging
API_INTERNAL_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}
API_SESSION_COOKIE=cgn_session
API_PROXY_SHARED_SECRET=REPLACE-WITH-STAGING-SHARED-SECRET
CLOUDFLARE_ORIGIN_SECRET=REPLACE-WITH-STAGING-CLOUDFLARE-SECRET
SITE_URL=https://REPLACE-WITH-STAGING-WEB-DOMAIN
R2_PUBLIC_ASSET_ORIGIN=https://REPLACE-WITH-STAGING-ASSET-DOMAIN
SENTRY_DSN=REPLACE-WITH-CGN-WEB-SENTRY-DSN
PLAUSIBLE_DOMAIN=staging.campusgamingnetwork.com
NODE_ENV=production
```

`PLAUSIBLE_DOMAIN` turns on Plausible analytics and names the Plausible site, which is the hostname you added there; staging reports to its own site so test traffic never mixes with real visitors. Leave it unset to send nothing. The page loads Plausible's script from this origin (`/insights/script.js`) and posts events to `/insights/event`, which forwards them to Plausible, so the browser never contacts Plausible and the content security policy still allows only the site's own origin. Plausible sets no cookies. The forwarder accepts events only from the site's own pages, always names the configured site, and drops every query string except `utm_` campaign tags from the page and referrer addresses, so a token in a link (a password reset, an invite) never leaves the server. It passes the visitor's address and user agent, which Plausible uses to count unique visitors and does not store. The Admin Console loads no analytics.

The web server also sends three goal events itself when a form succeeds, so they count without JavaScript: `Signup` when a signup is accepted (including one with an already registered email, which the API does not tell apart), `Join club` when a student joins a club, and `RSVP` when someone answers an event, with a `response` property of `yes`, `maybe`, or `no`. Each names the page the form was on, without its query string, and the visitor's address and user agent, so Plausible joins it to that visit. A goal that cannot be sent is dropped and never fails the form. Plausible records these only once they exist as goals: in each site's settings, under Goals, add custom event goals named exactly `Signup`, `Join club`, and `RSVP`, and under Custom properties add `response`.

`SENTRY_DSN` here is the DSN of the `cgn-web` Sentry project, which is a different value from the API's. The web server and the browser both report to it, tagged `runtime:server` or `runtime:browser`, and `DEPLOYMENT_ENV` is the Sentry environment. The page receives the DSN from the server at run time, so one image serves every environment. The browser loads the SDK only when a DSN is set and contacts Sentry only to report an error; it sends no session pings or breadcrumbs, the page address is sent without its query string, and each event tells Sentry not to record the visitor's IP address. Server events carry the error and its stack trace and no request data. Redirects, not-found results, API rejections of the visitor's own request, and a visitor closing the connection mid-request are not reported. The server also reports every API response that fails the web's contract, even when the page recovers from it, because one is always a bug: the event names the API path and each failing field and issue code, never a value, and is grouped by the path's first segment and those fields, so a new violation opens a new Sentry issue. To confirm server reporting, set `WEB_MAINTENANCE_TOKEN` temporarily and send `POST /api/error-monitoring-test` with it as a bearer token and the site's own `Origin` header; the request answers 500. To confirm browser reporting, run `setTimeout(() => { throw new Error("test") })` in the browser console on any page. Unset the token afterwards.

Return to the API variables and replace `https://REPLACE-WITH-STAGING-WEB-DOMAIN` with the same exact origin. The two `API_PROXY_SHARED_SECRET` values must match exactly.

`R2_PUBLIC_ASSET_ORIGIN` is the same value the API uses for its uploaded-logo asset hostname. The web app treats it as optional: without it, schools use bundled institutional logos when available, otherwise an initial. See [School data](./09-school-data.md#institutional-logos). To serve the bundled logos from the same bucket, sync them and set `BUNDLED_SCHOOL_LOGOS_IN_R2=true` as described under [Serving bundled logos from R2](./09-school-data.md#serving-bundled-logos-from-r2).

The application requires a unique `CLOUDFLARE_ORIGIN_SECRET` in strict staging mode so an unsafe configuration can never be promoted silently. Staging served through a proxied Cloudflare hostname also needs its own header transform, set up as in [Add the trusted Cloudflare origin header](#2-add-the-trusted-cloudflare-origin-header) with the name `CGN trusted origin header (staging)`, the hostname `staging.campusgamingnetwork.com`, and the staging secret. Without it the site still works, but the web app falls back to Railway's visitor address instead of `CF-Connecting-IP`. Staging served only from its Railway domain needs no transform. When you rotate the secret, update the rule and the `web` variable together.

### 7. Review secrets and staged changes

Before applying:

- Confirm no secret appears in a service description, command, or repository path.
- Confirm API and web use the same staging proxy secret.
- Confirm the Resend key is on `api` only.
- Confirm the Cloudflare origin secret is on `web` only.
- Confirm `ADMIN_ENABLED=false` and that no `admin` service is deployed. The Admin Console is added afterwards, in [Deploy the Admin Console to staging](#deploy-the-admin-console-to-staging).
- Confirm `api` and `postgres` have no public networking.
- Confirm every service is in the same region.
- Enable **Wait for CI** on `api` and `web`.

Apply the staged changes. After a secret is proven to work, use the variable's three-dot menu to **Seal** it. Sealed variables remain available to deployments but cannot be read from the dashboard, API, or CLI. They are not copied to duplicated or PR environments, which is why every environment needs its own secret entry.<sup>[[20]](#source-20)</sup>

### 8. Deploy the API

Deploy `api` first. In its deployment details, confirm this sequence:

1. Docker image builds successfully.
2. Pre-deploy logs contain `database migrations applied`.
3. Application logs contain `api listening`.
4. The `/ready` health check succeeds.
5. Railway marks the deployment active.

If strict validation fails, the log lists missing variable names without printing their values. Correct the variables and redeploy. A failed pre-deploy migration does not replace a previously healthy API deployment.

### 9. Run the one-time school seed

Only create the seed service after the API migration succeeds.

1. Choose **New → Empty Service** and name it exactly `seed`.
2. Keep Root Directory `/` and Dockerfile Path `/apps/api/Dockerfile`.
3. Set start command to `cgn-seed -csv /data/schools_seed.csv`.
4. Set restart policy to **Never** and replicas to `1`.
5. Add only these variables:

   ```text
   DEPLOYMENT_ENV=local
   API_DATABASE_URL=${{postgres.DATABASE_URL}}
   ```

6. Confirm there is no public networking.
7. Connect `Campus-Gaming-Network/core`, branch `next`, and deploy once.
8. Read the final logs.

Successful first-run logs contain both fields below (the exact punctuation depends on Railway's log formatter):

```text
school seed imported rows=6243
```

A second seed run safely reports that the catalog was already populated. After capturing the successful log, disconnect its GitHub source or delete `seed`.

### 10. Deploy and verify the web service

Deploy `web`. Its startup preflight validates the environment before Nitro opens its port. The `/api/health` Railway health check then calls the private API's `/health`; a `200` proves both the web process and web-to-API private network path are working.

From the repository root on a local computer, run:

```bash
./scripts/smoke_test.sh https://REPLACE-WITH-STAGING-WEB-DOMAIN
```

The script checks the homepage, web/API health path, schools, events, and teams. Railway health checks only gate a new deployment; they are not continuous uptime monitoring after activation.<sup>[[19]](#source-19)</sup>

## Staging acceptance checklist

Do not create the production deployment until all checks pass.

- [ ] `/api/health` returns HTTP 200 and reports both services healthy.
- [ ] School search returns the imported catalog.
- [ ] A game picked from IGDB search in the event form appears in event filters and in the Admin Console.
- [ ] Signup requires the 18+ confirmation and a home school or "I'm not at a school".
- [ ] Signup sends a verification email to a controlled tester.
- [ ] Verification requires explicit confirmation; login and logout work.
- [ ] Forgot-password and reset-password emails work.
- [ ] Secure session cookies are present and browser operations show no mixed-content errors.
- [ ] School follow and unfollow work.
- [ ] Event create, edit, RSVP yes, and cancellation work.
- [ ] RSVP email includes a calendar attachment.
- [ ] Only organizers can see or perform event edit/delete actions.
- [ ] Paid-event instructions link off-site and do not imply CGN checkout.
- [ ] Team create, password join, captain controls, and ownership transfer work.
- [ ] Dashboard sections load for an authenticated user.
- [ ] Logged-out support submission works; logged-in report submission works.
- [ ] A locked private event's HTML source contains none of its real title, description, location, address, or password; its page title is generic and it is `noindex`.
- [ ] Missing events, schools, teams, and profiles return HTTP 404 rather than a soft-404 HTTP 200.
- [ ] Public event and school pages contain distinct title, description, and Open Graph metadata.
- [ ] `api` and `postgres` still have no public domain or TCP proxy.
- [ ] Railway logs contain no credentials or full environment dumps.

Useful status-code check:

```bash
curl --silent --output /dev/null --write-out '%{http_code}\n' \
  https://REPLACE-WITH-STAGING-WEB-DOMAIN/events/definitely-missing
```

Expected result: `404`.

## Deploy the Admin Console to staging

Do this after the public staging deployment is accepted. The Admin Console is a third Railway service, `admin`, reached only through Cloudflare Access. It needs a hostname on a Cloudflare zone, because Access cannot protect a `*.up.railway.app` address. Staging uses `admin-staging.campusgamingnetwork.com`.

Work in this order. Each step leaves staging working if the next one is delayed.

### 1. Create the Access application

In Cloudflare Zero Trust, create a self-hosted Access application for the staging admin hostname, with one reusable Allow policy that names each operator's email address. Create it before the DNS record so the hostname is never reachable without it. Note the team domain and the application's audience tag; neither is a secret.

### 2. Create the `admin` service

Create an empty service named `admin`, set its variables and settings, and connect it to the `next` branch last, so the first build starts with a complete configuration.

| Admin setting        | Value                                   |
| -------------------- | --------------------------------------- |
| Root Directory       | `/`                                     |
| Dockerfile Path      | `/apps/admin/Dockerfile`                |
| Start command        | `node src/production-preflight.ts`      |
| Health-check path    | `/api/health`                           |
| Health-check timeout | `120` seconds                           |
| Restart policy       | `On Failure`, `10` restarts             |
| Custom domain        | The staging admin hostname, port `3002` |

```text
DEPLOYMENT_ENV=staging
PORT=3002
ADMIN_SITE_URL=https://REPLACE-WITH-STAGING-ADMIN-DOMAIN
ADMIN_API_INTERNAL_URL=http://api.railway.internal:8080
ADMIN_API_PROXY_SHARED_SECRET=REPLACE-WITH-STAGING-ADMIN-SHARED-SECRET
ADMIN_SESSION_COOKIE=__Host-cgn_admin_session
ADMIN_CSRF_COOKIE=__Host-cgn_admin_csrf
CLOUDFLARE_ACCESS_TEAM_DOMAIN=https://REPLACE-WITH-TEAM.cloudflareaccess.com
CLOUDFLARE_ACCESS_JWKS_URL=https://REPLACE-WITH-TEAM.cloudflareaccess.com/cdn-cgi/access/certs
CLOUDFLARE_ACCESS_AUDIENCE=REPLACE-WITH-ACCESS-AUDIENCE-TAG
R2_PUBLIC_ASSET_ORIGIN=https://REPLACE-WITH-STAGING-ASSET-DOMAIN
PUBLIC_SITE_URL=https://REPLACE-WITH-STAGING-WEB-DOMAIN
```

`ADMIN_API_PROXY_SHARED_SECRET` is a new random value of at least 32 characters. It must differ from `API_PROXY_SHARED_SECRET`. The service refuses to start if a required value is missing or unsafe, and names the variable in its log.

Add the custom domain in Railway, then create the two DNS records it asks for in Cloudflare: the CNAME, proxied, and the `_railway-verify` TXT record. The CNAME must stay proxied, because Access only applies to traffic that passes through Cloudflare.

### 3. Give the API a restricted database role

With `ADMIN_ENABLED=true` in staging or production, the API exits at startup with `Admin Console runtime database role has unsafe audit/security-event privileges` unless the role it connects as:

- does not own `audit_logs` or `admin_security_events`; and
- has `SELECT` and `INSERT` on both, and no `UPDATE`, `DELETE`, or `TRUNCATE`.

The database owner cannot pass this check, so the API and its migrations use different roles.

1. As the owner, create the runtime role. Choose a new random password and keep it out of shell history.

   ```sql
   CREATE ROLE cgn_api_runtime LOGIN PASSWORD 'REPLACE-WITH-RUNTIME-PASSWORD';
   GRANT CONNECT ON DATABASE railway TO cgn_api_runtime;
   GRANT USAGE ON SCHEMA public TO cgn_api_runtime;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cgn_api_runtime;
   REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM cgn_api_runtime;
   REVOKE UPDATE, DELETE ON audit_logs, admin_security_events FROM cgn_api_runtime;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cgn_api_runtime;
   ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cgn_api_runtime;
   ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
     GRANT USAGE, SELECT ON SEQUENCES TO cgn_api_runtime;
   ```

   The default privileges give the runtime role the same access to tables that later migrations create. A migration that adds another append-only table must revoke `UPDATE` and `DELETE` on it from this role.

2. On `api`, add `API_MIGRATION_DATABASE_URL=${{postgres.DATABASE_URL}}`, the owner's URL.
3. Change the `api` pre-deploy command so migrations run as the owner:

   ```text
   sh -c 'API_DATABASE_URL="$API_MIGRATION_DATABASE_URL" exec cgn-migrate -dir /migrations'
   ```

4. Set `API_DATABASE_URL` on `api` to the runtime role's URL, on the same private host and database.

### 4. Turn on the admin routes

Add these to `api`, with the same Access values and shared secret as `admin`:

```text
ADMIN_SITE_URL=https://REPLACE-WITH-STAGING-ADMIN-DOMAIN
ADMIN_API_PROXY_SHARED_SECRET=REPLACE-WITH-STAGING-ADMIN-SHARED-SECRET
ADMIN_COOKIE_SECURE=true
ADMIN_SESSION_COOKIE=__Host-cgn_admin_session
ADMIN_CSRF_COOKIE=__Host-cgn_admin_csrf
CLOUDFLARE_ACCESS_TEAM_DOMAIN=https://REPLACE-WITH-TEAM.cloudflareaccess.com
CLOUDFLARE_ACCESS_JWKS_URL=https://REPLACE-WITH-TEAM.cloudflareaccess.com/cdn-cgi/access/certs
CLOUDFLARE_ACCESS_AUDIENCE=REPLACE-WITH-ACCESS-AUDIENCE-TAG
```

Set `ADMIN_ENABLED=true` last and let the API redeploy. If the new deployment fails its health check, Railway keeps the previous one serving; read the deployment log, and set `ADMIN_ENABLED=false` again while you correct the cause.

### 5. Verify and bootstrap

- Opening the admin hostname redirects to the Access sign-in.
- A request sent to the Railway origin with the admin hostname, bypassing Cloudflare, answers `403`. Only `/api/health` answers `200`.
- The public site still loads.

The operator then needs a verified CGN account whose email matches their Access identity. Grant the first site administrator from a shell in the `api` service, following [22 — Admin Console access runbook](./22-admin-console-access-runbook.md#bootstrap-the-first-site-administrator).

## Put up the pre-launch page

Before the release, production can run the `web` service alone in launch mode. It serves one page at `/` that collects emails for the release announcement, and a short privacy notice at `/privacy`. Every other page redirects to `/`. The service needs no `api` or `postgres`, and no server function can reach the API while launch mode is on.

### 1. Prepare Resend

1. Create a segment named `Launch list` and copy its ID.
2. Create an API key named `CGN Launch list` with **Full access**. A sending-only key cannot add contacts. A full-access key can read and change everything in the Resend account, so set it only on this service and delete it after the announcement.
3. Check the contact limit of the Resend plan. When the list is full, the form shows an error and Sentry receives a `Resend refused a launch signup: 403` report.

### 2. Create the `web` service

In the Railway `production` environment, create `web` with the settings in [Create the `web` service and staging domain](#5-create-the-web-service-and-staging-domain), connected to branch `next`. Do not generate a Railway domain, because requests to it would skip Cloudflare's rate limit. Set:

```text
DEPLOYMENT_ENV=production
SITE_URL=https://campusgamingnetwork.com
LAUNCH_MODE=true
LAUNCH_CONTACT_EMAIL=REPLACE-WITH-A-MONITORED-ADDRESS
LAUNCH_RESEND_API_KEY=REPLACE-WITH-LAUNCH-LIST-KEY
LAUNCH_RESEND_SEGMENT_ID=REPLACE-WITH-SEGMENT-ID
SENTRY_DSN=REPLACE-WITH-CGN-WEB-SENTRY-DSN
PLAUSIBLE_DOMAIN=campusgamingnetwork.com
NODE_ENV=production
```

The privacy notice shows `LAUNCH_CONTACT_EMAIL` as the address to write to for removal from the list. The server refuses to start when a `LAUNCH_` value is missing or `LAUNCH_MODE` is anything but `true` or `false`. In Plausible, add a custom event goal named exactly `Launch signup`.

### 3. Connect the domain and limit the form

1. Follow [Add the Railway custom domain](#1-add-the-railway-custom-domain) and [Redirect `www` to the apex](#3-redirect-www-to-the-apex). Remove the old records that point at Vercel first.
2. Open the deployed page's HTML and copy the path in the form's `action`, which looks like `/_serverFn/<id>`. In Cloudflare, add a rate limiting rule where the URI path equals that path, counted per IP address, that blocks after 10 requests in 10 seconds. The web app has no rate limit of its own; the usual one is in the API. Do not match every path under `/_serverFn/`: the rule covers the whole zone, so it would also limit staging and, after launch, normal browsing. Moving or renaming the form's server function changes the path, so update the rule if that happens.
3. Submit a test address twice. Confirm that both show the same confirmation and that the address is in the `Launch list` segment once, then delete it.

### 4. Launch

1. Build the rest of production as described below, and add the remaining [production web variables](#production-web-variables). `web` stays on the launch page while `api` comes up.
2. Move `web` to branch `main`, remove the `LAUNCH_` variables, and deploy.
3. After the public acceptance checks pass, send one Resend Broadcast to `Launch list`. Include the `{{{RESEND_UNSUBSCRIBE_URL}}}` placeholder so it has an unsubscribe link.
4. Delete the segment's contacts and the `CGN Launch list` key. The privacy notice promises that the list is deleted.
5. Delete the launch form's rate limiting rule in Cloudflare.

## Backups and restore rehearsal

Railway PostgreSQL is an unmanaged database service: Railway supplies the container and platform features, while the operator remains responsible for backup policy, restore testing, monitoring, and maintenance.<sup>[[15]](#source-15)</sup>

In staging:

1. Open `postgres` → **Backups**.
2. Enable daily and weekly volume backups; monthly is also recommended.
3. Trigger a manual backup after staging data exists.
4. Restore that backup. Railway stages a replacement volume rather than applying it immediately.
5. Review the staged volume change and deploy it.
6. Confirm API `/ready`, school search, signup, and event creation.
7. Record the backup timestamp, restore duration, and validation result.

Railway's scheduled retention is currently six days for daily backups, one month for weekly backups, and three months for monthly backups. Restores are limited to the same project and environment. Wiping a volume also deletes its volume backups, so volume snapshots are not a substitute for a later off-site logical backup strategy.<sup>[[21]](#source-21)</sup>

Before production's first migration, enable the schedules and create a manual backup. Point-in-time recovery is a useful post-launch enhancement, but it is not required for the initial rehearsal.<sup>[[22]](#source-22)</sup>

## Build the production environment

Production must use its own PostgreSQL volume and its own secrets. Do not point production at staging's database or reuse its Resend key.

1. Switch to the Railway `production` environment.
2. Recreate the same `postgres`, `api`, and `web` topology. With only three services, manual mirroring is safer than syncing unreviewed staging secrets.
3. Connect `api` and `web` to branch `main`.
4. Apply the same Dockerfile, command, health-check, restart, region, watch-path, and single-replica settings used in staging.
5. Create new production secret values and set the variables below.
6. Enable Wait for CI.
7. Enable daily and weekly PostgreSQL backups; add monthly if available.
8. Trigger and retain a manual pre-launch backup.

### Production API variables

```text
DEPLOYMENT_ENV=production
API_DATABASE_URL=${{postgres.DATABASE_URL}}
API_SITE_URL=https://campusgamingnetwork.com
API_SESSION_COOKIE=cgn_session
API_COOKIE_SECURE=true
API_RESEND_API_KEY=REPLACE-WITH-PRODUCTION-RESEND-KEY
API_ACCOUNT_EMAIL_FROM=CGN Accounts <account@campusgamingnetwork.com>
API_EVENTS_EMAIL_FROM=CGN Events <events@campusgamingnetwork.com>
API_NOTIFICATIONS_EMAIL_FROM=CGN Notifications <notifications@campusgamingnetwork.com>
API_CATALOG_REFRESH_INTERVAL=24h
API_PROXY_SHARED_SECRET=REPLACE-WITH-PRODUCTION-SHARED-SECRET
ADMIN_ENABLED=false
SENTRY_DSN=REPLACE-WITH-CGN-API-SENTRY-DSN
```

### Production web variables

```text
DEPLOYMENT_ENV=production
API_INTERNAL_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}
API_SESSION_COOKIE=cgn_session
API_PROXY_SHARED_SECRET=REPLACE-WITH-PRODUCTION-SHARED-SECRET
CLOUDFLARE_ORIGIN_SECRET=REPLACE-WITH-PRODUCTION-CLOUDFLARE-SECRET
SITE_URL=https://campusgamingnetwork.com
R2_PUBLIC_ASSET_ORIGIN=https://REPLACE-WITH-PRODUCTION-ASSET-DOMAIN
SENTRY_DSN=REPLACE-WITH-CGN-WEB-SENTRY-DSN
PLAUSIBLE_DOMAIN=campusgamingnetwork.com
NODE_ENV=production
```

Deploy in the same order as staging:

1. `postgres`
2. `api` and its automatic migrations
3. temporary `seed`, confirming 6,243 imported rows, then remove it
4. `web`
5. public smoke test on the generated Railway web domain

Authenticated operations on the generated production Railway domain may be rejected because the canonical application origin is already `https://campusgamingnetwork.com`. Complete authenticated production checks after the custom domain is active.

## Connect Cloudflare and the production domain

### 1. Add the Railway custom domain

1. Open production `web` → **Settings → Networking → Custom Domain**.
2. Enter `campusgamingnetwork.com`.
3. Railway displays a CNAME target and a TXT ownership-verification record.
4. In Cloudflare DNS, add both records exactly as Railway displays them:
   - Apex CNAME (`@`) → Railway target, **Proxied** (orange cloud).
   - TXT verification record → exact Railway name and value.
5. In Cloudflare **SSL/TLS**, set encryption mode to **Full**, as Railway's Cloudflare instructions require; Railway warns that Full (Strict) does not work as intended for this integration.<sup>[[23]](#source-23)</sup>
6. Wait until Railway shows the custom domain as verified/active.

Both the CNAME and TXT records are required. A missing verification TXT record can produce a Railway 404 even when DNS resolves.<sup>[[23]](#source-23)</sup>

### 2. Add the trusted Cloudflare origin header

The application trusts `CF-Connecting-IP` only when Cloudflare overwrites a second secret header. This prevents a client connecting directly to Railway from spoofing Cloudflare's visitor-IP header.

1. In Cloudflare, open **Rules → Overview**.
2. Choose **Create rule → Request Header Transform Rule**.
3. Name it `CGN trusted origin header`.
4. Match requests where hostname equals `campusgamingnetwork.com`.
5. Choose **Set static**.
6. Set header name to `X-CGN-Cloudflare-Secret`.
7. Set its value to the exact production `CLOUDFLARE_ORIGIN_SECRET` stored on the Railway web service.
8. Deploy the rule.

Cloudflare's static operation overwrites a client-supplied header with the value defined at the edge. Request-header transform rules are available on all Cloudflare plans, although some advanced expression features vary by plan.<sup>[[24]](#source-24)</sup>

### 3. Redirect `www` to the apex

1. Add a proxied Cloudflare CNAME named `www` pointing to `@`.
2. Open **Rules → Redirect Rules → Single Redirects**.
3. Match `https://www.campusgamingnetwork.com/*`.
4. Redirect to the matching path on `https://campusgamingnetwork.com/`.
5. Use HTTP `301` and preserve the query string.

Cloudflare publishes a current dashboard example for this exact pattern.<sup>[[25]](#source-25)</sup>

### 4. Run public acceptance again

```bash
./scripts/smoke_test.sh https://campusgamingnetwork.com
```

Repeat the authenticated staging checklist using production tester accounts. Confirm Cloudflare is proxied, HTTPS works without redirect loops, and `www` retains paths and query strings while redirecting to the apex.

## Monitoring and routine operation

Railway captures application stdout/stderr plus build, deployment, HTTP, DNS, and network logs. The environment-level Log Explorer can query across services; useful filters include `@level:error` and `@httpStatus:>=500`.<sup>[[26]](#source-26)</sup>

Before launch:

- Enable Railway email and in-app notifications for failed deployments and crashes.
- Confirm the workspace billing alert reaches a monitored inbox.
- Familiarize the launch operator with service metrics and the Log Explorer.
- Add an external HTTPS uptime check for `https://campusgamingnetwork.com/api/health`, because Railway's deployment health check is not continuous monitoring.
- Watch API memory, database memory/storage, HTTP 5xx responses, and Resend delivery failures during the first launch window.
- Review cost after staging has run for one week, then right-size from measured CPU and memory rather than guesses.<sup>[[27]](#source-27)</sup>

Do not scale the API beyond one replica until rate limiting moves to a shared store. The stateless web tier can be scaled independently if traffic requires it.

## Rollback and recovery

### Web or API regression without a database change

1. Open the affected service's deployment history.
2. Select the last known-good deployment.
3. Choose **Redeploy**.
4. Confirm the configured health check passes before traffic switches.
5. Run the automated smoke test.

Railway can redeploy an earlier build with the same code and deployment configuration.<sup>[[28]](#source-28)</sup>

### Migration fails before deployment

Railway does not activate the new API when `cgn-migrate` exits nonzero. Read the pre-deploy logs, correct the unapplied migration or configuration, commit the fix, and redeploy. Do not bypass the migration command.

### A bad migration was already applied

1. Stop or limit writes if continuing would worsen the damage.
2. Restore the latest verified Railway backup.
3. Review and deploy the staged replacement volume.
4. Redeploy the last application release compatible with the restored schema.
5. Re-run readiness, school search, signup, and event creation checks.
6. Fix forward with a new numbered migration.

Never edit a migration already applied to staging or production, and do not use ad hoc production SQL as the routine migration path.

## Troubleshooting

| Symptom                                                                     | Most likely cause                                                                     | Resolution                                                                                                                   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Docker build cannot find `pnpm-lock.yaml`, `db/migrations`, or the seed CSV | Root Directory points at an app subdirectory                                          | Reset Root Directory to `/`; keep the custom Dockerfile path                                                                 |
| API pre-deploy fails with `unsafe staging configuration`                    | A strict-mode API variable is missing or invalid                                      | Correct every variable named in the log; Resend and site variables are required even for the migrator                        |
| API health check fails                                                      | API cannot reach PostgreSQL, wrong `API_DATABASE_URL`, or process did not bind `PORT` | Confirm `${{postgres.DATABASE_URL}}`, same environment/region, and do not override `PORT`                                    |
| Web reports `api_unreachable`                                               | Wrong private URL or service name                                                     | Service must be named `api`; use `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}`                                      |
| Seed logs `school seed skipped`                                             | Schools table was already populated                                                   | Treat as expected only on a rerun; investigate if a supposedly fresh environment was not empty                               |
| Resend returns 403                                                          | Key invalid, domain unverified, or From domain mismatch                               | Verify domain status, key scope, and exact sender domain<sup>[[29]](#source-29)</sup>                                        |
| Custom domain returns 404                                                   | Railway TXT record is absent or incorrect                                             | Add both Railway-provided CNAME and TXT records and wait for verification                                                    |
| Cloudflare shows too many redirects                                         | Proxy or SSL/TLS mode is incorrect                                                    | Keep apex CNAME proxied and use SSL/TLS mode Full per Railway guidance                                                       |
| Deployment never starts after a push                                        | Wrong branch, failed CI, watch path mismatch, or GitHub permissions                   | Check skipped deployments, Wait for CI, source branch, Railway GitHub App access, and watch paths<sup>[[8]](#source-8)</sup> |
| Unexpected bill growth                                                      | Both environments running, excess replicas, or public inter-service traffic           | Review usage by service, use private URLs, remove `seed`, and tune limits                                                    |

## Launch record

Copy this table into the launch issue and complete it for each environment.

| Gate                              | Staging         | Production |
| --------------------------------- | --------------- | ---------- |
| Git commit SHA                    |                 |            |
| Railway region                    |                 |            |
| API migration deployment ID       |                 |            |
| School seed log captured: 6,243   |                 |            |
| Automated smoke test passed       |                 |            |
| Authenticated checklist passed    |                 |            |
| Backup schedules enabled          |                 |            |
| Manual backup timestamp           |                 |            |
| Restore rehearsal date/result     |                 |            |
| Resend delivery verified          |                 |            |
| API/Postgres confirmed private    |                 |            |
| Cloudflare domain/header/redirect | N/A unless used |            |
| Operator and rollback owner       |                 |            |
| Final acceptance time             |                 |            |

## Sources

Provider behavior and dashboard procedures were verified against these primary sources on September 14, 2026.

1. <a id="source-1"></a>Railway. “[Working with Domains: Private domains](https://docs.railway.com/networking/domains/working-with-domains).” Accessed September 14, 2026.
2. <a id="source-2"></a>Railway. “[Using Config as Code](https://docs.railway.com/config-as-code).” Accessed September 14, 2026.
3. <a id="source-3"></a>Railway. “[CLI and Infrastructure as Code commands](https://docs.railway.com/cli).” Accessed September 14, 2026; Railway, “[Infrastructure as Code SDK](https://github.com/railwayapp/railway-ts-sdk).” Accessed September 14, 2026.
4. <a id="source-4"></a>Railway. “[Dockerfiles](https://docs.railway.com/builds/dockerfiles).” Accessed September 14, 2026; Railway, “[Deploying a Monorepo](https://docs.railway.com/deployments/monorepo).” Accessed September 14, 2026.
5. <a id="source-5"></a>Railway. “[Pricing Plans](https://docs.railway.com/pricing/plans).” Accessed September 14, 2026; Railway, “[Logs](https://docs.railway.com/observability/logs).” Accessed September 14, 2026.
6. <a id="source-6"></a>Railway. “[Cost Control](https://docs.railway.com/pricing/cost-control).” Accessed September 14, 2026.
7. <a id="source-7"></a>Railway. “[Regions](https://docs.railway.com/deployments/regions).” Accessed September 14, 2026; Railway, “[Troubleshooting Slow Deployments and Applications](https://docs.railway.com/deployments/troubleshooting/slow-deployments).” Accessed September 14, 2026.
8. <a id="source-8"></a>Railway. “[Controlling GitHub Autodeploys](https://docs.railway.com/deployments/github-autodeploys).” Accessed September 14, 2026.
9. <a id="source-9"></a>GitHub. “[About Protected Branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).” Accessed September 14, 2026.
10. <a id="source-10"></a>Resend. “[Cloudflare Domain Verification](https://resend.com/docs/knowledge-base/cloudflare).” Accessed September 14, 2026.
11. <a id="source-11"></a>Resend. “[API Keys](https://resend.com/docs/dashboard/api-keys/introduction).” Accessed September 14, 2026.
12. <a id="source-12"></a>Resend. “[How Do I Create an Email Address or Sender in Resend?](https://resend.com/docs/knowledge-base/how-do-I-create-an-email-address-or-sender-in-resend).” Accessed September 14, 2026.
13. <a id="source-13"></a>Resend. “[Does Resend Require Production Approval?](https://resend.com/docs/knowledge-base/does-resend-require-production-approval).” Accessed September 14, 2026.
14. <a id="source-14"></a>Railway. “[Environments](https://docs.railway.com/environments).” Accessed September 14, 2026; Railway, “[Isolate Staging from Production](https://docs.railway.com/guides/isolate-staging-production).” Accessed September 14, 2026.
15. <a id="source-15"></a>Railway. “[PostgreSQL](https://docs.railway.com/databases/postgresql).” Accessed September 14, 2026.
16. <a id="source-16"></a>Railway. “[SSL-enabled Postgres DB image](https://github.com/railwayapp-templates/postgres-ssl).” Accessed September 14, 2026; Railway, “[Point-in-Time Recovery](https://docs.railway.com/volumes/point-in-time-recovery).” Accessed September 14, 2026.
17. <a id="source-17"></a>Railway. “[Add a Pre-Deploy Command](https://docs.railway.com/deployments/pre-deploy-command).” Accessed September 14, 2026.
18. <a id="source-18"></a>Railway. “[Using Variables](https://docs.railway.com/variables).” Accessed September 14, 2026.
19. <a id="source-19"></a>Railway. “[Healthchecks](https://docs.railway.com/deployments/healthchecks).” Accessed September 14, 2026.
20. <a id="source-20"></a>Railway. “[Lock Down a Production Railway Project](https://docs.railway.com/guides/lock-down-production-project).” Accessed September 14, 2026.
21. <a id="source-21"></a>Railway. “[Back Up and Restore Postgres](https://docs.railway.com/guides/postgres-backups-restores).” Accessed September 14, 2026.
22. <a id="source-22"></a>Railway. “[Point-in-Time Recovery](https://docs.railway.com/volumes/point-in-time-recovery).” Accessed September 14, 2026.
23. <a id="source-23"></a>Railway. “[Working with Domains](https://docs.railway.com/networking/domains/working-with-domains).” Accessed September 14, 2026.
24. <a id="source-24"></a>Cloudflare. “[Create a Request Header Transform Rule in the Dashboard](https://developers.cloudflare.com/rules/transform/request-header-modification/create-dashboard/).” Updated May 5, 2026; Cloudflare, “[Transform Rules](https://developers.cloudflare.com/rules/transform/).” Updated August 14, 2026.
25. <a id="source-25"></a>Cloudflare. “[Redirect from WWW to Root](https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/).” Updated May 5, 2026.
26. <a id="source-26"></a>Railway. “[Logs](https://docs.railway.com/observability/logs).” Accessed September 14, 2026.
27. <a id="source-27"></a>Railway. “[Project Usage](https://docs.railway.com/projects/project-usage).” Accessed September 14, 2026; Railway, “[Right-Size CPU and Memory from Real Metrics](https://docs.railway.com/guides/right-size-cpu-memory).” Accessed September 14, 2026.
28. <a id="source-28"></a>Railway. “[Deployment Actions](https://docs.railway.com/deployments/deployment-actions).” Accessed September 14, 2026.
29. <a id="source-29"></a>Resend. “[403 Error Using a Verified Domain](https://resend.com/docs/knowledge-base/403-error-domain-mismatch).” Accessed September 14, 2026.
