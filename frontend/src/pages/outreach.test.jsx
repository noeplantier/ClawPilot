// Render tests for the OutreachOS screens, without a browser and without any network: the API module is mocked.
// What they pin down: explicit empty states, the explainable score, and that decisions are gated by role.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";

jest.mock("@/lib/api", () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn() } }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: global.__user }) }));

// babel-jest hoists the jest.mock calls above these imports.
import { api } from "@/lib/api";
import Prospects from "@/pages/Prospects";
import ProspectDetail from "@/pages/ProspectDetail";
import ReviewQueue from "@/pages/ReviewQueue";
import Sending from "@/pages/Sending";

global.IS_REACT_ACT_ENVIRONMENT = true;

const owner = { id: "u1", role: "owner", email: "o@x.example" };
const member = { id: "u2", role: "member", email: "m@x.example" };

let container;
let root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  api.get.mockReset();
  api.post.mockReset();
  api.put.mockReset();
  api.patch.mockReset();
  window.localStorage.clear(); // "show the empty leads" is remembered per browser
  global.__user = owner;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const answer = (table) =>
  api.get.mockImplementation((url) => {
    const hit = Object.entries(table).find(([k]) => url === k || (k.endsWith("*") && url.startsWith(k.slice(0, -1))));
    return hit ? Promise.resolve({ data: typeof hit[1] === "function" ? hit[1]() : hit[1] }) : Promise.reject(new Error(`unexpected GET ${url}`));
  });

async function show(ui, path = "/") {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={ui} />
          <Route path="/app/prospects/:id" element={ui} />
        </Routes>
      </MemoryRouter>
    );
  });
  await act(async () => {}); // let the data hooks settle
}
const text = () => container.textContent;
const byId = (id) => container.querySelector(`[data-testid="${id}"]`);

const SUMMARY = { id: "p1", name: "Le Petit Bouchon", city: "Lyon", vertical: "restaurant", website: null, review_status: "pending", score: 40, coverage: 0.43, created_at: "2026-06-01T10:00:00Z" };
const BREAKDOWN = [
  { signal: "no_website", label: "No own website listed", state: "detected", weight: 30, points: 30, explanation: "No website listed in annuaire" },
  { signal: "website_unreachable", label: "Website did not respond correctly", state: "unknown", weight: 25, points: 0, explanation: "Not applicable: no own website listed" },
  { signal: "public_contact_present", label: "Public contact details available", state: "detected", weight: 10, points: 10, explanation: "Public phone and email published" },
];
const DETAIL = {
  ...SUMMARY, contact_email: "resa@petit-bouchon.example", contact_phone: "+33478998877", reviewed_at: null,
  sources: [{ id: "s1", source_name: "fixture_directory", source_url: "fixture://x", external_id: "d-004", license_note: "Fictional data", fetched_at: "2026-06-01T10:00:00Z", fields: { name: "Le Petit Bouchon" } }],
  signals: [{ key: "no_website", label: "No own website listed", state: "detected", evidence: "No website listed in annuaire", observed_at: "2026-06-01T10:00:00Z" }],
  score_detail: { score: 40, coverage: 0.43, version: 1, config_label: "default", config_hash: "abc123", computed_at: "2026-06-01T10:00:00Z", breakdown: BREAKDOWN },
  drafts: [],
};
const QUEUES0 = { hot: 0, warm: 0, cold: 0, total: 0, top: 0, empty: 0 };
const HEAT = (value, over = {}) => ({ value, tier: value >= 65 ? "hot" : value >= 40 ? "warm" : "cold", info_pct: 50, known: ["email", "city"], missing: ["phone"], scored: true, score: 60, top: value >= 80, has_contact: true, ...over });
const callsOf = (url) => api.get.mock.calls.filter((c) => c[0] === url).map((c) => (c[1] && c[1].params) || {});
const STATUS = { dry_run: true, kill_switch: false, paused: false, limits: {}, sent_today: 0, sent_last_hour: 0, last_dispatched_at: null, next_allowed_at: null, blocked_by: null };

