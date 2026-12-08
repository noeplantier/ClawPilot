# Plantiers - OutreachOS

> Formerly *ClawPilot*. Technical identifiers that would break a running deployment (database and Render service names, `clawpilot` in `docker-compose.yml` and CI) keep the old spelling until a planned infrastructure migration; see `backend/tests/unit/test_branding.py`.

B2B lead-generation and multi-channel outreach platform: lead ingestion, scoring,
email/WhatsApp sequences, CRM pipeline, analytics, and automation — built to run
autonomously with human oversight.

## Stack

- **Backend**: Python 3.12, FastAPI, SQLAlchemy 2.0 (async) + Alembic, PostgreSQL
- **Frontend**: React 19, React Router, Tailwind, Radix UI
- **Jobs**: Celery + Redis — three queues (`sends`, `automation`, `webhooks`), per-channel
  rate limits, timezone-aware send windows, and beat-scheduled automation (rescoring,
  stopping unqualified sequences, reactivating dormant leads)
- **Email / WhatsApp**: SendGrid, Twilio (WhatsApp Business Platform BSP)
- **Contributing**: see [`CLAUDE.md`](CLAUDE.md) for architecture rules, compliance
  rules, lint/test commands and the branch/commit conventions

## Repository layout

```
backend/
  server.py            FastAPI entry point
  routes/               HTTP endpoints (one file per domain)
  repositories/         The only layer that touches SQLAlchemy directly
  db/
    models/             SQLAlchemy ORM models (19+ tables)
    base.py, session.py Declarative base, async engine/session
  alembic/              Migrations
  services/              SendGrid/Twilio/AI wrappers, scoring, templating, scheduler
  celery_app.py          Celery app + beat schedule
  tasks/                 Celery tasks (sends, automation, webhooks)
  scripts/
    seed_demo.py           local demo account + sample data (idempotent, dev only)
    gen_schema_doc.py      regenerates docs/schema.md from the ORM models
  tests/                 Backend integration test suite (pytest)
frontend/
  src/                   React app (pages, components, contexts, lib)
render.yaml             Render Blueprint (API, worker, beat, Postgres, Redis)
docker-compose.yml       Postgres, Redis, Mailpit, backend, worker, beat
.github/workflows/ci.yml Lint, migration check, tests, build, deploy
```

## Local development

### Option A — Docker Compose

```bash
cp backend/.env.example backend/.env      # fill in secrets as needed
docker compose up --build
cd backend && alembic upgrade head        # first run only
docker compose exec backend python -m scripts.seed_demo   # optional demo account
```

Backend: http://localhost:8000/api/health · Mailpit (test emails): http://localhost:8025

### Option B — native (Postgres/Redis installed locally)

```bash
# Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt           # runtime + lint + tests (CI uses the same file)
cp .env.example .env                      # set DATABASE_URL, JWT_SECRET, ...
alembic upgrade head
python -m scripts.seed_demo                # optional demo account
uvicorn server:app --reload

# Background jobs (separate shells) — needed for scheduled sends and automation
celery -A celery_app worker -Q sends,automation,webhooks -l info
celery -A celery_app beat -l info

# Frontend (separate shell)
cd frontend
cp .env.example .env
npm install --legacy-peer-deps            # pre-existing date-fns/react-day-picker peer conflict
npm start
```

## Dependencies

| File | Role |
|---|---|
| `backend/requirements.in` | The ~20 **direct** runtime dependencies, one comment each saying why. The only file to edit by hand. |
| `backend/requirements.txt` | Production lock (61 packages): what the Docker image installs. Generated and tested, never edited by hand. |
| `backend/requirements-dev.in` / `requirements-dev.txt` | Adds pytest, requests, httpx, black, isort, flake8, mypy. Used by CI and local development, never in the image. |

Rule: a package is added only if code imports it or a runtime needs it, with the reason in the `.in` comment. To change one,
edit the `.in` file, then regenerate the locks in clean virtualenvs and run the whole suite on them:

