/* global AbortController */
// Pure helpers for Settings > Integrations. The server computes every status (GET /settings/integrations); a live test only
// refines it for the session. Nothing here invents a status: no result means the server's status stands.

export const GROUPS = [
  ["data", "Données et hébergement"],
  ["sources", "Sources de prospects"],
  ["sending", "Envoi"],
  ["inbound", "Webhooks entrants"],
  ["ai", "Composer IA"],
];

// tone → chip class and sort weight (what needs attention first within a group)
export const TONE = {
  ready: { chip: "chip-success", rank: 5 },
  unchecked: { chip: "chip-cyan", rank: 4 },
  off: { chip: "chip-ink", rank: 3 },
  partial: { chip: "chip-warn", rank: 2 },
  missing: { chip: "chip-warn", rank: 1 },
  blocked: { chip: "chip-danger", rank: 0 },
};

// A failed live test: services the product can work without (it has a fallback) become "partial", the rest "blocked".
const SOFT_FAIL = new Set(["osm", "geocoder", "registry"]);

export function groupItems(items) {
  const byGroup = new Map(GROUPS.map(([key]) => [key, []]));
  for (const item of items || []) (byGroup.get(item.group) || byGroup.set(item.group, []).get(item.group)).push(item);
  return GROUPS.map(([key, label]) => [key, label, byGroup.get(key)]).filter(([, , list]) => list.length > 0);
}

// The status shown for an entry: the server's, refined by this session's test when there is one.
export function effective(item, result) {
  if (!result || result.outcome === "skipped" || result.outcome === "error") return { status: item.status, label: item.label };
  if (result.outcome === "passed") {
    const ms = result.latency_ms != null ? ` · ${result.latency_ms} ms` : "";
    return { status: "ready", label: `VÉRIFIÉ${ms}` };
  }
  return { status: SOFT_FAIL.has(item.id) ? "partial" : "blocked", label: "TEST EN ÉCHEC" };
}

export function summarize(items, results = {}) {
  const counts = { ready: 0, unchecked: 0, off: 0, partial: 0, missing: 0, blocked: 0 };
  for (const item of items || []) counts[effective(item, results[item.id]).status] += 1;
  const attention = counts.partial + counts.missing + counts.blocked;
  return { ...counts, attention, total: (items || []).length };
}

export function testable(items) {
  return (items || []).filter((i) => i.test);
}

// What to paste into the hosting dashboard: names only, one per line. Values are typed by the owner there, never here.
export function needsList(item) {
  return (item.needs || []).join("\n");
}

export const GEOCODER_URL = "https://geo.api.gouv.fr/communes?nom=Lyon&fields=nom&limit=1";
export const GEOCODER_FALLBACK_URL = "https://api-adresse.data.gouv.fr/search/?q=Lyon&type=municipality&limit=1";

// One call, bounded in time: { found } when the service answered, { error } with the reason when it did not.
async function askTownService(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    const body = await response.json();
    const list = Array.isArray(body) ? body : body?.features;
    return { found: Array.isArray(list) && list.length > 0 };
  } catch (e) {
    return { error: e && e.name === "AbortError" ? `pas de réponse en ${Math.round(timeoutMs / 1000)} s` : "la requête a été bloquée ou le réseau est coupé" };
  } finally {
    clearTimeout(timer);
  }
}

// The town search of the map is called from the browser, so the browser is what gets tested: the official communes list first, the
// address service as the map's fallback. `fetchImpl` is injectable for tests.
export async function testGeocoder(fetchImpl = fetch, { timeoutMs = 8000, now = () => Date.now() } = {}) {
  const started = now();
  const first = await askTownService(fetchImpl, GEOCODER_URL, timeoutMs);
  if (first.found) return { ok: true, outcome: "passed", latency_ms: now() - started, detail: "La liste officielle des communes a répondu depuis votre navigateur." };
  const second = await askTownService(fetchImpl, GEOCODER_FALLBACK_URL, timeoutMs);
  const latency = now() - started;
  const why = (r) => r.error || "réponse sans résultat pour une ville connue";
  if (second.found) {
    return { ok: true, outcome: "passed", latency_ms: latency, detail: `La liste des communes n'a pas suffi (${why(first)}) ; le service d'adresses, si : la recherche de ville fonctionne par son repli.` };
  }
  if (first.error && second.error) {
    return { ok: false, outcome: "failed", latency_ms: null, detail: `La recherche de ville est injoignable depuis votre navigateur : liste des communes : ${first.error} ; service d'adresses : ${second.error}.` };
  }
  return { ok: false, outcome: "failed", latency_ms: latency, detail: `La recherche de ville a répondu sans résultat pour une ville connue (liste des communes : ${why(first)} ; service d'adresses : ${why(second)}).` };
}
