// Pure formatting of the execution console (GET /agents/runs). Every row is a run the server recorded; nothing is made up
// here: a state the server did not send is shown as it came, a missing duration is « — ».

export const STATE = {
  IDLE: { label: "Au repos", tone: "chip-ink" },
  QUEUED: { label: "En attente", tone: "chip-ink" },
  RUNNING: { label: "En cours", tone: "chip-warn" },
  COMPLETED: { label: "Terminé", tone: "chip-success" },
  FAILED: { label: "Échec", tone: "chip-danger" },
};
export const stateOf = (s) => STATE[s] || { label: s, tone: "chip-ink" };

export function durationText(ms) {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(s < 10 ? 1 : 0).replace(".", ",")} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function whenText(iso) {
  if (!iso) return "jamais";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });
}

// « 2 en cours · 1 échec » over the agents' states, or the plain fact that nothing ran yet.
export function summaryLine(agents) {
  const list = agents || [];
  if (!list.length || list.every((a) => a.state === "IDLE")) return "Aucun agent n'a encore exécuté de tâche.";
  const running = list.filter((a) => a.state === "RUNNING").length;
  const failed = list.filter((a) => a.state === "FAILED").length;
  return [running ? `${running} en cours` : null, failed ? `${failed} en échec` : null, `${list.filter((a) => a.state !== "IDLE").length} sur ${list.length} ont déjà travaillé`]
    .filter(Boolean)
    .join(" · ");
}