describe("Prospects list", () => {
  it("shows an explicit empty state, not placeholder numbers, when nothing was discovered", async () => {
    answer({ "/prospects": { items: [], total: 0 }, "/prospects/queues": QUEUES0 });
    await show(<Prospects />);
    expect(byId("empty-no-prospects")).toBeTruthy();
    expect(text()).toContain("Aucun prospect pour l'instant");
    expect(byId("prospects-table")).toBeNull();
    expect(byId("empty-open-map")).toBeTruthy(); // the way to real prospects, not a demo
    expect(byId("empty-run-discovery")).toBeNull(); // the demo directory is off unless the server enables it
    expect(byId("run-discovery")).toBeNull();
  });

  it("never offers the demo directory, even when the server enables FEATURE_DEMO_DATA", async () => {
    answer({ "/prospects": { items: [], total: 0 }, "/prospects/queues": QUEUES0, "/prospects/settings": { flags: { demo_data: true } } });
    await show(<Prospects />);
    expect(byId("empty-run-discovery")).toBeNull();
    expect(byId("run-discovery")).toBeNull();
    expect(text()).not.toMatch(/DEMO/);
  });

  it("lists real rows with score, review state and website", async () => {
    answer({ "/prospects": (() => ({ items: [SUMMARY, { ...SUMMARY, id: "p2", name: "Pizzeria Il Forno", score: null, coverage: null, website: "https://il-forno.example" }], total: 2 })) });
    await show(<Prospects />);
    expect(container.querySelectorAll('[data-testid="prospect-row"]').length).toBe(2);
    expect(text()).toContain("Le Petit Bouchon");
    expect(text()).toContain("aucun indiqué");
    expect(text()).toContain("il-forno.example");
    expect(text()).toContain("non noté"); // never scored is not "0"
    expect(byId("prospects-total").textContent).toBe("2 prospects");
  });

  it("leaves out the empty leads (no e-mail, phone or website), says how many, and brings them back on request", async () => {
    answer({
      "/prospects": { items: [{ ...SUMMARY, heat: HEAT(70) }], total: 1 },
      "/prospects/queues": { ...QUEUES0, hot: 1, total: 1, empty: 2 },
    });
    await show(<Prospects />);
    expect(callsOf("/prospects")[0]).toMatchObject({ hide_empty: true });
    expect(callsOf("/prospects/queues")[0]).toMatchObject({ review_status: "pending", hide_empty: true });
    expect(byId("prospects-empty-toggle-note").textContent).toBe("6 leads vides masqués (ni e-mail, ni téléphone, ni site web).");
    await act(async () => { byId("prospects-empty-toggle").click(); });
    await act(async () => {});
    const after = callsOf("/prospects").pop();
    expect(after.hide_empty).toBeUndefined(); // asked again without the filter
    expect(byId("prospects-empty-toggle-note").textContent).toBe("6 leads vides affichés (ni e-mail, ni téléphone, ni site web).");
    expect(window.localStorage.getItem("pos.ui.prospects.showEmpty")).toBe("true"); // remembered
  });

  it("says that every prospect is empty instead of claiming there is none", async () => {
    answer({ "/prospects": { items: [], total: 0 }, "/prospects/queues": { ...QUEUES0, empty: 3 } });
    await show(<Prospects />);
    expect(byId("empty-all-hidden").textContent).toContain("9 prospects n'ont ni e-mail, ni téléphone, ni site web");
    expect(byId("empty-no-prospects")).toBeNull();
    await act(async () => { byId("empty-show-all").click(); });
    expect(callsOf("/prospects").pop().hide_empty).toBeUndefined();
  });

  it("surfaces a server failure with a retry instead of a blank page", async () => {
    api.get.mockRejectedValue({ response: { status: 500, data: { detail: "boom" } } });
    await show(<Prospects />);
    expect(byId("error-block").textContent).toContain("boom");
    expect(byId("error-retry")).toBeTruthy();
  });

  it("offers no demo discovery to a member either (the API would refuse it anyway)", async () => {
    global.__user = member;
    answer({ "/prospects": { items: [], total: 0 }, "/prospects/settings": { flags: { demo_data: true } } });
    await show(<Prospects />);
    expect(byId("run-discovery")).toBeNull();
    expect(byId("open-map-search")).toBeTruthy(); // the way to real prospects stays
  });
});

