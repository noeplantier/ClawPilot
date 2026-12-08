import {
  auditLabel, blockText, coverageLabel, describeApiError, detailSummary, domainOf, explainTotal, formatRetry,
  limitsPatch, mergeTimeline, scoreBand, validateLimits, describeTestSend, describeWhatsappTest, describeInboxSync, MESSAGE_STATUS_LABEL, failureText,
} from "./outreachFormat";

const NOW = new Date("2026-06-01T14:00:00Z");
const axiosError = (status, detail) => ({ response: { status, data: { detail } } });

describe("scoreBand", () => {
  it.each([[null, "none"], [undefined, "none"], [0, "low"], [29, "low"], [30, "medium"], [59, "medium"], [60, "high"], [100, "high"]])(
    "%s -> %s",
    (score, band) => expect(scoreBand(score)).toBe(band)
  );
});

describe("explainTotal", () => {
  const line = (points, weight, state) => ({ points, weight, state });
  it("explains a clamped total and counts what could be observed", () => {
    const t = explainTotal([line(60, 60, "detected"), line(60, 60, "detected"), line(0, 10, "unknown"), line(0, 0, "unknown")]);
    expect(t).toEqual({ raw: 120, capped: 100, clamped: true, weighted: 3, observed: 2 });
  });
  it("does not report a clamp when the sum is in range", () => {
    expect(explainTotal([line(30, 30, "detected")]).clamped).toBe(false);
  });
  it("handles an empty or missing breakdown", () => {
    expect(explainTotal([])).toEqual({ raw: 0, capped: 0, clamped: false, weighted: 0, observed: 0 });
    expect(explainTotal(undefined).raw).toBe(0);
  });
});

describe("small formatters", () => {
  it("coverageLabel", () => {
    expect(coverageLabel(0.714)).toBe("71%");
    expect(coverageLabel(0)).toBe("0%");
    expect(coverageLabel(null)).toBe("—");
  });
  it("domainOf strips scheme, path and www, and rejects junk", () => {
    expect(domainOf("https://www.chez-marcel.example/accueil")).toBe("chez-marcel.example");
    expect(domainOf("chez-marcel.example")).toBe("chez-marcel.example");
    expect(domainOf("")).toBeNull();
    expect(domainOf(null)).toBeNull();
  });
  it("formatRetry words the wait relative to now", () => {
    expect(formatRetry(null, NOW)).toBeNull();
    expect(formatRetry("garbage", NOW)).toBeNull();
    expect(formatRetry("2026-06-01T14:30:00Z", NOW)).toMatch(/^dans 30 min/);
    expect(formatRetry("2026-06-01T20:00:00Z", NOW)).toMatch(/^dans 6 h/);
    expect(formatRetry("2026-06-01T13:00:00Z", NOW)).toMatch(/^maintenant/);
  });
  it("detailSummary keeps scalars only", () => {
    expect(detailSummary({ from: "pending", to: "approved", nested: { a: 1 }, empty: "", none: null })).toBe("from: pending · to: approved");
    expect(detailSummary(null)).toBe("");
  });
});

describe("describeApiError", () => {
  it("reports an unreachable server", () => {
    expect(describeApiError(new Error("Network Error"), NOW)).toMatch(/Le serveur est injoignable/);
  });
  it("passes string details through", () => {
    expect(describeApiError(axiosError(409, "Prospect must be approved before a draft is prepared"), NOW)).toBe(
      "Prospect must be approved before a draft is prepared"
    );
  });
  it("explains a coded refusal and when to retry", () => {
    const msg = describeApiError(axiosError(429, { code: "limit_delay", message: "m", retry_at: "2026-06-01T14:10:00Z" }), NOW);
    expect(msg).toMatch(/délai minimum/i);
    expect(msg).toMatch(/réessayer dans 10 min/);
  });
  it("falls back to the server message for an unknown code", () => {
    expect(describeApiError(axiosError(409, { code: "brand_new", message: "Something specific" }), NOW)).toBe("Something specific");
  });
  it("joins FastAPI validation errors", () => {
    const msg = describeApiError(axiosError(422, [{ loc: ["body", "max_per_day"], msg: "must be >= 0" }]), NOW);
    expect(msg).toBe("max_per_day : must be >= 0");
  });
  it("has a message for every refusal code the backend can return", () => {
    ["kill_switch", "paused", "limit_daily", "limit_hourly", "limit_delay", "suppressed", "opted_out", "draft_not_approved",
      "prospect_not_approved", "not_compliant", "live_not_available", "sender_not_configured"].forEach((c) => expect(blockText(c)).toBeTruthy());
  });
});

