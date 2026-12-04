// The execution console reads the real runs from the API (mocked here): no invented line, idle agents said as such.
import { act } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn() } }));

import { api } from "@/lib/api";
import { clear } from "@/lib/swr";
import Agents from "@/pages/Agents";
import { durationText, summaryLine } from "@/lib/agentsFormat";

global.IS_REACT_ACT_ENVIRONMENT = true;
let container;
let root;
beforeEach(() => { clear(); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); api.get.mockReset(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);
const show = async () => { await act(async () => { root.render(<Agents />); }); await act(async () => {}); };

const AGENTS = [
  { agent: "scoring", name: "Notation des leads", state: "IDLE", last_run_at: null, runs: 0 },
  { agent: "map_search", name: "Recherche sur la carte", state: "COMPLETED", last_run_at: "2026-12-04T09:00:00Z", runs: 2 },
  { agent: "draft", name: "Brouillons IA", state: "FAILED", last_run_at: "2026-12-04T08:00:00Z", runs: 1 },
  { agent: "autopilot", name: "Pilote automatique", state: "IDLE", last_run_at: null, runs: 0 },
];

test("shows each agent's real state and its runs, with the recorded error of a failure", async () => {
  api.get.mockResolvedValue({ data: { agents: AGENTS, runs: [
    { agent: "map_search", agent_name: "Recherche sur la carte", id: "1", task: "Rechercher « bakery » dans une zone", status: "COMPLETED", started_at: "2026-12-04T09:00:00Z", finished_at: "2026-12-04T09:00:04Z", duration_ms: 4000, output: "7 lieux trouvés", error: null },
    { agent: "draft", agent_name: "Brouillons IA", id: "2", task: "Rédiger un brouillon d'e-mail pour un prospect", status: "FAILED", started_at: "2026-12-04T08:00:00Z", finished_at: null, duration_ms: null, output: "", error: "Groq answered HTTP 401" },
  ] } });
  await show();
  expect(api.get).toHaveBeenCalledWith("/agents/runs");
  expect(byId("agent-scoring-state").textContent).toBe("Au repos");
  expect(byId("agent-draft-state").textContent).toBe("Échec");
  expect(container.querySelectorAll('[data-testid="agents-run"]')).toHaveLength(2);
  expect(byId("agents-runs").textContent).toContain("7 lieux trouvés");
  expect(byId("agents-runs").textContent).toContain("4,0 s");
  expect(byId("agents-run-error").textContent).toBe("Groq answered HTTP 401");
  expect(container.textContent).not.toMatch(/sendgrid|gemini|priya|acme/i); // none of the old invented log lines
});

test("with nothing recorded, it says so instead of showing activity", async () => {
  api.get.mockResolvedValue({ data: { agents: AGENTS.map((a) => ({ ...a, state: "IDLE", last_run_at: null })), runs: [] } });
  await show();
  expect(byId("agents-summary").textContent).toBe("Aucun agent n'a encore exécuté de tâche.");
  expect(byId("agents-runs-empty")).not.toBeNull();
});

test("durations and the summary line are worded without inventing", () => {
  expect(durationText(null)).toBe("—");
  expect(durationText(850)).toBe("850 ms");
  expect(durationText(125000)).toBe("2 min 5 s");
  expect(summaryLine(AGENTS)).toBe("1 en échec · 2 sur 4 ont déjà travaillé");
});