describe("Prospect detail", () => {
  const load = (extra = {}) =>
    answer({ "/prospects/p1": { ...DETAIL, ...extra }, "/prospects/p1/events": [], "/outbound": [], "/outbound/status": STATUS });

  it("explains the score line by line and never counts unknown against the prospect", async () => {
    load();
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("detail-name").textContent).toBe("Le Petit Bouchon");
    expect(byId("breakdown-no_website").textContent).toContain("30");
    expect(byId("breakdown-website_unreachable").textContent).toContain("Inconnu");
    expect(byId("breakdown-website_unreachable").textContent).not.toContain("detected 25");
    expect(byId("score-total").textContent).toBe("40");
    expect(text()).toContain("2 signaux pondérés observables sur 3");
    expect(text()).toContain("ne retirent jamais rien");
    expect(byId("source-list").textContent).toContain("Licence : Fictional data");
    expect(byId("history-empty")).toBeTruthy();
  });

  it("shows the empty drafts state and says why a draft cannot be prepared yet", async () => {
    load();
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("drafts-empty")).toBeTruthy();
    expect(byId("create-draft").disabled).toBe(true);
    expect(byId("create-hint").textContent).toContain("Approuvez d'abord le prospect");
    expect(byId("dry-run-note")).toBeTruthy();
  });

  it("offers a draft once approved and shows the facts it states", async () => {
    load({ review_status: "approved", drafts: [{ id: "d1", channel: "email", subject: "À propos de X", body: "Bonjour", facts: ["Aucun moyen de réserver."], template_version: "v1", status: "draft", dry_run: true, review_note: null, reviewed_at: null, created_at: "2026-06-01T10:00:00Z" }] });
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("create-draft").disabled).toBe(false);
    expect(byId("draft-body").textContent).toBe("Bonjour");
    expect(text()).toContain("Aucun moyen de réserver.");
    expect(byId("approve-draft")).toBeTruthy();
    expect(byId("dispatch-draft")).toBeNull(); // only an approved draft can be dispatched
  });

  it("lets the message of a draft be edited while its footer stays automatic", async () => {
    const footer = "—\nNoé Plantier — Plantiers - Software Engineering\n20 rue Jean Bourel, 22190 Plérin\nfounder@plantiers.com · WhatsApp : +33 6 66 16 77 88";
    const draft = { id: "d1", channel: "email", subject: "À propos de X", message: "Bonjour", footer, body: `Bonjour\n\n${footer}`, facts: [], template_version: "v1", status: "approved", dry_run: true, review_note: null, reviewed_at: "2026-06-01T11:00:00Z", edited_at: null, created_at: "2026-06-01T10:00:00Z" };
    load({ review_status: "approved", drafts: [draft] });
    api.patch.mockResolvedValue({ data: { ...draft, message: "Bonjour Alice", status: "draft", edited_at: "2026-06-02T09:00:00Z" } });
    await show(<ProspectDetail />, "/app/prospects/p1");
    await act(async () => { byId("edit-draft").click(); });

    expect(byId("draft-edit-message").value).toBe("Bonjour"); // only the message is editable
    expect(byId("draft-edit-footer").textContent).toContain("20 rue Jean Bourel, 22190 Plérin");
    expect(byId("draft-edit-footer").textContent).toContain("WhatsApp : +33 6 66 16 77 88");
    expect(byId("draft-edit-footer").tagName).toBe("PRE"); // shown, not a field
    expect(byId("draft-edit-rereview")).toBeTruthy(); // an approved draft goes back to review once saved

    const typed = (el, value) => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => { typed(byId("draft-edit-message"), "Bonjour Alice"); });
    await act(async () => { byId("draft-edit-save").click(); });
    expect(api.patch).toHaveBeenCalledWith("/prospects/drafts/d1", { subject: "À propos de X", message: "Bonjour Alice" }); // never the footer
    expect(byId("draft-editor")).toBeNull(); // saved: the editor closes
  });

  it("offers no editing once the draft is rejected or dispatched, nor to a member", async () => {
    const base = { channel: "email", subject: "S", message: "M", footer: "—\nF", body: "M\n\n—\nF", facts: [], template_version: "v1", dry_run: true, review_note: null, reviewed_at: null, edited_at: null, created_at: "2026-06-01T10:00:00Z" };
    answer({ "/prospects/p1": { ...DETAIL, review_status: "approved", drafts: [{ ...base, id: "d1", status: "rejected" }, { ...base, id: "d2", status: "approved" }] }, "/prospects/p1/events": [], "/outbound": [{ id: "m1", lead_id: "p1", draft_id: "d2", status: "sent", dry_run: true, dispatched_at: "2026-06-01T12:00:00Z" }], "/outbound/m1": { id: "m1", lead_id: "p1", draft_id: "d2", status: "sent", dry_run: true, dispatched_at: "2026-06-01T12:00:00Z", events: [] }, "/outbound/status": STATUS });
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("draft-message")).toBeTruthy(); // d2 was dispatched; d1 is rejected: neither can be edited
    expect(byId("edit-draft")).toBeNull();
  });

  it("offers a member no editing, while the same draft is editable by an owner", async () => {
    const open = { channel: "email", subject: "S", message: "M", footer: "—\nF", body: "M\n\n—\nF", facts: [], template_version: "v1", dry_run: true, review_note: null, reviewed_at: null, edited_at: null, created_at: "2026-06-01T10:00:00Z", id: "d3", status: "draft" };
    load({ review_status: "approved", drafts: [open] });
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("edit-draft")).toBeTruthy();
    act(() => root.unmount());
    root = createRoot(container);
    global.__user = member;
    load({ review_status: "approved", drafts: [open] });
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("draft-item")).toBeTruthy();
    expect(byId("edit-draft")).toBeNull();
  });

  it("hides decisions from a member", async () => {
    global.__user = member;
    load();
    await show(<ProspectDetail />, "/app/prospects/p1");
    expect(byId("detail-approve").disabled).toBe(true);
    expect(byId("erase-open").disabled).toBe(true);
    expect(text()).toContain("propriétaire ou administrateur");
  });
});

