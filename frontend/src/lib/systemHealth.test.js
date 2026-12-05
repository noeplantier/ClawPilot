import { checks, coolingLine, jobRunsLine, jobsLine, overallOf, overview, probeLine } from "@/lib/systemHealth";

const REPORT = (over = {}) => ({
  database: { ok: true, kind: "supabase_session_pooler", port: "5432", latency_ms: 12 },
  migrations: { ok: true, current: "a8c4d5e6f7b9", head: "a8c4d5e6f7b9" },
  cache: { ok: true, live_entries: 1 },
  public_page_cache: { ok: true, live_entries: 2 },
  workers: { ok: true, active_count: 1, automation_queue: true },
  beat: { ok: true, last_tick_at: "2026-10-25T00:00:00Z", age_seconds: 20 },
  automation_queue: { broker_ok: true, pending: 0 },
  integrations: { smtp: { status: "configured" }, imap: { status: "configured" }, groq: { status: "configured" } },
  ...over,
});

test("a healthy report is all green and says where the data lives", () => {
  const rows = checks(REPORT());
  expect(rows.every((r) => r.ok)).toBe(true);
  expect(rows[0].detail).toContain("Supabase (session pooler)");
  expect(rows[2].detail).toBe("1 entrée valide");
  expect(rows.find((r) => r.key === "workers").ok).toBe(true);
  expect(rows.find((r) => r.key === "beat").ok).toBe(true);
  expect(rows.find((r) => r.key === "imap").ok).toBe(true);
});

test("a database that cannot work from this host is reported as a problem with the fix", () => {
  const direct = checks(REPORT({ database: { ok: true, kind: "supabase_direct", latency_ms: 5 } }))[0];
  expect(direct.ok).toBe(false);
  expect(direct.detail).toContain("session pooler");
  const tx = checks(REPORT({ database: { ok: true, kind: "supabase_transaction_pooler", latency_ms: 5 } }))[0];
  expect(tx.ok).toBe(false);
});

test("pending migrations show both versions", () => {
  const row = checks(REPORT({ migrations: { ok: false, current: "old", head: "new" } }))[1];
  expect(row.ok).toBe(false);
  expect(row.detail).toBe("base à old, le code attend new");
  expect(checks(null)).toEqual([]);
});

test("job counts and probe results are read as they are", () => {
  expect(jobsLine({})).toBe("Aucune recherche sur la carte ces dernières 24 heures.");
  expect(jobsLine({ succeeded: 2, failed: 1 })).toBe("3 recherches sur 24 h : 2 réussie(s), 1 en échec.");
  expect(jobRunsLine({})).toBe("Aucune exécution enregistrée ces dernières 24 heures.");
  expect(jobRunsLine({ succeeded: 2, failed: 1 })).toBe("3 exécution(s) enregistrée(s) sur 24 h : 2 réussie(s), 1 en échec.");
  expect(jobRunsLine({ odd: 1 })).toBe("1 exécution(s) enregistrée(s) sur 24 h : 1 odd."); // an unknown status is shown as it is
  expect(probeLine({ host: "a.example", ok: true, status: 200, ms: 40 })).toBe("a.example : joignable (HTTP 200, 40 ms)");
  expect(probeLine({ host: "b.example", ok: false, status: 429, ms: 9 })).toBe("b.example : a répondu HTTP 429 (9 ms)");
  expect(probeLine({ host: "c.example", ok: false, error: "OSError: Network is unreachable", ms: 3 })).toBe("c.example : OSError: Network is unreachable (3 ms)");
});

test("servers that failed recently are named, and nothing is said when all is well", () => {
  expect(coolingLine([])).toBe("");
  expect(coolingLine(undefined)).toBe("");
  expect(coolingLine(["a.example", "b.example"])).toBe("En échec récemment, essayés en dernier : a.example, b.example.");
});

test("health reports expose actual configuration state without treating it as a live mail or AI probe", () => {
  const rows = checks(REPORT({ integrations: { smtp: { status: "configured" }, imap: { status: "configured" }, groq: { status: "configured" } } }));
  expect(rows.filter((row) => ["smtp", "imap", "groq"].includes(row.key)).every((row) => row.detail.includes("non testée"))).toBe(true);
});

describe("the business overview: one line per service, five honest words", () => {
  const base = {
    database: { ok: true, latency_ms: 40 }, migrations: { ok: true },
    integrations: { groq: { status: "configured" }, email: { status: "configured", channel: "resend", last_real_send: null } },
    jobs_24h: {}, map_jobs_24h: {}, workers: { ok: true }, beat: { ok: true }, automation_queue: { pending: 0 },
    overpass: { cooling_down: [] }, recent_jobs: [],
  };
  const byKey = (r) => Object.fromEntries(overview(r).map((l) => [l.key, l]));

  test("configured is never shown as working: AI and e-mail without proof are « configuré, non testé »", () => {
    const l = byKey(base);
    expect(l.ai.status).toBe("UNCHECKED");
    expect(l.email.status).toBe("UNCHECKED");
    expect(l.email.text).toMatch(/Resend configuré, aucun envoi réel encore/);
    expect(overallOf(overview(base))).toBe("HEALTHY");
  });
  test("the refused real send of production is an error that says why", () => {
    const r = { ...base, integrations: { ...base.integrations, email: { status: "configured", channel: "resend", last_real_send: { status: "failed", at: "2026-12-03T11:30:46Z", error: "authentication failed (Resend HTTP 403). Resend says: The plantiers.com domain is not verified." } } } };
    const l = byKey(r);
    expect(l.email.status).toBe("ERROR");
    expect(l.email.text).toMatch(/Le domaine de l'expéditeur n'est pas vérifié/);
    expect(overallOf(overview(r))).toBe("ERROR");
  });
  test("a slow database, a silent worker and failed runs need attention; no channel is « non configuré »", () => {
    const r = { ...base, database: { ok: true, latency_ms: 265 }, workers: { ok: false }, jobs_24h: { failed: 2, succeeded: 3 },
      integrations: { groq: { status: "not_configured" }, email: { status: "not_configured", channel: null } } };
    const l = byKey(r);
    expect(l.db.status).toBe("WARNING");
    expect(l.db.text).toMatch(/265 ms/);
    expect(l.queue.status).toBe("WARNING");
    expect(l.agents.text).toMatch(/^2 exécutions en échec sur 24 h \(sur 5\)/);
    expect(l.email.status).toBe("NOT_CONFIGURED");
    expect(l.ai.status).toBe("NOT_CONFIGURED");
    expect(overallOf(overview(r))).toBe("WARNING");
  });
  test("a database down is an error before anything else, and nothing is drawn without a report", () => {
    expect(byKey({ ...base, database: { ok: false } }).db.status).toBe("ERROR");
    expect(overview(null)).toEqual([]);
  });
});
