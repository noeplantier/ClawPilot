# Plantier Outreach OS — Implementation Status

## Continuation checkpoint

- Working branch: `feat/plantiers-autonomous-outreach-os`.
- Starting commit: `fe3b4e2` (`OpenCode Updatings`). `HEAD` remains at this commit; the continuation changes are uncommitted.
- No reset, revert, production deployment, DNS change, or live send was performed.
- The existing five-section shell and prior outreach implementation remain in place.

## Batch 4 — CI pipeline and persisted dry-run

The backend CI job now starts isolated PostgreSQL and Redis services, applies migrations, starts the API, and starts a Celery worker subscribed to `sends`, `automation`, and `webhooks`. Its test environment explicitly sets `CI=true`, `APP_ENV=test`, `FEATURE_LIVE_SENDING=false`, and the test sink. The job runs the whole backend test tree, writes JUnit, then runs `backend/scripts/assert_pipeline_e2e.py`. That assertion requires exactly one passing result for `test_real_pipeline_through_campaign_queue_and_simulated_delivery`; missing, skipped, failed, or errored results fail the job. The workflow now runs on pull requests, pushes to this feature branch or `main`, and manual dispatch.

The required persisted test uses the real discovery/import, enrichment/scoring, service-topic selection, draft runner, review, campaign scheduling, Celery broker dispatch, dry-run outbound service, simulation webhook route, and analytics. It injects deterministic website and AI fixtures, uses a unique tenant per run, and refuses non-loopback API/database targets or database names not ending in `_test`/`_ci`. It asserts that simulated events are persisted and excluded from real delivery analytics.

**CI execution evidence:** no GitHub Actions run or artifact is available yet. The local `gh` credential was invalid, the device authorization attempt expired, and no push/PR was made. Docker is unavailable locally, so the required API + PostgreSQL + Redis + Celery integration could not run here. Running the E2E module locally with those service variables absent produced the expected `1 skipped`; CI raises on missing required configuration, and the JUnit assertion rejects a skip. The JUnit assertion itself was checked with passing and skipped reports. This is not evidence that the pipeline E2E has passed.

## Dependency security

### Backend

| Dependency | Before | After | Result |
| --- | --- | --- | --- |
| FastAPI | 0.110.1 | 0.165.2 | Declares `starlette>=1.6.0`; 1.10.0 satisfies it and passed API imports/OpenAPI checks. |
| Starlette | 0.37.2 | 1.10.0 | Outside both affected ranges; regression tests cover URL-encoded and multipart parser limits. |
| python-multipart | 0.0.24 | 0.0.31 | Updated with the parser stack. |
| PyJWT | 2.12.1 | 2.15.0 | Updated in the runtime lock. |
| cryptography | 46.0.7 | 50.0.0 | Updated in the runtime lock. |
| Test client | httpx 0.28.1 | httpx2 2.12.0 / httpcore2 2.12.0 | Starlette 1.10 test-client dependency; development-only. |