describe("timeline", () => {
  it("labels audit actions and falls back to the raw action", () => {
    expect(auditLabel("prospect.approved")).toBe("Approuvé à la relecture");
    expect(auditLabel("dispatch.blocked", { code: "paused" })).toBe("Envoi refusé : paused");
    expect(auditLabel("something.new")).toBe("something.new");
  });
  it("merges audit and message events newest first and names the actor without exposing ids", () => {
    const audit = [
      { id: "1", action: "prospect.approved", actor_type: "user", actor_user_id: "u1", detail: {}, created_at: "2026-06-01T10:00:00Z" },
      { id: "2", action: "prospect.opted_out", actor_type: "system", actor_user_id: null, detail: {}, created_at: "2026-06-01T12:00:00Z" },
      { id: "3", action: "draft.created", actor_type: "user", actor_user_id: "u2", detail: {}, created_at: "2026-06-01T09:00:00Z" },
    ];
    const messages = [{ events: [{ id: "e1", event_type: "replied", detail: { excerpt: "hi" }, created_at: "2026-06-01T11:00:00Z" }] }];
    const items = mergeTimeline(audit, messages, "u1");
    expect(items.map((i) => i.key)).toEqual(["a-2", "m-e1", "a-1", "a-3"]);
    expect(items[2].actor).toBe("vous");
    expect(items[3].actor).toBe("un autre utilisateur");
    expect(items[0].actor).toBe("système");
  });
  it("says whether a send was a test or real, from the server's dry_run, and never calls a real send simulated", () => {
    expect(auditLabel("message.dispatched", { dry_run: true })).toBe("Envoi d'essai (aucun message réel)");
    expect(auditLabel("message.dispatched", { dry_run: false })).toBe("Message envoyé (accepté par le fournisseur)");
    expect(auditLabel("message.dispatched", {})).toBe("Message envoyé"); // not said: nothing assumed
    const at = "2026-06-01T10:00:00Z";
    const real = mergeTimeline([], [{ dry_run: false, events: [{ id: "r", event_type: "sent", detail: {}, created_at: at }] }], "u1")[0];
    expect(real.label).toBe("Accepté par le fournisseur (pas une preuve de réception)");
    expect(real.actor).toBe("fournisseur d'envoi");
    expect(real.label + real.actor).not.toMatch(/simul|essai|livr/);
    const test = mergeTimeline([], [{ dry_run: true, events: [{ id: "t", event_type: "replied", detail: {}, created_at: at }] }], "u1")[0];
    expect(test.label).toBe("Réponse reçue");
    expect(test.actor).toBe("essai (simulé)");
  });
  it("copes with missing inputs", () => {
    expect(mergeTimeline(undefined, undefined, "u1")).toEqual([]);
  });
});

describe("limits form", () => {
  const ok = { max_per_day: "20", max_per_hour: "100", min_delay_seconds: "60" };
  it("accepts the defaults and the boundaries", () => {
    expect(validateLimits(ok)).toEqual({});
    expect(validateLimits({ max_per_day: "0", max_per_hour: "100000", min_delay_seconds: "86400" })).toEqual({});
  });
  it.each([
    ["max_per_day", "-1"], ["max_per_day", "100001"], ["max_per_hour", "1.5"], ["min_delay_seconds", "86401"], ["min_delay_seconds", ""], ["max_per_day", "abc"],
  ])("rejects %s = %s", (key, value) => expect(validateLimits({ ...ok, [key]: value })[key]).toBeTruthy());
  it("sends only what changed, as numbers", () => {
    const original = { max_per_day: 20, max_per_hour: 100, min_delay_seconds: 60, sending_paused: false };
    expect(limitsPatch(original, ok)).toEqual({});
    expect(limitsPatch(original, { ...ok, max_per_day: "5", min_delay_seconds: "0" })).toEqual({ max_per_day: 5, min_delay_seconds: 0 });
  });
});

