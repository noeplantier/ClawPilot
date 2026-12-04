/* global HTMLSelectElement */
// The preview of a qualified prospect's marker: the server's facts, the ways into the CRM, a stage move. API mocked, no network.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

import { api } from "@/lib/api";
import { toast } from "sonner";
import ProspectPreview from "@/components/outreach/ProspectPreview";

global.IS_REACT_ACT_ENVIRONMENT = true;

const P = {
  id: "lead-1", name: "Boulangerie Une", city: "Lyon", address: "3 rue Neuve", lat: 45.76, lon: 4.83, review_status: "approved",
  stage: "contacted", priority: "qualified", priority_label: "Qualifié prioritaire", heat: { value: 72 }, fit_score: 81,
  phone: "+33 4 78 00 00 00", email: "contact@une.example", website: null, map_ready: true,
};

let container;
let root;
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);
const mount = async (p = P, onMoved = jest.fn()) => {
  await act(async () => root.render(<MemoryRouter><ProspectPreview prospect={p} onMoved={onMoved} /></MemoryRouter>));
  return onMoved;
};
const choose = async (value) => {
  const select = byId("preview-move");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {});
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  api.patch.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

test("it shows the CRM stage, the scores and the contacts the server sent, and links to this lead's CRM card and sheet", async () => {
  await mount();
  expect(byId("preview-name").textContent).toBe("Boulangerie Une");
  expect(byId("preview-stage").textContent).toBe("Contacté");
  expect(byId("preview-review").textContent).toBe("Approuvé");
  expect(byId("preview-scores").textContent).toBe("Chaleur 72 · Adéquation 81/100");
  expect(byId("preview-next").textContent).toContain("Attendre la réponse, puis relancer");
  expect(container.textContent).toContain("Site web inconnu"); // unknown stays unknown, never « no website »
  expect(byId("preview-open-crm").getAttribute("href")).toBe("/app/leads?lead=lead-1");
  expect(byId("preview-open-sheet").getAttribute("href")).toBe("/app/prospects/lead-1");
  expect(byId("preview-why-hot")).toBeNull(); // not hot: no reason invented
});

test("moving the stage patches this lead in the CRM and tells the map; a refusal puts the old stage back", async () => {
  api.patch.mockResolvedValueOnce({ data: { id: "lead-1", stage: "meeting" } });
  const onMoved = await mount();
  await choose("meeting");
  expect(api.patch).toHaveBeenCalledWith("/leads/lead-1", { stage: "meeting" });
  expect(onMoved).toHaveBeenCalledWith("lead-1", "meeting");
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Rendez-vous"));

  api.patch.mockRejectedValueOnce({ response: { status: 422, data: { detail: "invalid stage" } } });
  await choose("won");
  expect(byId("preview-move").value).toBe("meeting");
  expect(toast.error).toHaveBeenCalled();
});

test("a prospect still to review cannot be moved from the map and is told to be reviewed first; a missing stage stays unknown", async () => {
  await mount({ ...P, review_status: "pending", stage: undefined, heat: null, fit_score: null });
  expect(byId("preview-move")).toBeNull();
  expect(byId("preview-stage").textContent).toBe("Étape inconnue");
  expect(byId("preview-scores").textContent).toBe("Non noté · Adéquation non notée");
  expect(byId("preview-next").textContent).toContain("Relire ce prospect");
});

test("a hot prospect says why, with the server's quoted evidence", async () => {
  await mount({ ...P, priority: "hot", priority_label: "Hot — intention observée", intent_evidence: "« Nous recrutons un développeur » (page Carrières)" });
  expect(byId("preview-priority").textContent).toBe("Hot — intention observée");
  expect(byId("preview-why-hot").textContent).toContain("Nous recrutons un développeur");
});