[GHSA-f96h-pmfr-66vw](https://github.com/Kludex/starlette/security/advisories/GHSA-f96h-pmfr-66vw) (multipart field memory exhaustion, affected `<0.39.2`) and [GHSA-82w8-qh3p-5jfq](https://github.com/Kludex/starlette/security/advisories/GHSA-82w8-qh3p-5jfq) (URL-encoded parser limits ignored, affected `>=0.4.1,<1.3.1`) are addressed by Starlette 1.10.0. New request-limit tests and the full backend unit suite passed. The Twilio middleware limit remains defense-in-depth, not the claimed package fix. FastAPI/Starlette resolution was not forced.

The final `pip-audit` run against the complete pinned development/runtime lock reported **no known vulnerabilities**. During remediation it found a new HTTPX2 decompression-bomb advisory fixed in 2.12.0; both HTTPX2 and its HTTP core were upgraded and the audit rerun clean.

### Frontend

- The initial lockfile audit reported 88 findings: 4 critical, 32 high, 46 moderate, and 6 low. After compatible lockfile updates and targeted overrides, the final detailed npm audit reports 47: **0 critical, 2 high, 40 moderate, 5 low**. No advisories are suppressed.
- `npm audit --omit=dev` reports **0 findings**. All remaining audited package paths are marked development-only in the lock. `react-scripts@5.0.1` is now in `devDependencies`; the optimized build contains no webpack dev-server or dev-middleware markers.
- A clean `npm ci --legacy-peer-deps` completed successfully against the final frontend lock.
- Critical findings in `cross-spawn`, `proxy-addr`, `shell-quote`, and `websocket-driver` no longer appear. The `websocket-driver` path is pinned to 0.8.3. Compatible fixes also updated CRA build dependencies, including `@svgr/webpack`, `resolve-url-loader`, and `serialize-javascript`. Zod moved from 3.24.4 to 4.6.7; affected form schemas were adapted and the frontend tests/build pass.

Two high npm findings remain in the CRA 5 development dependency tree:

| Package/advisory | Reachability and exposure | Mitigation and remaining risk |
| --- | --- | --- |
| `webpack-dev-server` 4.15.2; includes [GHSA-f5vj-f2hx-8m93](https://github.com/webpack/webpack-dev-server/security/advisories/GHSA-f5vj-f2hx-8m93) and related WDS advisories | Used only when the local CRA development server runs; not part of production bundles. Cross-site browser requests can still target loopback services. | GHSA-f5vj-f2hx-8m93 is patched at WDS 5.2.6, but CRA 5 requires WDS 4. A WDS 5.2.7 override was tested and failed CRA startup compatibility, so it was removed. Development binding is constrained to `127.0.0.1`; the WDS 4 server compiled successfully on loopback. The development-only CSRF/source exposure remains until the CRA toolchain can be migrated safely. |
| `webpack-dev-middleware` 5.3.4; [GHSA-g84c-rxfj-3j2c](https://github.com/advisories/GHSA-g84c-rxfj-3j2c) | Development-only path traversal applies when `publicPath` lacks a trailing slash. CRA's configured `publicUrlOrPath` is `/` in this app. | Patched versions are 7.4.6/8.3.0 with no 5.x backport; CRA 5 uses the 5.x middleware. The current slash-terminated path avoids the affected condition, but npm continues to report the vulnerable package and an upgrade/migration is still required. |

The other 45 findings are moderate (40) or low (5), and every lockfile path is `dev:true`. Three moderate entries are direct development tools (`@craco/craco`, ESLint, and `react-scripts`); the rest are transitive Jest/Babel/ESLint/Workbox and development-server dependencies. They run only during local development, lint, test, or build; exploitability depends on the affected tool and input, with the WDS-facing paths carrying the local-browser exposure described above. The npm report proposes a major CRA replacement for 38 moderate entries, both high entries, and all five low entries; it proposes a major CRACO downgrade for one moderate entry and has one remaining transitive moderate with a compatible fix. The compatible `npm audit fix` pass already removed the other semver-safe candidates. The remaining recommendations were not forced because CRA/CRACO compatibility is unverified; these findings remain visible and need a planned toolchain migration.

The final branch-specific GitHub Dependabot list remains unavailable: `gh auth status` reports the local credential invalid. The repository's reported 255 alerts (8 critical, 122 high, 99 moderate, 26 low) were for the default branch and are not attributed to this branch. Do not treat the local npm/pip audit as a replacement for the pending authenticated Dependabot inspection.

## Validation results

- Backend unit suite, final Python lock: **914 passed**, one existing `crypt` deprecation warning. Loopback access was required for the suite's local fake-server tests.
- Frontend Jest: **71 suites / 565 tests passed**. A prior concurrent run had one timing timeout; the isolated rerun passed.
- Frontend lint: passed with **0 errors and 9 existing warnings**.
- Frontend production build: passed. Static artifact scan checked 41 JavaScript bundles and found no dev-server markers.
- CRA development server: WDS 4 compiled successfully and reported `http://127.0.0.1:3001`; it was stopped after the local check.
- Backend Black: passed (300 files). isort: passed (13 files skipped). flake8: passed.
- Informational mypy: **43 errors in 26 files**, consistent with the existing CI `continue-on-error` policy.
- Local persisted pipeline E2E: **skipped**, not passed, because PostgreSQL/Redis/API and sender test configuration are unavailable locally. The full backend API/integration tree and its Celery E2E remain for the configured CI run.
- Celery Beat timing, Redis/worker failure recovery, and inbox synchronization were not verified in this batch; the configured E2E exercises a broker-backed dispatch once services are available.
- FastAPI/Starlette smoke validation generated OpenAPI successfully (163 paths); parser regression tests also passed in the backend unit run.

## Files changed in Batch 4

- CI: `.github/workflows/ci.yml`.
- Backend dependency inputs/locks: `backend/requirements.in`, `backend/requirements.txt`, `backend/requirements-dev.in`, `backend/requirements-dev.txt`.
- Backend implementation: `backend/celery_app.py`, `backend/models.py`, `backend/routes/outbound.py`, `backend/server.py`, `backend/services/draft_runner.py`, `backend/services/outreach_os/channels.py`, `backend/services/outreach_os/dispatch.py`, `backend/services/request_limits.py`, `backend/tasks/campaign_tasks.py`.
- Backend tests/tooling: `backend/scripts/assert_pipeline_e2e.py`, `backend/tests/test_outbound_dispatch.py`, `backend/tests/test_outreach_pipeline_e2e.py`, `backend/tests/unit/test_outreach_channels_limits.py`, `backend/tests/unit/test_request_limits.py`.
- Frontend: `frontend/.env.example`, `frontend/craco.config.js`, `frontend/package.json`, `frontend/package-lock.json`, `frontend/src/components/layout.test.jsx`, `frontend/src/lib/importForm.js`, `frontend/src/lib/sections.js`, `frontend/src/lib/sourcesForm.js`.

## Remaining blockers and next action

1. Restore local GitHub CLI authentication using the existing local credential flow, then push this feature branch or open/update its pull request. Inspect the backend JUnit artifact and require the persisted pipeline case to pass; no CI run has occurred yet.
2. Retrieve branch-specific Dependabot alerts after auth is restored. Keep the WDS 4/WDM 5 findings visible and plan a compatible CRA toolchain migration or formally assess them with the owner.
3. Complete real provider readiness and the separate owner-gated 10/10 email, 10/10 opted-in WhatsApp, webhook, and security sign-off checks. No credentials were added and no provider was contacted in this batch.
4. Verify Celery Beat execution/recovery and inbox synchronization in an isolated service environment; the one-shot pipeline task does not prove those schedules.

**Deployment gate: BLOCKED.** No deployment, DNS changes, live sends, or real campaigns were performed. Critical/high security sign-off and real delivery verification remain incomplete.
