# Analytics (`/app/analytics`)

Every figure is a count the server recorded. Nothing is estimated, and a missing figure stays missing.

## `GET /api/analytics/performance?days=30` (7 to 90)
- **Sends**: the dispatch ledger (`outbound_messages`), **real sends only** (`dry_run = false`), over the window, by dispatch day (UTC).
  - *Accepted* = the provider took the message (`sent`, `replied`, `bounced`). It is **not** « delivered »: no delivery proof is recorded.
  - *Unknown outcome* (`sending`) is counted apart, never as sent, and never retried automatically.
  - Rates: reply = replied / accepted, bounce = bounced / accepted, failure = failed / (accepted + failed). With a zero denominator the
    rate is `null` and the page says « pas encore de donnée », never 0 %.
- **Refusals**: the most frequent provider errors (already masked when stored: no address, no token). The page explains the known ones
  (`failureText`) and shows the others in the provider's own words.
- **Pipeline**: leads per CRM stage, in the server's order; win rate = won / (won + lost), `null` while no deal is closed.
- **New leads per day**: leads created in the window (any origin).
- Pure logic in `services/outreach_os/analytics.py` (unit-tested), counts in `repositories/analytics_repo.py`, read in parallel sessions.

## Older send paths
`GET /api/analytics/overview` keeps the campaigns' counters and the countries (the older paths: unit and batch sends, campaigns). The page
shows them in a folded « Anciens envois et territoires » block. The two ledgers are never added together (that could count a send twice).

## Rollback
No migration and no new environment variable. Revert the PR.