```bash
python3 -m venv /tmp/rt  && /tmp/rt/bin/pip  install -r requirements.in     && /tmp/rt/bin/pip  freeze --exclude pip --exclude setuptools --exclude wheel
python3 -m venv /tmp/dev && /tmp/dev/bin/pip install -r requirements-dev.in && /tmp/dev/bin/pip freeze --exclude pip --exclude setuptools --exclude wheel
# keep the 2-line header of each lock file, replace the rest, then: alembic upgrade head && alembic check && pytest tests/
```

The previous `pip freeze` of ~130 packages (LLM SDKs, `boto3`, `stripe`, `pandas`, `numpy`, `huggingface_hub`, `litellm`, `openai`,
`google-*`, `jq`, `s5cmd`, …) was not imported by any code and was removed. The AI composer needs no SDK: it calls any
OpenAI-compatible provider over HTTPS with `requests` (see `AI_PROVIDER` below); without a provider it refuses and says why.

## Environment variables

See [`backend/.env.example`](backend/.env.example) and
[`frontend/.env.example`](frontend/.env.example) for the full list. Nothing is
required to boot except `DATABASE_URL` and `JWT_SECRET`. An integration that is not configured refuses to act and says what to
set (Settings > Integrations): nothing is ever recorded as sent, generated or found unless it really happened.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL (`postgres://` / `postgresql://` are auto-converted to the asyncpg driver; `sslmode=` is translated to asyncpg's `ssl=`). On Supabase use the **session pooler** address, see `docs/supabase.md` |
| `DB_POOL_PRE_PING` | `false` by default: no `SELECT 1` before every request (one network round trip saved per call). Set `true` only if the database host drops idle connections before `DB_POOL_RECYCLE_SECONDS` |
| `DB_POOL_RECYCLE_SECONDS` | `180` by default: a pooled connection older than this is replaced before use |
| `OVERPASS_ENDPOINTS` | Optional, comma separated Overpass URLs replacing the public servers (a self-hosted instance). Empty = the built-in public list |
| `OVERPASS_RELAY_URL` | Optional, an `https` URL of an Overpass-compatible relay tried first (the Netlify function of this application: `https://<your-site>/relay/overpass`, see `docs/map-search.md`). Empty = no relay |
| `JWT_SECRET` | Signs access tokens — generate with `openssl rand -hex 32` |
| `APP_ENV` | `production` makes `scripts/seed_demo.py` refuse to run |
| `CORS_ORIGINS` | Comma-separated allowed origins (default `http://localhost:3000`; never `*`) |
| `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`, `REDIS_URL` | Redis for Celery |
| `EMBEDDED_WORKER` | Free-plan option, off unless exactly `1`: `start.sh` also runs the Celery worker and its beat inside the API container (needs `CELERY_BROKER_URL`, else nothing starts and the log says so). See `docs/deployment.md` |
| `EMBEDDED_WORKER_QUEUES`, `EMBEDDED_WORKER_LOGLEVEL` | Queues the embedded worker consumes (default `sends,automation,webhooks`) and its log level (default `info`) |
| `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL` | E-mail for CRM messages and campaigns when SMTP is not used (refused, not simulated, when unset) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | WhatsApp (refused, not simulated, when unset) |
| `TWILIO_WEBHOOK_URL` | Exact public URL Twilio calls (e.g. `https://api.example.com/api/webhooks/twilio`); used to verify `X-Twilio-Signature` |
| `SENDGRID_WEBHOOK_PUBLIC_KEY` | Verification key for `X-Twilio-Email-Event-Webhook-Signature` on `POST /api/webhooks/sendgrid` |
| `OUTREACH_SENDER_NAME`, `_COMPANY`, `_ADDRESS`, `_EMAIL` | Sender identity printed in the footer of every e-mail; all four required, no default |
| `OUTREACH_SENDER_WHATSAPP` | Optional: the WhatsApp number printed in the footer next to the e-mail address (nothing is printed when unset) |
| `PUBLIC_BASE_URL` | Public API URL (https in production), used in unsubscribe links |
| `FEATURE_PROSPECT_IMPORT` | `true` lets owners/admins import a prospect list (CSV/JSON); off by default |
| `FEATURE_LIVE_SENDING`, `FEATURE_EXTERNAL_SOURCES` | Dangerous capabilities, off unless `true`. Live sending = real e-mail over SMTP (below). External sources = the **Sources** page (`docs/sources.md`), the **Map search** page (live OpenStreetMap places, see `docs/map-search.md`) and the opt-in "check websites" of a list import: each company's own public homepage is fetched (`robots.txt` respected, identified User-Agent, platforms and non-public addresses refused, 25 sites max per import). Enabling it is your attestation that this is permitted for the sites concerned |
| `RESEND_API_KEY` | Resend's API (HTTPS, port 443), used first when set (before Brevo and SMTP): the real e-mail channel where outbound SMTP ports are closed (free Render instances). Sender = `OUTREACH_SENDER_EMAIL`, on a domain verified in Resend; the free plan caps the daily volume |
| `RESEND_WEBHOOK_SECRET` | Signing secret of the Resend webhook (Resend › Webhooks, `whsec_…`) posted to `/api/webhooks/resend` with the events `email.bounced` and `email.complained`: permanent bounces and complaints reach the app (Resend keeps the bounce reports, IMAP never sees them). Production refuses unsigned events |
| `BREVO_API_KEY` | Brevo's transactional API (HTTPS, port 443), used before SMTP when set: the real e-mail channel where outbound SMTP ports are closed (free Render instances). Sender = `OUTREACH_SENDER_EMAIL`, verified in Brevo |
| `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_SECURITY`, `SMTP_PORT` | The real e-mail channel. The first three are required; `SMTP_SECURITY` is `starttls` (587, default) or `ssl` (465); TLS is verified and mandatory |
| `IMAP_HOST`, `IMAP_USERNAME`, `IMAP_PASSWORD`, `IMAP_PORT`, `IMAP_FOLDER` | Reads replies, hard bounces and STOP from the sending mailbox (TLS only, port 993, folder `INBOX` by default). The first three are required; without them nothing is read. Run by beat every 5 minutes where a worker exists, or by `POST /api/outbound/sync-inbox` |
| `OUTREACH_SANDBOX`, `OUTREACH_LIVE_ALLOWLIST`, `OUTREACH_LIVE_PHONES` | While the sandbox is on, only the allowlisted addresses/`@domains` receive e-mail and only the listed numbers (E.164, comma separated, no spaces) receive WhatsApp. The sandbox is on unless set to `false`; an empty list allows nobody. `POST /api/outbound/test-whatsapp` only reaches `OUTREACH_LIVE_PHONES` |
| `FEATURE_AUTOMATION_MAX` | `true` makes the bounded automatic mode available (`docs/automation-max.md`); **off by default**. It sends nothing by itself: each use needs an explicit mandate (zone, template, caps, expiry) activated by an owner, and it can be revoked at any time |
| `FEATURE_DEMO_DATA` | `true` offers the built-in demo directory (fictional businesses) as a source; off by default so only real data is shown |
| `OUTREACH_TEST_SINK` | Automated tests only: records sends in-process (ids start with `sink:`) instead of calling a provider. Ignored when `APP_ENV=production` |
| `OUTREACH_SOURCE_TTL_DAYS`, `OUTREACH_FIT_TTL_DAYS`, `OUTREACH_INTENT_TTL_DAYS`, `OUTREACH_MIN_FIT_SCORE` | Eligibility of the commercial map (`docs/eligibility.md`): a source and a fit score older than 30 days, or a fit score below 60, send a prospect back to *To enrich*; an observed intent older than 30 days stops counting as Hot. Defaults 30 / 30 / 30 / 60 |
| `SEND_KILL_SWITCH` | `true` halts every send immediately (dispatch, SMTP test, SendGrid, Twilio) |
| `AI_PROVIDER` | AI composer: `groq`, `gemini`, `mistral` or `custom`. No default: you choose who receives the recipient's name and company. Unset, the composer refuses with the reason (no canned text) |
| `AI_API_KEY` | The provider's key (a free one exists at Groq and Mistral). Never shown, never logged |
| `AI_MODEL` | Optional: replaces the provider's default model |
| `AI_MODEL_LIGHT` | Optional: a lighter model of the same provider, used for short messages (the « Rapide » writing model); Groq defaults to `openai/gpt-oss-20b`, other providers use `AI_MODEL` unless it is set. If it is unknown or retired, the message is asked once from `AI_MODEL` |
| `AI_BASE_URL` | Only with `AI_PROVIDER=custom`: the API root (`https://…/v1`), with `AI_MODEL` |
| `CREDITS_PER_DAY` | AI credits per day (Europe/Paris), default `100`: a spend over it is refused before any provider call (`docs/cost-control.md`) |
| `CREDITS_PER_SESSION` | AI credits per 5-hour session, default `30` |
| `VITE_BACKEND_URL` (frontend) | API base URL. Existing `REACT_APP_BACKEND_URL` deployments remain supported as a fallback. |

## OutreachOS: local prospect journey (dry-run, no network)

Fixture directory → normalisation → deduplication → signals → explainable score → human review → e-mail draft.
Nothing is sent by default: `FEATURE_LIVE_SENDING` is off and the channel adapter is a dry-run one that never opens a socket
(real SMTP sending is opt-in, see below). Design: [`docs/architecture.md`](docs/architecture.md);
rules: [`docs/compliance.md`](docs/compliance.md), [`docs/threat-model.md`](docs/threat-model.md),
[`docs/cost-control.md`](docs/cost-control.md), [`docs/deployment.md`](docs/deployment.md),
[`docs/integrations.md`](docs/integrations.md) (the real status of every integration shown in Settings, the variables to set, read-only live tests).

```bash
cd backend
export OUTREACH_SENDER_NAME="Your Name" OUTREACH_SENDER_COMPANY="Your Company" \
       OUTREACH_SENDER_ADDRESS="1 rue Fictive, 69000 Lyon" OUTREACH_SENDER_EMAIL=you@example.com   # drafts need these
alembic upgrade head && python -m scripts.seed_demo && uvicorn server:app --port 8000 &
TOKEN=$(curl -s localhost:8000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"demo@outreachos.example","password":"Demo12345!"}' | python -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')
H="Authorization: Bearer $TOKEN"
curl -s -X POST localhost:8000/api/prospects/discovery/run -H "$H" -H 'content-type: application/json' -d '{}'   # 9 listings → 7 prospects
curl -s localhost:8000/api/prospects -H "$H"                                    # ranked by score
curl -s localhost:8000/api/prospects/<id> -H "$H"                               # sources, signals + evidence, score breakdown
curl -s -X POST localhost:8000/api/prospects/<id>/review -H "$H" -H 'content-type: application/json' -d '{"decision":"approve"}'
curl -s -X POST localhost:8000/api/prospects/<id>/drafts -H "$H"                # dry-run draft (idempotent)
```

Endpoints (`/api/prospects`): `discovery/run`, list, detail, `review`, `rescore`, `drafts`, `drafts/{id}/review`, `events`
(audit history), `erase`, `suppressions`, `score-config`, `settings`; public `GET|POST /api/unsubscribe/{token}`.
The score is 0–100; a signal is `detected`, `not_detected` or `unknown`, and only `detected` adds points — a missing
observation never counts against a prospect. See the screens below.

### Screens

Sign in: the sidebar has six entries (Vue d’ensemble, Prospection, Leads, Batches, Outreach, Pilotage); the screens of each are the tabs at the top of its content (`frontend/`, React in JavaScript).

| Screen | Route | What it shows |
|---|---|---|
| Prospects | `/app/prospects` | Real list ranked by score, filters (review status, minimum score), per-status counts, "Run discovery (dry-run)" |
| Prospect detail | `/app/prospects/:id` | Review decision, **score justification** (per-signal state, weight, points, evidence, config version), signals, drafts (prepare, approve, dispatch), **provenance** of every source, **history** (decisions, drafts, message events), erasure |
| Review queue | `/app/prospects/review` | One pending prospect at a time, best score first, with its evidence: approve, reject or skip |
| Sending | `/app/sending` | Mode and kill-switch state, counts and next allowed time, limits form, pause/resume, dispatched messages with simulate-reply/bounce |

Nothing on these screens is a placeholder: every number comes from the API, and an empty list says so and what to do
("not scored" is shown instead of 0 when a prospect was never scored). `unknown` signals are shown as unknown and never count
against a prospect. Deciding, dispatching and changing limits are disabled for non-owner/admin roles (the API enforces it too).

```bash
cd frontend && cp .env.example .env && npm start          # VITE_BACKEND_URL=http://localhost:8000
npm run lint && npm test -- --watchAll=false && npm run build
```

### Controlled e-mail dispatch (dry-run)

An approved draft can be *dispatched* through a `ChannelAdapter`: the dry-run adapter by default (the "send" is recorded and
nothing leaves the process), the SMTP adapter when `FEATURE_LIVE_SENDING=true`. Order of checks: kill switch → account pause → draft and prospect approved → not suppressed,
not opted out → draft carries sender identity, data origin and unsubscribe link → send limits → adapter. A draft produces at
most one message (idempotent). Every refusal is audited, even though the call returns 4xx.

```bash
curl -s -X POST localhost:8000/api/outbound/dispatch -H "$H" -H 'content-type: application/json' -d '{"draft_id":"<id>"}'
curl -s localhost:8000/api/outbound/status -H "$H"                       # counts, next allowed time, what blocks
curl -s -X PUT localhost:8000/api/outbound/limits -H "$H" -H 'content-type: application/json' \
  -d '{"max_per_day":20,"max_per_hour":10,"min_delay_seconds":60}'      # defaults are 20 / 100 / 60
curl -s -X PUT localhost:8000/api/outbound/limits -H "$H" -H 'content-type: application/json' -d '{"sending_paused":true}'
curl -s -X POST localhost:8000/api/outbound/<message_id>/simulate -H "$H" -H 'content-type: application/json' \
  -d '{"event":"replied","text":"STOP"}'                                # or {"event":"bounced"}
```

- **Limits** (per organisation, per day in the organisation's timezone): daily cap, rolling hourly cap, minimum delay.
  Over a limit ⇒ `429` with `retry_at` and `Retry-After`.
- **Pause** (`sending_paused`) ⇒ `423`. **`SEND_KILL_SWITCH=true`** (environment, applies to everyone, no database needed)
  refuses dry-run dispatch **and** the existing SendGrid and Twilio senders.
- **One gate for every path.** The same pause and limits apply to the single send (`POST /api/messages/email|whatsapp`),
  the batch sends, a campaign step (`run-step`), `launch` and the Celery send tasks (`services/send_gate.py`). All paths
  count toward the same daily/hourly caps, so changing path never resets them, and a per-organisation lock stops parallel
  requests from overshooting. A single send over a limit answers `423`/`429` like the dispatch; a batch or campaign step
  stops at the first refusal and reports `dispatched`, `not_attempted` and `blocked` (nothing is queued behind your back);
  a Celery task is rescheduled for when the limit frees up. `launch` really sends the first step (it used to display
  invented sent/opened/replied/converted figures): the counters only ever reflect real attempts.
- **Bounce** (simulated) suppresses the address. **Reply**: a STOP-style reply opts the prospect out immediately; any
  other reply is only recorded. Real providers will drive the same code from their webhooks.
- Every message carries `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 8058) next to the link in the body.
- `FEATURE_LIVE_SENDING=true` **without complete SMTP settings is refused** (`501`) rather than silently falling back.

Endpoints (`/api/outbound`): `dispatch`, list, detail (with events), `simulate` (dry-run only), `limits` (GET/PUT), `status`,
`test-send`.

### Individual campaign (100 personalised e-mails)

**Outreach › Campagne individuelle** (`/app/launch`, API `/api/launches`) prepares a campaign where every recipient gets his own message:
up to 100 distinct establishments (duplicates, suppressed, bounced, replied, other-campaign and unauthorised contacts excluded, each with
its reason), one AI draft per recipient from the existing draft flow, a review (evidence used, channel authorisation, blockers: unresolved
variables, unsourced facts), then **Planifier les messages approuvés**. Nothing is sent while preparing: each planned message goes through
the common dispatch with every gate checked again at its own send time (kill switch, pause, limits, send window, suppression, reply,
sandbox, allowlist), is never retried after an unclear provider result, and is tracked honestly (planned / accepted by SMTP / failed /
reply / opt-out; never "delivered"). With a Hostinger SMTP, a scraped contact without opt-in is **not** authorised to receive a campaign:
an available quota is not an authorisation. A worker and the Beat must run (`EMBEDDED_WORKER=1` on a free plan). Full flow, gates and
exact UI actions: [`docs/campaign-launch.md`](docs/campaign-launch.md).

### Tests

`cd backend && pytest tests/` (server running, see `.github/workflows/ci.yml`); `cd frontend && npm test -- --watchAll=false`;
**E2E** (Playwright, real API and PostgreSQL, dry-run, no external provider calls): start the API, `VITE_BACKEND_URL=http://localhost:8000 npm run build`,
then `npm run e2e` in `frontend/` (set `PW_CHROMIUM` to a Chromium binary if the browser is not installed with `npx playwright install chromium`).
Login is rate limited (10 failures per address per 15 min), see `docs/deployment.md`.

### Dashboard

`GET /api/dashboard/overview` (any member) feeds the home page: KPIs (prospects, average score, sent today, replies, bounces,
unsubscribed), a 14-day sends/replies series (UTC), latest prospects and detected signals, campaign health, limits & compliance
(quota left, kill switch, pause, sandbox allowlist, SMTP) and the latest replies. Every figure is computed from stored rows; `null`
means "nothing known yet" and is shown as an em dash, never as 0 (an average score, or a rate with nothing sent). The page refreshes
every 30 s while visible; an owner/admin can pause or resume sending from it. Replies and bounces only exist for dry-run
(simulated) messages or what you record by hand: real mailbox/webhook tracking is not wired, and the Inbox says so.

### Import your own prospect list (opt-in)

`FEATURE_PROSPECT_IMPORT=true`, then *Prospects → Import a list* (or `POST /api/prospect-imports`, owner/admin). CSV (`,` or `;`) or JSON,
up to 1000 rows / 2 MB; columns `name` (required), `email`, `phone`, `website`, `address`, `postcode`, `city`, `category`,
`description`, `hours`, `last_updated`, `external_id`, `source_url` (French aliases accepted). Two steps: **preview** (default, writes
nothing: valid rows, errors by row number, duplicates merged, addresses on the do-not-contact list, what would be created/updated)
then the import, which needs `attestation: true`, a free-text **origin** and a **legal basis**, recorded with the file's SHA-256 in
`prospect_import_batches` (the rows themselves are not kept in the batch; each prospect's provenance is its `prospect_sources` row, whose
`source_name` is `import:<batch>`). Imported prospects are deduplicated against existing ones, skip suppressed identities, and enter as
`pending` human review. **An empty cell is UNKNOWN, never a finding** (no "no website" claim from a blank column), and nothing is
fetched from the web, so site signals stay UNKNOWN until a sanctioned enrichment exists. Nothing is sent by importing.

### Real e-mail over SMTP (opt-in)

Set `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `OUTREACH_SENDER_EMAIL` (e.g. `founder@plantiers.com`) and
`FEATURE_LIVE_SENDING=true`. Real sending then stays in a **sandbox**: only `OUTREACH_LIVE_ALLOWLIST` can receive anything
until `OUTREACH_SANDBOX=false` is set on purpose. Check the connection first with
`POST /api/outbound/test-send {"to": "founder@plantiers.com"}` (sender's own address or allowlist only; owner/admin).
The message row is written as `sending` and committed **before** the SMTP call (at most once: a message left in `sending` has an
unknown outcome and is never resent by the system); a clean failure is `failed` and the draft can be dispatched again.
Full procedure (SPF/DKIM/DMARC, kill-switch drill, known limits): [`docs/go-live-email.md`](docs/go-live-email.md).
The legacy Messages/campaign paths use SMTP first (when live sending is on and SMTP is set, sandbox allowlist applied), then
SendGrid; with neither they refuse and say so. `POST /api/outbound/test-whatsapp {"to": "+33612345678"}` does the same for WhatsApp
(only to `OUTREACH_LIVE_PHONES`).
Go-live requirements are in [`docs/deployment.md`](docs/deployment.md).

Tests: `pytest tests/unit` runs offline with no server or database; `pytest tests/test_outreach_prospects.py` is the end-to-end
journey against a running server (needs the `OUTREACH_SENDER_*` variables above on the server).

## Webhook security

`POST /api/webhooks/twilio` verifies `X-Twilio-Signature` with `TWILIO_AUTH_TOKEN` and returns
403 otherwise, so nobody can forge replies or STOP opt-outs. It fails closed: with `APP_ENV=production`
and no token, every call is rejected. Without a token outside production (local mock mode) calls are
accepted unsigned, with a warning in the log. Set `TWILIO_WEBHOOK_URL` to the exact URL configured in
Twilio — behind a proxy the URL the app sees differs from the one Twilio signed.
`POST /api/webhooks/sendgrid` follows the same rule with SendGrid's ECDSA signature: set
`SENDGRID_WEBHOOK_PUBLIC_KEY` (Mail Settings → Event Webhook → Signature Verification). Until you do, it rejects
every call in production — no SendGrid account is needed to run the app, only to receive its events.

## Settings page

Settings shows the live configuration of the server (`GET /api/settings/integrations`): the AI composer is configured only if
`AI_PROVIDER` and `AI_API_KEY` are valid (otherwise it refuses, and the page says why; "TEST NOW" asks the provider for its
model list, which proves the key and the model without generating anything); SendGrid, Twilio, prospect outreach (dry-run / live / kill switch / sender identity) and
webhook signatures are each computed, and a banner lists the environment variables still missing. No status is hard-coded,
and no secret is ever returned.

## Demo account

New accounts start **empty**. For local development, `python -m scripts.seed_demo`
(from `backend/`) creates `demo@outreachos.example` / `Demo12345!` with sample leads and campaigns.
It is idempotent and refuses to run with `APP_ENV=production`. The demo login goes through the
real `/api/auth/login` — there is no client-side bypass.

## Database schema

[`docs/schema.md`](docs/schema.md) is generated from the ORM models:
`cd backend && python -m scripts.gen_schema_doc` (`--check` fails if it is stale).

## Tests

```bash
cd backend
# start the API first (uvicorn or docker compose), then:
REACT_APP_BACKEND_URL=http://localhost:8000 pytest tests/ -v
```

The suite is HTTP-integration style — it hits a running server, it does not use
`TestClient`/mocks. `.github/workflows/ci.yml` starts the server itself before
running it.

## Database migrations

```bash
cd backend
alembic revision --autogenerate -m "description"   # after changing db/models/
alembic upgrade head
alembic check                                       # verify no model/migration drift
```

## Deployment

- **Frontend**: Netlify, configured by [`netlify.toml`](netlify.toml) at the repo root (base `frontend`, publish
  `build`). Leave the UI "Base directory" empty or set it to `frontend`, and set `VITE_BACKEND_URL` in the
  site's environment variables.
- **Backend**: Docker image via `backend/Dockerfile`, deployed to Render. CI
  triggers a deploy on every push to `main` via `RENDER_DEPLOY_HOOK_URL` (repo
  secret) once tests and the frontend build pass.
- [`render.yaml`](render.yaml) is a Render Blueprint: API, Celery worker, Celery beat,
  PostgreSQL and Redis. `alembic upgrade head` runs as the API's pre-deploy command.
  Secrets (`SENDGRID_*`, `TWILIO_*`, `CORS_ORIGINS`) are `sync: false` — set them in the dashboard.

## Status & roadmap

Implemented: Postgres schema, consent tracking and enforcement, weighted lead scoring,
Celery-based throttled sends with send windows, CRM (notes, tasks, tags, kanban),
real analytics. See [`memory/PRD.md`](memory/PRD.md) for the detailed history.

Next: automatic prospect sourcing for local businesses, digital-gap scoring, per-vertical
email sequences with reply detection, and an inbox view — broken down into short,
independent work sessions in [`docs/cloud-sessions.md`](docs/cloud-sessions.md).
