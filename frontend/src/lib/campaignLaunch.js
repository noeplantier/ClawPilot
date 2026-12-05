// What the server really did when a campaign step was launched or run. No invented numbers: the counters come from
// the response, and a refusal (pause, limit, kill switch) is shown as a refusal, not as a success.

const BLOCK_REASON = {
  paused: "Les envois sont en pause pour cette organisation",
  kill_switch: "Les envois sont arrêtés par l'arrêt d'urgence",
  limit_daily: "Limite d'envoi du jour atteinte",
  limit_hourly: "Limite d'envoi de l'heure atteinte",
  limit_delay: "Délai minimum entre deux messages non écoulé",
  provider_not_configured: "Aucun fournisseur configuré pour ce canal (Pilotage › Intégrations)",
};

const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;

export function describeLaunch(data) {
  const dispatched = data.dispatched ?? 0;
  const notAttempted = data.not_attempted ?? 0;
  if (data.blocked) {
    const reason = BLOCK_REASON[data.blocked.code] || data.blocked.message || data.blocked.code;
    return {
      level: "warning",
      text: `${reason} : ${plural(dispatched, "message")} transmis, ${plural(notAttempted, "lead")} non tenté${notAttempted > 1 ? "s" : ""}`,
    };
  }
  if (dispatched === 0) {
    return { level: "info", text: "Rien n'est parti (aucun lead éligible : contact ou consentement manquant)" };
  }
  return { level: "success", text: `${plural(dispatched, "message")} transmis au fournisseur` };
}

// The server answers a refused send with `detail: {code, message, retry_at}` and other errors with a string.
export function sendErrorText(err, fallback = "L'envoi a échoué") {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  return detail?.message || fallback;
}

export const launchErrorText = (err) => sendErrorText(err, "La campagne n'a pas pu être lancée");
