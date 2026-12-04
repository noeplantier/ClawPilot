// « Brouillon IA par programme » : one real request per program, the server's refusal shown with its reason.
import { act } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn(), post: jest.fn() } }));

import { api } from "@/lib/api";
import AIDraftPrograms from "@/components/outreach/AIDraftPrograms";

global.IS_REACT_ACT_ENVIRONMENT = true;
let container;
let root;
beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); api.post.mockReset(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);
const show = async (props) => { await act(async () => { root.render(<AIDraftPrograms prospectId="p1" approved canDecide {...props} />); }); };

test("asks the server for a draft of the chosen program and says it will appear to be reviewed", async () => {
  api.post.mockResolvedValue({ data: { id: "j1", status: "queued", program: "application" } });
  await show();
  expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["SEO", "REFONTE DE SITE", "CRÉATION DE SITE", "APPLICATION WEB / MOBILE"]);
  await act(async () => { byId("ai-draft-application").click(); });
  expect(api.post).toHaveBeenCalledWith("/prospects/p1/ai-draft", { program: "application" });
  expect(byId("ai-draft-note").textContent).toMatch(/à relire avant tout envoi/);
});

test("a refusal (AI not configured) is shown with the server's reason, never as a draft", async () => {
  api.post.mockRejectedValue({ response: { status: 503, data: { detail: { code: "ai_not_configured", message: "The AI provider is not configured (AI_API_KEY)." } } } });
  await show();
  await act(async () => { byId("ai-draft-seo_geo").click(); });
  expect(byId("ai-draft-note").getAttribute("role")).toBe("alert");
  expect(byId("ai-draft-note").textContent).toMatch(/AI|IA/);
});

test("nothing can be asked for a prospect that is not approved, and a member sees no buttons", async () => {
  await show({ approved: false });
  expect(byId("ai-draft-not-approved")).not.toBeNull();
  expect(byId("ai-draft-seo_geo").disabled).toBe(true);
  await show({ canDecide: false });
  expect(byId("ai-draft-programs")).toBeNull();
});