describe("Review queue", () => {
  it("shows an explicit empty queue", async () => {
    answer({ "/prospects": { items: [], total: 0 } });
    await show(<ReviewQueue />);
    expect(byId("queue-empty").textContent).toContain("La file de relecture est vide");
  });

  it("counts the TOP lane on the server, leaves out the empty prospects and says how many", async () => {
    answer({
      "/prospects": { items: [{ ...SUMMARY, heat: HEAT(92) }, { ...SUMMARY, id: "p2", name: "Chez Marcel", heat: HEAT(55) }], total: 2 },
      "/prospects/queues": { hot: 1, warm: 1, cold: 0, total: 2, top: 1, empty: 4 },
    });
    await show(<ReviewQueue />);
    expect(callsOf("/prospects")[0]).toMatchObject({ review_status: "pending", hide_empty: true });
    expect(callsOf("/prospects/queues")[0]).toMatchObject({ hide_empty: true });
    expect(byId("queue-lane-top").textContent).toBe("TOP 1");
    expect(byId("queue-lane-all").textContent).toBe("Tous 2");
    expect(byId("queue-empty-toggle-note").textContent).toBe("4 leads vides masqués (ni e-mail, ni téléphone, ni site web).");
    expect(container.querySelector('[data-testid="heat-top"]').textContent).toBe("TOP");
    await act(async () => { byId("queue-lane-top").click(); });
    expect(byId("queue-name").textContent).toBe("Le Petit Bouchon"); // only the TOP prospect is in this lane
  });

  it("explains an empty queue whose prospects are all hidden as empty, and shows them on request", async () => {
    answer({ "/prospects": { items: [], total: 0 }, "/prospects/queues": { ...QUEUES0, empty: 1 } });
    await show(<ReviewQueue />);
    expect(byId("queue-empty").textContent).toContain("Tous les prospects en attente sont vides");
    expect(byId("queue-empty").textContent).toContain("1 prospect en attente n'a ni e-mail, ni téléphone, ni site web");
    await act(async () => { byId("queue-empty-toggle").click(); });
    await act(async () => {});
    expect(callsOf("/prospects").pop().hide_empty).toBeUndefined();
    expect(callsOf("/prospects/queues").pop().hide_empty).toBeUndefined();
  });

  it("presents the best pending prospect with its evidence and decision buttons", async () => {
    answer({ "/prospects": { items: [SUMMARY], total: 1 }, "/prospects/p1": DETAIL });
    await show(<ReviewQueue />);
    expect(byId("queue-name").textContent).toBe("Le Petit Bouchon");
    expect(byId("score-breakdown")).toBeTruthy();
    expect(byId("score-breakdown").textContent).toContain("Aucun site web indiqué dans annuaire"); // older English evidence, shown in French
    expect(byId("score-breakdown").textContent).not.toContain("No website listed");
    expect(byId("queue-approve").disabled).toBe(false);
    expect(byId("queue-position").textContent).toContain("1 sur 1 prospect en attente");
  });
});