describe("describeTestSend", () => {
  it("names the channel that really carried it, and never claims delivery", () => {
    const out = describeTestSend({ status: "sent", to: "founder@plantiers.com", adapter: "resend" });
    expect(out.tone).toBe("ok");
    expect(out.text).toMatch(/^Accepté par Resend pour founder@plantiers\.com \(accepté ne veut pas dire livré\)/);
    expect(out.text).toMatch(/indésirables/);
    expect(describeTestSend({ status: "sent", to: "a@b.example", adapter: "brevo" }).text).toMatch(/^Accepté par Brevo/);
    expect(describeTestSend({ status: "sent", to: "a@b.example", adapter: "smtp" }).text).toMatch(/^Accepté par le serveur SMTP/);
    expect(describeTestSend({ status: "sent", to: "a@b.example", adapter: "new" }).text).toMatch(/^Accepté par le fournisseur d'envoi/);
  });
  it("tells a failure from an unknown outcome", () => {
    expect(describeTestSend({ status: "failed", error: "authentication failed (535)", adapter: "smtp" })).toEqual({
      tone: "danger",
      text: "Non envoyé : Le fournisseur d'envoi a refusé la clé ou l'expéditeur : vérifiez la clé d'API sur le serveur et le domaine de l'expéditeur. (authentication failed (535))",
    });
    expect(describeTestSend({ status: "failed", adapter: "resend" }).text).toBe("Non envoyé : Resend a refusé le message.");
    const unknown = describeTestSend({ status: "unknown", error: "connection lost while sending" });
    expect(unknown.tone).toBe("warn");
    expect(unknown.text).toMatch(/rien n'est renvoyé automatiquement/);
  });
});

describe("describeInboxSync", () => {
  test("an empty mailbox is said plainly", () => {
    expect(describeInboxSync({ fetched: 0 })).toBe("Boîte lue : aucun nouveau message.");
  });
  test("counts only what the API returned", () => {
    const text = describeInboxSync({ fetched: 4, replies: 2, opt_outs: 1, bounces: 1, unmatched: 0, duplicates: 0 });
    expect(text).toBe("Boîte lue : 4 nouveaux messages. 2 réponses, 1 désinscription appliquée, 1 rebond définitif (adresse supprimée)");
  });
  test("mail that changed nothing says so", () => {
    expect(describeInboxSync({ fetched: 1, replies: 0 })).toBe("Boîte lue : 1 nouveau message. Rien à enregistrer.");
  });
});

describe("describeWhatsappTest", () => {
  test("a sent test says Twilio accepted it, not that it was read", () => {
    const out = describeWhatsappTest({ status: "sent", to: "+33666167788" });
    expect(out.tone).toBe("ok");
    expect(out.text).toContain("Accepté par Twilio pour +33666167788");
  });
  test("a failure gives the provider's own reason and never a success tone", () => {
    const out = describeWhatsappTest({ status: "failed", to: "+33666167788", error: "Twilio refused the message: unverified number" });
    expect(out.tone).toBe("danger");
    expect(out.text).toContain("unverified number");
  });
});

describe("refusals that replace the old pretend sends", () => {
  const refused = (code, message = "server text") => ({ response: { status: 409, data: { detail: { code, message, retry_at: null } } } });
  test("no provider configured is explained, with where to fix it", () => {
    expect(describeApiError(refused("provider_not_configured"))).toContain("Pilotage › Intégrations");
  });
  test("a sandbox refusal names both allowlists", () => {
    const text = describeApiError(refused("sandbox_recipient"));
    expect(text).toContain("OUTREACH_LIVE_ALLOWLIST");
    expect(text).toContain("OUTREACH_LIVE_PHONES");
  });
  test("the AI composer being off is a refusal, not a canned text", () => {
    expect(describeApiError(refused("ai_not_configured"))).toContain("Le composer IA est désactivé");
  });
});

describe("the ledger status in words", () => {
  test("accepted is never « delivered », and sending says its outcome is unknown", () => {
    expect(MESSAGE_STATUS_LABEL.sent).toBe("accepté");
    expect(MESSAGE_STATUS_LABEL.sending).toMatch(/issue inconnue/);
    expect(Object.values(MESSAGE_STATUS_LABEL).join(" ")).not.toMatch(/livré/);
  });
  test("the limits errors are in French", () => {
    expect(validateLimits({ max_per_day: "abc", max_per_hour: "100", min_delay_seconds: "999999" })).toEqual({
      max_per_day: "Messages par jour : saisissez un nombre entier",
      min_delay_seconds: "Délai minimal entre deux messages (secondes) : entre 0 et 86400",
    });
  });
});

describe("why a message was refused, in plain French", () => {
  test("the unverified sender domain seen in production says what to do in Resend", () => {
    const error = "authentication failed (Resend HTTP 403): Resend rejected the key or the sender: check RESEND_API_KEY and that the sender's domain is verified in Resend. Resend says: The plantiers.com domain is not verified. Please, add and verify your domain on https://resend.com/domains";
    expect(failureText(error)).toMatch(/^Le domaine de l'expéditeur n'est pas vérifié/);
    expect(failureText(error)).toMatch(/Resend › Domains/);
  });
  test("other refusals get their own words, and an unknown one says so without inventing", () => {
    expect(failureText("authentication failed (535): refused")).toMatch(/refusé la clé/);
    expect(failureText("Resend's sending limit is reached (HTTP 429: rate or daily quota): try again later")).toMatch(/limite d'envoi/);
    expect(failureText("Resend could not be reached")).toMatch(/rien n'est parti/);
    expect(failureText("something new")).toMatch(/détail technique/);
    expect(failureText(null)).toBeNull();
  });
  test("a sandbox refusal names the sandbox, not the recipient's address", () => {
    expect(failureText("recipient is not on the sandbox allowlist")).toMatch(/^Le bac à sable est actif/);
  });
  test("an unknown outcome is never called a refusal, and says nothing is re-sent", () => {
    for (const error of [
      "connection lost while sending (SMTPServerDisconnected): outcome unknown",
      "the connection to Resend was lost while sending",
      "Brevo did not answer in time after the message was sent",
    ]) {
      expect(failureText(error)).toMatch(/^Issue inconnue : le message a pu partir/);
    }
  });
  test("the kill switch, the sender, the plan, a provider outage, TLS and a missing channel each get their own words", () => {
    expect(failureText("sending halted by the kill switch")).toMatch(/arrêt d'urgence est actif/);
    expect(failureText("the sender address (OUTREACH_SENDER_*) is not valid")).toMatch(/adresse de l'expéditeur/);
    expect(failureText("the server refused the sender (553): no")).toMatch(/adresse de l'expéditeur/);
    expect(failureText("Brevo refused the message (HTTP 402): the plan or its daily quota does not allow it")).toMatch(/quota quotidien/);
    expect(failureText("Resend is failing on its side (HTTP 503): nothing was resent")).toMatch(/en panne de son côté/);
    expect(failureText("TLS error: certificate not trusted or host name mismatch")).toMatch(/^Erreur TLS/);
    expect(failureText("No e-mail provider is configured: set RESEND_API_KEY …")).toMatch(/Aucun canal d'envoi/);
    expect(failureText("Aucun fournisseur d'e-mail n'est configuré : …")).toMatch(/Aucun canal d'envoi/);
  });
});
