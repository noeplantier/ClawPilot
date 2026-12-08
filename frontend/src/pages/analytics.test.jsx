import { act } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn() } }));

import { api } from "@/lib/api";
import * as swr from "@/lib/swr";
import Analytics from "@/pages/Analytics";

global.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);
const show = async () => { await act(async () => root.render(<Analytics />)); await act(async () => {}); };

const days = (n, fill = () => ({})) =>
  Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, accepted: 0, replied: 0, failed: 0, created: 0, ...fill(i) }));
const EMPTY = {
  days: 30,
  sends: { attempted: 0, accepted: 0, replied: 0, bounced: 0, failed: 0, unknown: 0, reply_rate: null, bounce_rate: null, failure_rate: null },
  send_series: days(30), failure_reasons: [], leads_series: days(30),
  pipeline: { stages: [{ stage: "new", count: 0 }], total: 0, open: 0, won: 0, lost: 0, win_rate: null },
};
const LEGACY = { totals: {}, timeseries: [], pipeline: {}, top_countries: [] };
const answer = (perf, legacy = LEGACY) => api.get.mockImplementation((url) => Promise.resolve({ data: url === "/analytics/performance" ? perf : legacy }));

beforeEach(() => {
  jest.clearAllMocks();
  swr.clear && swr.clear();
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test("an account with no send gets explicit empty states and no invented rate", async () => {
  answer(EMPTY);
  await show();
  for (const id of ["sends-none", "sends-empty", "failures-empty", "pipeline-empty", "leads-empty"]) expect(byId(id)).not.toBeNull();
  expect(byId("kpi-replied").textContent).toContain("pas encore de donnée");
  expect(byId("kpi-accepted-value").textContent).toBe("0");
  expect(container.querySelector('[data-testid="panel-sends"] svg[role=img]')).toBeNull(); // no chart drawn from nothing
});

test("with real sends, the tiles, the refusals and the pipeline print the server's figures", async () => {
  answer({
    ...EMPTY,
    sends: { attempted: 6, accepted: 3, replied: 1, bounced: 1, failed: 2, unknown: 1, reply_rate: 33.3, bounce_rate: 33.3, failure_rate: 40 },
    send_series: days(30, (i) => (i === 29 ? { accepted: 2, replied: 1 } : {})),
    failure_reasons: [{ error: "Resend 403: domain is not verified", count: 2 }],
    leads_series: days(30, (i) => (i === 3 ? { created: 4 } : {})),
    pipeline: { stages: [{ stage: "new", count: 2 }, { stage: "won", count: 1 }, { stage: "lost", count: 1 }], total: 4, open: 2, won: 1, lost: 1, win_rate: 50 },
  });
  await show();
  expect(byId("kpi-accepted-value").textContent).toBe("3");
  expect(byId("kpi-replied").textContent).toContain("33,3 %");
  expect(byId("kpi-unknown-value").textContent).toBe("1");
  expect(byId("failure-row").textContent).toMatch(/^2.*n'est pas vérifié/);
  expect(byId("pipeline-line").textContent).toBe("2 en cours · 1 gagné · 1 perdu · taux de gain : 50 %");
  expect(container.querySelector('svg[aria-label="Envois acceptés (ligne) et réponses (aire) par jour"]')).not.toBeNull();
  expect(container.querySelector('svg[aria-label="Nouveaux leads par jour"] title').textContent).toMatch(/^1 nov.*: 0$/);
  expect(byId("sends-legend").textContent).toContain("Envois acceptés");
  expect(container.textContent).not.toMatch(/livré/);
});

test("the period is chosen above the charts and asked of the server", async () => {
  answer(EMPTY);
  await show();
  await act(async () => { byId("window-90").click(); });
  await act(async () => {});
  expect(api.get).toHaveBeenCalledWith("/analytics/performance", { params: { days: 90 } });
  expect(byId("window-90").getAttribute("aria-checked")).toBe("true");
});

test("a failed request shows a retryable error instead of an endless loading message", async () => {
  api.get.mockRejectedValue(new Error("boom"));
  await show();
  expect(container.textContent).toContain("Impossible de charger les analytics");
  answer(EMPTY);
  await act(async () => { container.querySelector('[data-testid="analytics-page"] button, [role=alert] button, button:not([role=radio])').click(); });
  await act(async () => {});
  expect(byId("analytics-page")).not.toBeNull();
});