describe("Sending", () => {
  const load = (messages = [], settings = { flags: {}, sender_configured: true, usage: {}, active_score_version: 1 }, status = STATUS) =>
    answer({
      "/outbound/status": status,
      "/outbound/limits": { max_per_day: 20, max_per_hour: 100, min_delay_seconds: 60, sending_paused: false },
      "/outbound": messages,
      "/prospects/settings": settings,
    });

  it("shows real status, the dry-run mode and an empty message history", async () => {
    load();
    await show(<Sending />);
    expect(byId("fact-mode").textContent).toBe("Simulation : rien ne part");
    expect(byId("fact-kill").textContent).toBe("Arrêt d'urgence : inactif");
    expect(byId("fact-today").textContent).toBe("0");
    expect(byId("fact-can-send").textContent).toBe("Envoi possible maintenant, en simulation : rien ne part réellement.");
    expect(byId("sending-page").querySelectorAll(".surface .grid > div").length).toBe(0); // no grid of tiles any more
    expect(byId("messages-empty")).toBeTruthy();
    expect(byId("usage")).toBeNull(); // no usage recorded: nothing invented
  });

  it("says why sending is blocked and warns when the sender identity is missing", async () => {
    load([], { flags: {}, sender_configured: false, usage: {}, active_score_version: null }, { ...STATUS, kill_switch: true, blocked_by: "kill_switch" });
    await show(<Sending />);
    expect(byId("fact-kill").textContent).toBe("Arrêt d'urgence : ACTIVÉ");
    expect(byId("fact-can-send").textContent).toBe("Envoi bloqué : arrêt d'urgence activé sur le serveur (SEND_KILL_SWITCH).");
    expect(byId("fact-sender").textContent).toBe("Identité d'expéditeur : non configurée");
    expect(text()).toContain("pas d'identité d'expéditeur");
  });

  it("validates the limits form like the API and only enables saving for a valid change", async () => {
    load();
    await show(<Sending />);
    const day = byId("limit-max_per_day");
    const setValue = async (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      await act(async () => {
        setter.call(el, v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    expect(byId("save-limits").disabled).toBe(true); // nothing changed
    await setValue(day, "5");
    expect(byId("save-limits").disabled).toBe(false);
    await setValue(day, "-3");
    expect(byId("limit-error-max_per_day")).toBeTruthy();
    expect(byId("save-limits").disabled).toBe(true);
  });

  it("tests the real WhatsApp connection with one listed number and says exactly what happened", async () => {
    load();
    await show(<Sending />);
    const setValue = async (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      await act(async () => {
        setter.call(el, v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    expect(byId("whatsapp-test-send").disabled).toBe(true); // nothing typed
    await setValue(byId("whatsapp-test-to"), "+33666167788");
    api.post.mockResolvedValue({ data: { status: "sent", to: "+33666167788", provider_message_id: "SM1", error: null } });
    await act(async () => byId("whatsapp-test-send").click());
    expect(api.post).toHaveBeenCalledWith("/outbound/test-whatsapp", { to: "+33666167788" });
    expect(byId("whatsapp-test-result").textContent).toContain("Accepté par Twilio");
    api.post.mockRejectedValue({ response: { status: 409, data: { detail: { code: "provider_not_configured", message: "x", retry_at: null } } } });
    await act(async () => byId("whatsapp-test-send").click());
    expect(byId("whatsapp-test-error").textContent).toContain("Pilotage › Intégrations");
  });

  it("hides the WhatsApp test from a member", async () => {
    global.__user = member;
    load();
    await show(<Sending />);
    expect(byId("whatsapp-test")).toBeNull();
    expect(byId("page-details")).toBeNull(); // no tools to show: no empty "Tests et outils"
  });

  it("puts the tests in « Tests et outils », folded, under the page", async () => {
    load();
    await show(<Sending />);
    const details = byId("page-details");
    expect(details.open).toBe(false);
    expect(details.textContent).toContain("Tests et outils");
    ["smtp-test", "whatsapp-test", "inbox-sync"].forEach((id) => expect(details.contains(byId(id))).toBe(true));
    expect(text()).not.toContain("over SMTP only"); // Resend, then Brevo, then SMTP
    expect(text()).toContain("Resend, puis Brevo, puis SMTP");
    expect(byId("smtp-test-send").textContent).toBe("ENVOYER L’E-MAIL DE TEST");
    expect(byId("toggle-pause").textContent).toContain("METTRE L'ENVOI EN PAUSE");
    expect(text()).not.toMatch(/&apos;|&amp;|&quot;/); // no HTML entity shown as is
  });

  it("lists dispatched messages, marks dry-run, and shows erased addresses as such", async () => {
    load([
      { id: "m1", lead_id: "p1", draft_id: "d1", channel: "email", to_email: "a@b.example", subject: "S", status: "sent", dry_run: true, adapter: "dry_run_email", provider_message_id: "dryrun-1", error: null, dispatched_at: "2026-06-01T10:00:00Z", created: true },
      { id: "m2", lead_id: "p2", draft_id: "d2", channel: "email", to_email: null, subject: "[erased]", status: "replied", dry_run: true, adapter: "dry_run_email", provider_message_id: "dryrun-2", error: null, dispatched_at: "2026-06-01T11:00:00Z", created: true },
    ]);
    await show(<Sending />);
    expect(container.querySelectorAll('[data-testid="message-row"]').length).toBe(2);
    expect(text()).toContain("a@b.example");
    expect(text()).toContain("effacée");
    expect(text()).toContain("simulation");
    expect(text()).toContain("accepté"); // "sent" in words: accepted by the provider, never "delivered"
    expect(text()).toContain("réponse");
    expect(text()).not.toMatch(/livré/);
  });

  it("a refused message says why in plain French, with the provider's own words underneath", async () => {
    const error = "authentication failed (Resend HTTP 403): Resend rejected the key or the sender. Resend says: The plantiers.com domain is not verified.";
    const failed = { id: "m3", lead_id: "p3", draft_id: "d3", channel: "email", to_email: "c@d.example", subject: "S", status: "failed", dry_run: false, adapter: "resend", provider_message_id: null, error, dispatched_at: "2026-12-03T11:30:46Z", created: true };
    answer({
      "/outbound/status": STATUS,
      "/outbound/limits": { max_per_day: 20, max_per_hour: 100, min_delay_seconds: 60, sending_paused: false },
      "/outbound": [failed],
      "/prospects/settings": { flags: {}, sender_configured: true, usage: {}, active_score_version: 1 },
      "/outbound/m3": { ...failed, events: [] },
    });
    await show(<Sending />);
    expect(text()).toContain("échec");
    await act(async () => { container.querySelector('[data-testid="message-row"]').click(); });
    expect(byId("message-failure").textContent).toMatch(/Le domaine de l'expéditeur n'est pas vérifié/);
    expect(byId("message-failure").textContent).toContain("Resend says: The plantiers.com domain is not verified.");
  });
});
