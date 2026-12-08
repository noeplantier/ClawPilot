// The five primary sections of the application, and the screens each one holds. Pure: no React, no network.
//
// The sidebar shows exactly these five entries. The one you are in lists its screens right under it (there is no top bar any
// more): navigation inside a section, not a seventh, eighth… entry. The go-to palette (Ctrl+K) lists every screen of every
// section too. Every screen that exists belongs to one section; the tests check that none is left out, and every old path
// keeps working.
export const SECTIONS = [
  {
    id: "overview",
    label: "Command Center",
    to: "/app/dashboard",
    icon: "SquaresFour",
    blurb: "KPI en temps réel, alertes, activité et santé du système.",
    tabs: [
      { to: "/app/dashboard", label: "Vue d'ensemble", testId: "tab-dashboard" },
      { to: "/app/analytics", label: "Analytics", testId: "tab-analytics" },
      { to: "/app/system", label: "Opérations", testId: "tab-system" },
    ],
  },
  {
    id: "prospecting",
    // « Carte » : the map is the entry of prospecting (its search, filters and previews lead to the CRM)
    label: "Carte",
    to: "/app/map",
    icon: "MapTrifold",
    blurb: "Prospection : carte (recherche, filtres, aperçus reliés au CRM), sources et import.",
    tabs: [
      { to: "/app/map", label: "Carte", testId: "tab-map" },
      { to: "/app/prospects", label: "Prospects", testId: "tab-prospects" },
      { to: "/app/leads", label: "CRM", testId: "tab-crm" },
      { to: "/app/prospects/review", label: "À traiter", testId: "tab-review", also: [{ to: "/app/prospects/to-enrich", label: "À enrichir" }] },
      { to: "/app/sources", label: "Sources", testId: "tab-sources", also: [{ to: "/app/prospects/import", label: "Importer une liste" }] },
    ],
  },
  {
    id: "batches",
    label: "Lots",
    to: "/app/batches",
    icon: "Stack",
    blurb: "Lancements, progression et historique des recherches, imports et brouillons.",
    tabs: [{ to: "/app/batches", label: "Historique", testId: "tab-batches" }],
  },
  {
    id: "outreach",
    label: "AI Outreach",
    to: "/app/drafts",
    icon: "PaperPlaneTilt",
    blurb: "Brouillons IA, campagnes, envois e-mail/WhatsApp et réponses.",
    tabs: [
      { to: "/app/drafts", label: "Brouillons IA", testId: "tab-drafts" },
      { to: "/app/campaigns", label: "Campagnes", testId: "tab-campaigns", also: [{ to: "/app/journey", label: "Campagne par zone" }, { to: "/app/launch", label: "Campagne individuelle" }] },
      { to: "/app/messages", label: "Boîte de réception", testId: "tab-messages", also: [{ to: "/app/settings/offer", label: "Offres" }], keywords: ["offre", "envoi par lots"] },
      { to: "/app/sending", label: "Canaux", testId: "tab-sending" },
      { to: "/app/batches", label: "Historique", testId: "tab-batches" },
    ],
  },
  {
    id: "automation",
    label: "Automations",
    to: "/app/automation-max",
    icon: "Lightning",
    blurb: "Mandat autonome, agents et exécution contrôlée.",
    tabs: [
      { to: "/app/automation-max", label: "Automatisation max", testId: "tab-automation-max", keywords: ["Automatisation max"] },
      { to: "/app/agents", label: "Agents", testId: "tab-agents" },
    ],
  },
  {
    id: "control",
    label: "Settings",
    to: "/app/settings",
    icon: "Gear",
    blurb: "Intégrations, identité d'envoi, conformité et réglages.",
    tabs: [
      { to: "/app/settings", label: "Intégrations & réglages", testId: "tab-settings" },
    ],
  },
];

export const pathOf = (to) => String(to || "").split("?")[0].replace(/\/$/, "") || "/";

// The paths a tab answers for: its own, plus the screens merged into it (`also`), so an old link still lands on the right entry.
export const tabPaths = (tab) => [pathOf(tab.to), ...(tab.also || []).map((a) => pathOf(a.to))];

// The section a path belongs to. The longest matching tab wins (/app/prospects/review is "À vérifier", not "Prospects"),
// so a nested path never lands in the wrong section; null for a path outside the app.
export function sectionOf(pathname) {
  const path = pathOf(pathname);
  let best = null;
  let bestLength = -1;
  for (const section of SECTIONS) {
    for (const tab of section.tabs) {
      for (const p of tabPaths(tab)) {
        if ((path === p || path.startsWith(`${p}/`)) && p.length > bestLength) {
          best = section;
          bestLength = p.length;
        }
      }
    }
  }
  return best;
}

// The tab that is current: the longest tab path the address starts with (a prospect's sheet keeps "Prospects").
export function activeTab(section, pathname) {
  if (!section) return null;
  const path = pathOf(pathname);
  let best = null;
  let bestLength = -1;
  for (const tab of section.tabs) {
    for (const p of tabPaths(tab)) {
      if (!(path === p || path.startsWith(`${p}/`))) continue;
      if (p.length > bestLength) {
        best = tab;
        bestLength = p.length;
      }
    }
  }
  return best;
}

