/* global ResizeObserver, AbortController, requestAnimationFrame, cancelAnimationFrame */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ArrowRight, ArrowsOut, ArrowsIn, CaretDown, CaretUp, Eye, EyeSlash, MagnifyingGlass, Moon, Sun, X } from "@phosphor-icons/react";
import { useAuth } from "@/contexts/AuthContext";
import { campaignsApi, canDecide, mapApi, prospectsApi, useAsync } from "@/lib/outreach";
import * as swr from "@/lib/swr";
import { describeApiError } from "@/lib/outreachFormat";
import { isTypingTarget, readPref, writePref } from "@/lib/uiPrefs";
import {
  CATEGORY_LABELS, MAX_SITES_CHECKED, areaTooLarge, classifyProspect, markerColor,
  breakdownText, journeyLink, panelPadding, reachablePlace, readyOnly, readySummary, resultBreakdown, summaryText, zoneOf, zoneSummary,
} from "@/lib/mapSearch";
import { fetchOverpass } from "@/lib/overpassBrowser";
import { ATTEST_PREF, ATTEST_TEXT, addManyBodies, describeAddedMany, sumAdded } from "@/lib/mapQuickAdd";
import { nextDelay, startBurst, withSecondary } from "@/lib/pollPlan";
import { canRetryInBrowser, jobLine, runSearch } from "@/lib/mapJobs";
import {
  EMPTY_FILTER, applyFilter, campaignPick, clusterPoints, clusterSize, emptyListText, facets, filterSummary, hasFilter, newIds, signalLabel,
} from "@/lib/mapCluster";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/outreach/States";
import PlacePopup from "@/components/outreach/PlacePopup";
import AddedCard from "@/components/outreach/AddedCard";
import DraftJobsStrip from "@/components/outreach/DraftJobsStrip";
import CityBox, { lookup } from "@/components/outreach/CityBox";
import MapHud from "@/components/outreach/MapHud";
import ProspectPreview from "@/components/outreach/ProspectPreview";
import { PIPELINE, stageMeta } from "@/lib/crmFormat";
import { REVIEW_LABEL } from "@/lib/mapPreview";
import { centroids, fold, zoomFor } from "@/lib/cityComplete";

const START = { center: [45.764, 4.8357], zoom: 14 }; // Lyon; move the map anywhere in the world
// One real map: the standard OpenStreetMap tiles. The "night" look is a CSS filter on them (index.css, .map-stage), so there is still one
// source and one attribution; "Classic map" turns the filter off.
const OSM_STANDARD = { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", credit: "© OpenStreetMap contributors" };
const GLASS = "glass map-glass rounded-2xl";

const clusterIcon = (n) => {
  const size = clusterSize(n);
  return L.divIcon({ className: "map-pin", html: `<span class="map-cluster" style="width:${size}px;height:${size}px">${n}</span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
};

const esc = (v) => String(v || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const minePin = (p, fresh) => {
  const cls = classifyProspect(p);
  return L.divIcon({
    className: "map-pin",
    html: `<span style="--c:${cls.color};--glow:${cls.glow}" class="map-pin-square${fresh ? " is-new" : ""}${cls.tier === "HOT" ? " is-hot" : ""}" title="${esc(cls.label)} : ${esc(p.name)}"></span>`,
    iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -10],
  });
};

const pin = (p, active) =>
  L.divIcon({
    className: "map-pin",
    html: `<span style="--c:${markerColor(p)}" class="map-pin-dot${active ? " is-active" : ""}"></span>`,
    iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -10],
  });

const bounds = (map) => {
  const b = map.getBounds();
  return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
};

// The selection of the map, added to the CRM in ONE click: the same attested import as a single pin, for every selected place.
// The attestation is asked once and remembered on this browser (every request still carries it and is audited server-side).
function ImportPanel({ selected, onDone, open, onToggle, onClose, onRefresh }) {
  const [attest, setAttest] = useState(() => readPref(ATTEST_PREF, false));
  const [checkSites, setCheckSites] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const remember = (value) => { setAttest(value); writePref(ATTEST_PREF, value); };
  const send = async (approve) => {
    setBusy(approve ? "crm" : "review");
    setError(null);
    try {
      const answers = [];
      for (const body of addManyBodies(selected, { approve, checkWebsite: checkSites })) answers.push(await mapApi.addMany(body));
      toast.success(describeAddedMany(sumAdded(answers)).join(" "));
      if (onRefresh) onRefresh();
      onDone();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy("");
    }
  };
  const n = selected.length;
  return (
    <div className="rounded-xl border border-brand-violet/30 bg-white/[0.04] p-3 space-y-3" data-testid="map-import">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">{n} établissement{n === 1 ? "" : "s"} sélectionné{n === 1 ? "" : "s"}</h2>
        <div className="flex gap-1">
          <button className="btn-ghost !px-2 !py-1" onClick={onToggle} aria-expanded={open} aria-label={open ? "Réduire" : "Déplier"} data-testid="import-minimise">
            {open ? <CaretDown size={14} /> : <CaretUp size={14} />}
          </button>
          <button className="btn-ghost !px-2 !py-1" onClick={onClose} aria-label="Fermer et vider la sélection" data-testid="import-close"><X size={14} /></button>
        </div>
      </div>
      {!attest && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={attest} onChange={(e) => remember(e.target.checked)} className="mt-1" data-testid="map-attest" />
          <span>{ATTEST_TEXT} <span className="text-soft">(demandé une seule fois sur ce navigateur)</span></span>
        </label>
      )}
      <button className="btn-primary w-full justify-center" disabled={Boolean(busy) || !attest || n === 0} onClick={() => send(true)} data-testid="map-import-run">
        {busy === "crm" ? "AJOUT EN COURS…" : `AJOUTER ${n} AU CRM`}
      </button>
      {error && <div role="alert" className="text-sm text-red-300" data-testid="map-import-error">{error}</div>}
      {open && (
        <div className="space-y-2 text-xs text-soft">
          <p>Origine : la page OpenStreetMap de chaque lieu. Rien n&apos;est envoyé ; un prospect rejeté par une personne reste rejeté.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={checkSites} onChange={(e) => setCheckSites(e.target.checked)} className="mt-0.5" data-testid="map-check-sites" />
            <span>Chercher un e-mail public sur le site de chaque établissement (robots.txt respecté, {MAX_SITES_CHECKED} sites au plus). Nécessite FEATURE_EXTERNAL_SOURCES.</span>
          </label>
          <button className="btn-ghost" disabled={Boolean(busy) || !attest || n === 0} onClick={() => send(false)} data-testid="map-import-review">
            {busy === "review" ? "AJOUT EN COURS…" : "AJOUTER EN RELECTURE SEULEMENT"}
          </button>
        </div>
      )}
    </div>
  );
}

function MapView({ canImport }) {
  const root = useRef(null);
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const [category, setCategory] = useState("restaurants");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [job, setJob] = useState(null); // the persisted search shown on the map (running, failed or done)
  const [retrying, setRetrying] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [tooLarge, setTooLarge] = useState(false);
  const [searchOpen, setSearchOpen] = useState(() => readPref("map.search", true)); // the "Map search" card, or a small pill
  const [overlaysHidden, setOverlaysHidden] = useState(false); // every panel hidden: just the map
  const [importOpen, setImportOpen] = useState(true); // the import form of the selection, expanded or minimised
  const [full, setFull] = useState(false);
  const [night, setNight] = useState(() => readPref("map.night", true)); // the futuristic night look, or the classic OpenStreetMap look
  const [center, setCenter] = useState(START.center); // where the view is centred, for the head-up display
  // my leads per town, counted by the server (null until loaded); the last answer is shown at once, then replaced
  const [cityStats, setCityStats] = useState(() => { const hit = swr.read("map:cities"); return hit ? hit.data : null; });
  const [mine, setMine] = useState(() => { const hit = swr.read("map:prospects"); return hit ? hit.data : []; });
  // every source id already held (qualified or not): the search hides those places instead of offering them again
  const [knownList, setKnownList] = useState(() => { const hit = swr.read("map:known"); return hit ? hit.data : []; });
  const burstUntil = useRef(0); // refresh every ~2 s until then (a search, an addition…), every ~10 s otherwise
  const [showMine, setShowMine] = useState(true);
  // A search result is a place, not a lead yet (no score): it is drawn only with a published phone AND e-mail, unless asked.
  const [showAllFound, setShowAllFound] = useState(() => readPref("map.allfound", false));
  const mineLayer = useRef(null);
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [zoom, setZoom] = useState(START.zoom);
  const [group, setGroup] = useState(null); // the prospects of the cluster the user clicked
  const [picked, setPicked] = useState(new Set());
  const [fresh, setFresh] = useState(new Set());
  const [updatedAt, setUpdatedAt] = useState(null);
  const [stale, setStale] = useState(false);
  const [starting, setStarting] = useState(false);
  const previous = useRef(null);
  const lastBody = useRef(null); // the last answer, serialised: an identical poll changes nothing (an open preview stays open)
  const [openMine, setOpenMine] = useState(null); // the prospect whose marker preview is open
  const openMineRef = useRef(null);
  const mineMarkers = useRef(new Map());
  const pullRef = useRef(null);
  const hosts = useRef(new Map()); // one stable DOM node per place: the popup content is rendered into it
  const markers = useRef(new Map());
  const navigate = useNavigate();
  const hostFor = (id) => {
    let host = hosts.current.get(id);
    if (!host) { host = document.createElement("div"); hosts.current.set(id, host); }
    return host;
  };

  useEffect(() => {
    const m = L.map(el.current, {
      center: START.center, zoom: START.zoom, zoomControl: false, zoomSnap: 0.5, zoomDelta: 0.5, wheelPxPerZoomLevel: 100,
      attributionControl: false,
    });
    L.tileLayer(OSM_STANDARD.url, { maxZoom: 19, attribution: OSM_STANDARD.credit }).addTo(m);
    L.control.attribution({ position: "bottomright", prefix: false }).addTo(m);
    L.control.zoom({ position: "bottomleft" }).addTo(m);
    L.control.scale({ position: "bottomleft", imperial: false }).addTo(m);
    mineLayer.current = L.layerGroup().addTo(m);
    layer.current = L.layerGroup().addTo(m);
    const check = () => setTooLarge(areaTooLarge(bounds(m)));
    m.on("moveend", check);
    m.on("zoomend", () => setZoom(m.getZoom()));
    m.on("moveend", () => { const c = m.getCenter(); setCenter([c.lat, c.lng]); });
    check();
    map.current = m;
    const watch = new ResizeObserver(() => m.invalidateSize());
    watch.observe(el.current);
    return () => { watch.disconnect(); m.remove(); };
  }, []);

  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => writePref("map.search", searchOpen), [searchOpen]);
  useEffect(() => writePref("map.allfound", showAllFound), [showAllFound]);

  // "H" hides or shows every panel (never while typing in a field); Escape brings them back.
  useEffect(() => {
    const onKey = (e) => {
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "h" || e.key === "H") setOverlaysHidden((v) => !v);
      if (e.key === "Escape") setOverlaysHidden(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (root.current && root.current.requestFullscreen) root.current.requestFullscreen();
  };

  const goTo = useCallback((town) => map.current.flyTo([town.lat, town.lon], zoomFor(town.population), { duration: 1.2 }), []);

  // Near real time without a WebSocket (none on the free plan): ask again every ~10 s, every ~2 s for two minutes after an action,
  // never while the tab is hidden (it refreshes the moment it is shown), slower when the server fails. A newer request cancels
  // the one still in flight, so an old answer never overwrites a new one. The last answer stays on screen if a poll fails.
  useEffect(() => {
    let alive = true;
    let timer = null;
    let controller = null;
    let tick = 0;
    let failures = 0;
    const schedule = () => {
      if (!alive) return;
      timer = setTimeout(run, nextDelay({ now: Date.now(), burstUntil: burstUntil.current, hidden: document.hidden, failures }));
    };
    async function run() {
      timer = null;
      if (document.hidden) { schedule(); return; }
      if (controller) controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      if (withSecondary(tick++)) {
        // the town counts and the known ids change slowly: they ride on every third refresh, a failure keeps the last ones
        mapApi.cities({ signal }).then((rows) => { swr.write("map:cities", rows); if (alive) setCityStats(rows); }).catch(() => {});
        mapApi.known({ signal }).then((ids) => { swr.write("map:known", ids); if (alive) setKnownList(ids); }).catch(() => {});
      }
      try {
        const rows = await mapApi.prospects({ signal });
        if (!alive) return;
        const body = JSON.stringify(rows);
        if (body !== lastBody.current) {
          lastBody.current = body;
          setFresh(newIds(previous.current, rows));
          previous.current = rows;
          swr.write("map:prospects", rows);
          setMine(rows);
        } else {
          setFresh((f) => (f.size ? new Set() : f)); // the pulse of new prospects ends; nothing else is redrawn
        }
        setUpdatedAt(new Date());
        setStale(false);
        failures = 0;
      } catch (e) {
        if (e && (e.name === "CanceledError" || e.code === "ERR_CANCELED")) return; // replaced by a newer request: it schedules the next
        failures += 1;
        if (alive) setStale(true);
      }
      schedule();
    }
    const refresh = () => { if (timer) clearTimeout(timer); run(); };
    pullRef.current = () => { burstUntil.current = startBurst(Date.now(), burstUntil.current); tick = 0; refresh(); };
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    run();
    return () => { alive = false; if (timer) clearTimeout(timer); if (controller) controller.abort(); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  const ready = useMemo(() => readyOnly(mine), [mine]); // the only prospects drawn: the server's qualified ones (e-mail, phone, address, position)
  const shown = useMemo(() => applyFilter(ready, filter), [ready, filter]);
  const options = useMemo(() => facets(ready), [ready]);

  // A popup must never open under a panel: keep the map's auto-pan away from the search card and the results drawer.
  const pad = useMemo(() => panelPadding({ narrow: window.innerWidth < 768, open: searchOpen, hidden: overlaysHidden }), [searchOpen, overlaysHidden]);
  // A marker's preview is a React card (ProspectPreview) rendered into the marker's own popup node: only the open one is
  // rendered. A redraw (a filter, a new answer) reopens the preview that was open if its marker is still there.
  useEffect(() => {
    if (!mineLayer.current) return;
    const wasOpen = openMineRef.current;
    mineLayer.current.clearLayers();
    mineMarkers.current = new Map();
    if (!showMine) return;
    clusterPoints(shown, zoom).forEach((c) => {
      if (c.count === 1) {
        const p = c.members[0];
        const marker = L.marker([p.lat, p.lon], { icon: minePin(p, fresh.has(p.id)), title: p.name }).bindPopup(hostFor(`mine:${p.id}`), {
          className: "map-popup", minWidth: 260, maxWidth: 300, autoPanPaddingTopLeft: pad.topLeft, autoPanPaddingBottomRight: pad.bottomRight,
        });
        marker.on("popupopen", () => { openMineRef.current = p.id; setOpenMine(p.id); });
        marker.on("popupclose", () => { if (openMineRef.current === p.id) { openMineRef.current = null; setOpenMine(null); } });
        marker.addTo(mineLayer.current);
        mineMarkers.current.set(p.id, marker);
        return;
      }
      const marker = L.marker([c.lat, c.lon], { icon: clusterIcon(c.count), title: `${c.count} prospects qualifiés` });
      marker.on("click", () => {
        setGroup(c.members);
        setSearchOpen(true);
        const lats = c.members.map((m) => m.lat);
        const lons = c.members.map((m) => m.lon);
        if (Math.min(...lats) !== Math.max(...lats) || Math.min(...lons) !== Math.max(...lons)) {
          map.current.fitBounds([[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]], { maxZoom: 17, padding: [60, 60] });
        }
      });
      marker.addTo(mineLayer.current);
    });
    if (wasOpen && mineMarkers.current.has(wasOpen)) mineMarkers.current.get(wasOpen).openPopup();
  }, [shown, showMine, zoom, fresh, pad]);

  // the preview is rendered after the popup opened: let Leaflet measure it again so it is never cut
  useEffect(() => {
    if (!openMine) return undefined;
    const frame = requestAnimationFrame(() => { const m = mineMarkers.current.get(openMine); if (m && m.getPopup()) m.getPopup().update(); });
    return () => cancelAnimationFrame(frame);
  }, [openMine]);

  // A stage moved from a preview: shown at once (the next poll confirms it from the server).
  const onStageMoved = useCallback((id, stage) => {
    setMine((rows) => rows.map((p) => (p.id === id ? { ...p, stage } : p)));
    if (pullRef.current) pullRef.current();
  }, []);
  const openProspect = openMine ? shown.find((p) => p.id === openMine) : null;

  const startCampaign = async () => {
    const { ids, excluded } = campaignPick(ready, picked);
    setStarting(true);
    try {
      const c = await campaignsApi.create({ name: `Sélection carte ${new Date().toISOString().slice(0, 10)}`, goal: "Prospects choisis sur la carte" });
      await campaignsApi.assign(c.id, ids);
      toast.success(`Campagne créée avec ${ids.length} prospect${ids.length === 1 ? "" : "s"} approuvé${ids.length === 1 ? "" : "s"}${excluded ? ` (${excluded} non approuvé${excluded === 1 ? "" : "s"}, laissé${excluded === 1 ? "" : "s"} de côté)` : ""}. Rien n'est envoyé : ouvrez-la pour ajouter les étapes.`);
      navigate(`/app/campaigns?campaign=${c.id}`); // the new draft opens at once
    } catch (e) {
      toast.error(`${describeApiError(e)} La campagne a été créée vide : aucun prospect n'y a été ajouté.`);
    } finally {
      setStarting(false);
    }
  };
  const togglePick = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const byHeat = (a, b) => ((b.heat && b.heat.value) || 0) - ((a.heat && a.heat.value) || 0);
  const list = group ? [...group].sort(byHeat) : [...shown].sort(byHeat).slice(0, 30); // hottest first
  const pickInfo = campaignPick(ready, picked);

  const known = useMemo(() => new Set(knownList), [knownList]);
  const positions = useMemo(() => centroids(mine), [mine]); // where my prospects of each town are: a town of my leads is reachable at once

  // "Open on the map" from a suggested zone (?city=Lyon): fly there once, from my own prospects of that town when I have some,
  // else from the official communes list. Done after the first poll, so a town of my leads never costs a lookup.
  const [searchParams] = useSearchParams();
  const wanted = searchParams.get("city");
  const flownTo = useRef(null);
  useEffect(() => {
    if (!wanted || !updatedAt || flownTo.current === wanted || !map.current) return;
    flownTo.current = wanted;
    const at = positions.get(fold(wanted));
    if (at) { goTo({ lat: at.lat, lon: at.lon, population: null }); return; }
    lookup(wanted).then((towns) => { const town = towns.find((t) => t.lat !== null && t.lat !== undefined); if (town) goTo(town); }).catch(() => {});
  }, [wanted, updatedAt, positions, goTo]);
  // A place already in the prospects is shown by its prospect pin, not offered again.
  const places = useMemo(() => {
    const unique = new Map();
    for (const place of result?.places || []) {
      if (!known.has(place.external_id) && !unique.has(place.external_id)) unique.set(place.external_id, place);
    }
    return [...unique.values()];
  }, [result, known]);
  const found = useMemo(() => (showAllFound ? places : places.filter(reachablePlace)), [places, showAllFound]);
  const breakdown = useMemo(() => resultBreakdown(result?.places || [], known), [result, known]);
  const toggle = useCallback((id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);

  useEffect(() => {
    if (!layer.current) return;
    layer.current.clearLayers();
    markers.current = new Map();
    found.forEach((p) => {
      const marker = L.marker([p.lat, p.lon], { icon: pin(p, selected.has(p.external_id)), title: p.name }).bindPopup(hostFor(p.external_id), {
        className: "map-popup", minWidth: 250, maxWidth: 300, autoPanPaddingTopLeft: pad.topLeft, autoPanPaddingBottomRight: pad.bottomRight,
      });
      marker.on("dblclick", () => toggle(p.external_id));
      marker.addTo(layer.current);
      markers.current.set(p.external_id, marker);
    });
  }, [found, selected, toggle, pad]);

  // A place was added: show it at once among "my prospects" (the next poll confirms it) and say what happened.
  const [added, setAdded] = useState(null); // the answer of the last addition, kept until closed
  const onAdded = useCallback((out, place, ctx) => {
    setAdded({ out, siteAsked: Boolean(ctx && ctx.siteAsked) });
    if (pullRef.current) pullRef.current();
    setSelected((s) => { const n = new Set(s); n.delete(place.external_id); return n; });
  }, []);
  const addOff = canImport ? null : "L'ajout de lieux est désactivé : activez FEATURE_PROSPECT_IMPORT=true sur le serveur.";
  const openPlace = (p) => {
    map.current.flyTo([p.lat, p.lon], 18, { duration: 0.8 });
    const marker = markers.current.get(p.external_id);
    if (marker) setTimeout(() => marker.openPopup(), 850);
  };

  const show = useCallback((out) => {
    setResult(out);
    setSelected(new Set());
    setSearchOpen(true);
  }, []);

  const search = useCallback(async () => {
    burstUntil.current = startBurst(Date.now(), burstUntil.current);
    setBusy(true);
    setError(null);
    setJob(null);
    try {
      const out = await runSearch(mapApi, { ...bounds(map.current), category }, { onUpdate: setJob });
      setJob(out.job);
      if (out.places) show(out.places);
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
    }
  }, [category, show]);

  // After a refresh, a sign-in elsewhere or another device: the last finished search of the organisation comes back from the database.
  useEffect(() => {
    let alive = true;
    mapApi.recent(5).then(async (jobs) => {
      const last = jobs.find((j) => j.status === "succeeded");
      if (!last || !alive) return;
      const places = await mapApi.places(last.id);
      if (!alive) return;
      setJob(last);
      setCategory(last.category);
      show(places);
      map.current.fitBounds([[last.south, last.west], [last.north, last.east]]);
    }).catch(() => {});
    return () => { alive = false; };
  }, [show]);

  // Explicit fallback when the server could not reach OpenStreetMap: this browser asks a public server, the server stores the answer.
  const retryInBrowser = async () => {
    setRetrying(true);
    setError(null);
    try {
      const data = await fetchOverpass(job.fallback.query, job.fallback.endpoints, { relay: true });
      const done = await mapApi.ingest(job.id, data);
      setJob(done);
      show(await mapApi.places(done.id));
    } catch (e) {
      setError(e && e.failures ? e.message : describeApiError(e));
    } finally {
      setRetrying(false);
    }
  };

  const chosen = found.filter((p) => selected.has(p.external_id));

  return (
    <div ref={root} className={`map-stage ${night ? "" : "map-classic"} relative w-full h-[calc(100svh-11rem)] md:h-full min-h-0 md:min-h-[28rem] overflow-hidden`} data-testid="map-page" data-look={night ? "night" : "classic"}>
      <div ref={el} className="absolute inset-0 z-0" data-testid="map" aria-label="Carte interactive" />
      {/* decorative head-up display: vignette and corner brackets (aria-hidden), a radar sweep while a search is running, the position readout */}
      <div className="map-hud-vignette" aria-hidden="true" />
      {night && ["tl", "tr", "bl", "br"].map((c) => <span key={c} className={`map-hud-corner ${c}`} aria-hidden="true" />)}
      {busy && (
        <div className="map-scan" aria-hidden="true" data-testid="map-scan">
          <span className="map-scan-label">INTERROGATION D&apos;OPENSTREETMAP…</span>
        </div>
      )}
      {!overlaysHidden && <MapHud center={center} zoom={zoom} busy={busy} tooLarge={tooLarge} />}
      {added && <AddedCard out={added.out} siteAsked={added.siteAsked} onClose={() => setAdded(null)} className="absolute z-[502] bottom-12 left-3 md:left-1/2 md:-translate-x-1/2" />}
      {found.map((p) => createPortal(<PlacePopup key={p.external_id} place={p} canAdd={canImport} offReason={addOff} onAdded={onAdded} />, hostFor(p.external_id)))}
      {openProspect && createPortal(<ProspectPreview key={`${openProspect.id}:${openProspect.stage || ""}`} prospect={openProspect} onMoved={onStageMoved} />, hostFor(`mine:${openProspect.id}`))}

      {/* always visible: hide every panel to see the whole map, or go full screen */}
      <div className={`absolute z-[503] top-3 right-3 md:left-1/2 md:right-auto md:-translate-x-1/2 flex gap-1 p-1 ${GLASS} !rounded-full`} role="toolbar" aria-label="Affichage de la carte">
        <button className="btn-ghost !rounded-full !px-3 !py-1 text-xs" onClick={() => setOverlaysHidden((v) => !v)} aria-pressed={overlaysHidden} title="Masquer ou afficher les panneaux (H)" data-testid="map-hide-panels">
          {overlaysHidden ? <Eye size={14} /> : <EyeSlash size={14} />} {overlaysHidden ? "AFFICHER LES PANNEAUX" : "CARTE SEULE"}
        </button>
        <button className="btn-ghost !rounded-full !px-2 !py-1" onClick={() => setNight((v) => { writePref("map.night", !v); return !v; })} aria-pressed={night}
          aria-label={night ? "Passer à la carte classique" : "Passer à la carte de nuit"} title={night ? "Carte classique" : "Carte de nuit"} data-testid="map-look">
          {night ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        <button className="btn-ghost !rounded-full !px-2 !py-1" onClick={toggleFull} aria-label={full ? "Quitter le plein écran" : "Plein écran"} data-testid="map-fullscreen">
          {full ? <ArrowsIn size={14} /> : <ArrowsOut size={14} />}
        </button>
      </div>

      {/* ONE panel "Prospection": zone and criteria, the search and its progress, the results, the way to the campaign.
          Minimised, it is a small pill that keeps the search button and the status in view. */}
      {!overlaysHidden && !searchOpen && (
        <div className={`absolute z-[500] top-14 left-3 md:top-3 flex items-center gap-2 p-2 ${GLASS} !rounded-full`} data-testid="map-search-pill">
          <button className="btn-ghost !rounded-full !px-3 !py-1 text-xs" onClick={() => setSearchOpen(true)} aria-label="Ouvrir le panneau Prospection" aria-expanded="false" data-testid="map-search-expand">
            <CaretDown size={14} /> PROSPECTION
          </button>
          <button className="btn-ink !rounded-full !px-3 !py-1 text-xs" onClick={search} disabled={busy || tooLarge} data-testid="map-search">
            <MagnifyingGlass size={14} /> {busy ? "RECHERCHE…" : "RECHERCHER"}
          </button>
          {job && (
            <span className="max-w-[14rem] truncate pr-2 text-[11px] text-soft" role="status" aria-live="polite" data-testid="map-pill-status">
              {job.status === "failed" ? "Recherche échouée : ouvrez le panneau" : jobLine(job)}
            </span>
          )}
        </div>
      )}
      {!overlaysHidden && searchOpen && (
        <aside className={`absolute z-[500] top-14 left-3 right-3 md:top-3 md:bottom-8 md:right-auto md:w-[27rem] max-h-[calc(100%-4rem)] md:max-h-none flex flex-col overflow-hidden ${GLASS}`} aria-label="Prospection" data-testid="map-search-card">
          <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2 border-b border-border">
            <div>
              <div className="eyebrow">prospection</div>
              <h1 className="text-2xl font-black tracking-tighter leading-none">Prospection</h1>
            </div>
            <button className="btn-ghost !px-2" onClick={() => setSearchOpen(false)} aria-label="Réduire le panneau Prospection" aria-expanded="true" data-testid="map-search-minimise">
              <CaretUp size={16} />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* 1 · the zone and the essential criteria */}
            <section className="p-4 space-y-3" aria-label="Zone et critères">
              <h2 className="eyebrow" data-testid="map-step-zone">1 · Zone</h2>
              <CityBox stats={cityStats} positions={positions} onPick={goTo} />
              <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Catégorie d'établissement">
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <button key={k} onClick={() => setCategory(k)} aria-pressed={category === k} data-testid={`map-cat-${k}`}
                    className={`px-3 py-1 rounded-full text-xs border transition-colors ${category === k ? "bg-brand-violet text-white border-brand-violet" : "bg-card border-border hover:bg-white/[0.04]"}`}>
                    {v.split(",")[0].split(" (")[0]}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs" data-testid="map-mine-toggle">
                <input type="checkbox" checked={showMine} onChange={(e) => setShowMine(e.target.checked)} />
                <span><b>Prospects qualifiés</b> (carrés) — {readySummary(mine)}</span>
              </label>
              {mine.length > 0 && showMine && (
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-soft" data-testid="map-legend">
                  <span className="inline-flex items-center gap-1"><span className="map-legend-square is-hot" aria-hidden="true" /> Hot : qualifié + intention observée et sourcée</span>
                  <span className="inline-flex items-center gap-1"><span className="map-legend-square" aria-hidden="true" /> Qualifié prioritaire</span>
                </p>
              )}
              <DraftJobsStrip />
              {mine.length > 0 && showMine && (
                <div className="space-y-2" data-testid="map-filters">
                  <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Priorité" data-testid="filter-priority">
                    {[["", `Tous (${ready.length})`], ["hot", `Hot — intention observée (${options.hot})`], ["qualified", `Qualifiés (${ready.length - options.hot})`]].map(([key, label]) => (
                      <button key={key || "all"} type="button" role="radio" aria-checked={filter.priority === key} onClick={() => setFilter({ ...filter, priority: key })} data-testid={`filter-priority-${key || "all"}`}
                        className={`px-2.5 py-1 rounded-full text-xs border ${filter.priority === key ? "bg-brand-violet text-white border-brand-violet" : "bg-card border-border hover:border-white/20"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select className="neo-input" aria-label="Étape du CRM" value={filter.stage} onChange={(e) => setFilter({ ...filter, stage: e.target.value })} data-testid="filter-stage">
                      <option value="">Étapes CRM</option>
                      {PIPELINE.map((s) => {
                        const n = (options.stages.find((x) => x.value === s.key) || { count: 0 }).count;
                        return <option key={s.key} value={s.key}>{s.label} ({n})</option>;
                      })}
                    </select>
                    <select className="neo-input" aria-label="Secteur" value={filter.vertical} onChange={(e) => setFilter({ ...filter, vertical: e.target.value })} data-testid="filter-vertical">
                      <option value="">Tous les secteurs</option>
                      {options.verticals.map((v) => <option key={v.value} value={v.value}>{v.value} ({v.count})</option>)}
                    </select>
                    <select className="neo-input" aria-label="Statut de relecture" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} data-testid="filter-status">
                      <option value="">Tous les statuts</option>
                      {Object.entries(REVIEW_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <select className="neo-input" aria-label="Signal détecté" value={filter.signal} onChange={(e) => setFilter({ ...filter, signal: e.target.value })} data-testid="filter-signal">
                      <option value="">Tous les signaux</option>
                      {options.signals.map((v) => <option key={v.value} value={v.value}>{signalLabel(v.value)} ({v.count})</option>)}
                    </select>
                    <input className="neo-input" type="number" min="0" max="100" placeholder="Score minimum" aria-label="Score minimum" value={filter.minScore} onChange={(e) => setFilter({ ...filter, minScore: e.target.value })} data-testid="filter-score" />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span data-testid="filter-summary">{filterSummary(shown.length, ready.length)}</span>
                    {hasFilter(filter) && <button className="underline" onClick={() => { setFilter(EMPTY_FILTER); setGroup(null); }} data-testid="filter-clear">Effacer</button>}
                  </div>
                  <p className="text-[11px] text-soft" data-testid="map-updated" aria-live="polite">
                    {stale ? "Échec de la mise à jour : dernières données affichées. " : ""}{updatedAt ? `Mis à jour à ${updatedAt.toLocaleTimeString("fr-FR")} · en direct, toutes les 2 à 10 s` : "Chargement…"}
                  </p>
                </div>
              )}
              <h2 className="eyebrow pt-1" data-testid="map-step-search">2 · Recherche</h2>
              <button className="btn-ink w-full justify-center" onClick={search} disabled={busy || tooLarge} data-testid="map-search">
                <MagnifyingGlass size={14} /> {busy ? "RECHERCHE…" : "RECHERCHER DANS CETTE ZONE"}
              </button>
              {tooLarge && <p className="text-xs text-amber-300" data-testid="map-zoom-hint">Zoomez sur une commune ou un quartier pour lancer la recherche.</p>}
              {/* 2 · the real progress of the search */}
              {job && job.status !== "failed" && <p className="text-xs" role="status" aria-live="polite" data-testid="map-job">{jobLine(job)}{job.truncated ? " La zone contient plus d'établissements : zoomez pour voir le reste." : ""}</p>}
              {job && job.status === "failed" && (
                <div role="alert" className="text-sm text-red-300 space-y-2" data-testid="map-job-failed">
                  <p>{job.error}</p>
                  <p className="text-[11px] text-soft">Code : {job.error_code}. Cette recherche est enregistrée avec son erreur.</p>
                  {canRetryInBrowser(job) && (
                    <button className="btn-ghost" onClick={retryInBrowser} disabled={retrying} data-testid="map-retry-browser">
                      {retrying ? "INTERROGATION D'OPENSTREETMAP…" : "RÉESSAYER DEPUIS MON NAVIGATEUR"}
                    </button>
                  )}
                </div>
              )}
              {error && <div role="alert" className="text-sm text-red-300" data-testid="map-error">{error}</div>}
            </section>

            {/* 3 · the results of the search: what was found, what is reachable, what was left out and why */}
            {!result ? (
              <section className="p-4 border-t border-border" data-testid="map-empty">
                <h2 className="font-display text-lg font-bold">Aucune recherche pour l&apos;instant</h2>
                <p className="text-sm text-soft mt-1">Placez la carte sur une ville, choisissez une catégorie et cliquez sur « Rechercher dans cette zone ».</p>
              </section>
            ) : (
              <section className="border-t border-border" data-testid="map-results" aria-label="Résultats de la recherche">
                <div className="p-4 pb-2 space-y-2">
                  <h2 className="eyebrow" data-testid="map-step-results">3 · Résultats</h2>
                  {breakdown.total > 0 && <p className="text-sm font-medium" data-testid="map-breakdown">{breakdownText(breakdown)}</p>}
                  <p className="text-sm" data-testid="map-summary">{summaryText(places, result.truncated)}</p>
                  <label className="flex items-center gap-2 text-xs" data-testid="map-found-toggle">
                    <input type="checkbox" checked={showAllFound} onChange={(e) => setShowAllFound(e.target.checked)} />
                    <span>{found.length} sur {places.length} affichés : seulement les lieux avec un téléphone et un e-mail publiés. Cochez pour tout afficher.</span>
                  </label>
                  {found.length > 0 && (
                    <div className="flex gap-2 flex-wrap">
                      <button className="btn-ghost" onClick={() => setSelected(new Set(found.map((p) => p.external_id)))} data-testid="map-select-all">TOUT SÉLECTIONNER ({found.length})</button>
                      <button className="btn-ghost" onClick={() => setSelected(new Set(found.filter((p) => p.email).map((p) => p.external_id)))} data-testid="map-select-email">AVEC E-MAIL SEULEMENT</button>
                      <button className="btn-ghost" onClick={() => setSelected(new Set())}>AUCUN</button>
                    </div>
                  )}
                </div>
                <ul className="divide-y divide-border px-4 pb-2">
                  {found.map((p) => (
                    <li key={p.external_id} className="py-2 flex gap-2 items-start text-sm">
                      <input type="checkbox" checked={selected.has(p.external_id)} onChange={() => toggle(p.external_id)} aria-label={`Sélectionner ${p.name}`} className="mt-1" />
                      <button className="text-left min-w-0 flex-1" onClick={() => openPlace(p)} data-testid="place-row" title="Voir sur la carte et ajouter au CRM">
                        <span className="font-medium block truncate">{p.name}</span>
                        <span className="block text-xs text-soft truncate">{p.email || p.phone || "aucun contact publié"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {canImport && chosen.length > 0 && (
              <div className="border-t border-border p-3">
                <ImportPanel selected={chosen} onDone={() => setSelected(new Set())} onRefresh={() => pullRef.current && pullRef.current()} open={importOpen} onToggle={() => setImportOpen((v) => !v)} onClose={() => setSelected(new Set())} />
              </div>
            )}
            {!canImport && result && <p className="p-3 text-xs text-amber-300 border-t border-border" data-testid="map-import-off">L&apos;import est désactivé : activez FEATURE_PROSPECT_IMPORT=true pour importer la sélection.</p>}
            {/* your qualified prospects on the map (squares), with their filters and the quick campaign */}
            {mine.length > 0 && showMine && (
              <section className="p-4 border-t border-border" data-testid="map-mine-list" aria-label="Prospects qualifiés">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold">{group ? `Groupe · ${group.length} prospects qualifiés` : "Prospects qualifiés"}</h2>
                  {group && <button className="underline text-xs" onClick={() => setGroup(null)} data-testid="cluster-close">Tous</button>}
                </div>
                {list.length === 0 && <p className="text-sm text-soft mt-1" data-testid="mine-none">{emptyListText(ready.length, filter)}</p>}
                <ul className="divide-y divide-border">
                  {list.map((p) => (
                    <li key={p.id} className="py-1.5 flex gap-2 items-start text-sm" data-testid="mine-row">
                      <input type="checkbox" checked={picked.has(p.id)} onChange={() => togglePick(p.id)} aria-label={`Sélectionner ${p.name}`} className="mt-1" />
                      <button className="text-left min-w-0 flex-1" onClick={() => map.current.flyTo([p.lat, p.lon], 17, { duration: 1 })}>
                        <span className="font-medium block truncate">{p.name}</span>
                        <span className="block text-xs text-soft truncate">{p.priority === "hot" ? "Hot · " : ""}{p.stage ? `${stageMeta(p.stage).label} · ` : ""}{p.heat ? `chaleur ${p.heat.value} · ` : ""}{REVIEW_LABEL[p.review_status] || p.review_status} · {p.score === null || p.score === undefined ? "non noté" : `score ${p.score}`}{p.city ? ` · ${p.city}` : ""}</span>
                        {p.priority === "hot" && p.intent_evidence && <span className="block text-xs text-brand-lilac line-clamp-2" data-testid="mine-why-hot">Pourquoi Hot : {p.intent_evidence}</span>}
                      </button>
                      <span className="flex flex-col items-end gap-0.5 shrink-0 text-xs">
                        <Link to={`/app/leads?lead=${encodeURIComponent(p.id)}`} className="underline" data-testid="mine-open-crm">CRM</Link>
                        <Link to={`/app/prospects/${p.id}`} className="underline">fiche</Link>
                      </span>
                    </li>
                  ))}
                </ul>
                {!group && shown.length > list.length && <p className="text-xs text-soft mt-1">Les {list.length} premiers sur {shown.length} : cliquez un groupe ou filtrez pour affiner.</p>}
                <button className="btn-ink w-full justify-center mt-2" disabled={starting || pickInfo.ids.length === 0} onClick={startCampaign} data-testid="start-campaign">
                  {starting ? "CRÉATION…" : `CRÉER UNE CAMPAGNE (${pickInfo.ids.length})`}
                </button>
                <p className="text-[11px] text-soft mt-1" data-testid="start-campaign-note">
                  {picked.size === 0 ? "Cochez des prospects pour créer une campagne. Seuls les approuvés y entrent ; rien ne part avant que vous ajoutiez les étapes et lanciez." : pickInfo.excluded > 0 ? `${pickInfo.excluded} prospect${pickInfo.excluded === 1 ? " sélectionné n'est pas approuvé et sera laissé" : "s sélectionnés ne sont pas approuvés et seront laissés"} de côté.` : "Crée une campagne en brouillon : rien n'est envoyé."}
                </p>
              </section>
            )}
          </div>
          {/* 4 · the way to the campaign: the perimeter that was really searched, then the three decisions */}
          <footer className="border-t border-border p-3 space-y-2 bg-white/[0.02]" data-testid="map-campaign">
            <h2 className="eyebrow" data-testid="map-step-campaign">4 · Campagne</h2>
            {zoneOf(job) ? (
              <>
                <p className="text-[11px] text-soft" data-testid="map-zone">{zoneSummary(zoneOf(job))}</p>
                <Link to={journeyLink(zoneOf(job))} className="btn-primary w-full justify-center" data-testid="map-to-campaign">
                  CONTINUER VERS LA CAMPAGNE <ArrowRight size={14} />
                </Link>
              </>
            ) : (
              <p className="text-[11px] text-soft" data-testid="map-zone-none">Lancez une recherche : le périmètre recherché devient la zone de votre campagne.</p>
            )}
          </footer>
        </aside>
      )}
      {!overlaysHidden && (
        <p className="absolute z-[400] bottom-1 left-40 text-[10px] text-foreground/80 bg-void-surface/85 px-2 rounded-full pointer-events-none hidden lg:block">
          Carré : prospect qualifié (violet ; ambre = Hot, intention observée) · clic : aperçu relié au CRM · rond : lieu trouvé par la recherche (vert : e-mail, ambre : téléphone ou site, gris : nom seul) · clic : l&apos;ajouter au CRM · double-clic : sélection multiple · H : masquer les panneaux
        </p>
      )}
    </div>
  );
}

export default function MapSearch() {
  const { user } = useAuth();
  const page = useAsync(() => prospectsApi.settings(), []);
  const flags = page.data ? page.data.flags : {};
  const ready = page.data && flags.external_sources && canDecide(user);
  if (ready) return <MapView canImport={Boolean(flags.prospect_import)} />;
  return (
    <div className="p-6 md:p-10 space-y-6 max-w-6xl" data-testid="map-page">
      <div>
        <div className="eyebrow">Prospection</div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight leading-[1.15]">Carte</h1>
        <p className="text-soft mt-1 max-w-3xl">
          Trouvez de vrais établissements locaux sur la carte, avec le téléphone, l&apos;e-mail et le site publiés par les contributeurs OpenStreetMap.
          Gratuit, sans clé. <Link to="/app/prospects/import" className="underline">Importer une liste à la place</Link>
        </p>
      </div>
      {page.loading && !page.data && <LoadingBlock label="Chargement…" />}
      {page.error && <ErrorBlock message={page.error} onRetry={page.reload} />}
      {page.data && !flags.external_sources && (
        <EmptyBlock title="La recherche sur la carte est désactivée" testId="map-disabled">
          <p>Activez <code>FEATURE_EXTERNAL_SOURCES=true</code> sur le serveur pour autoriser la lecture d&apos;OpenStreetMap, puis redéployez.</p>
        </EmptyBlock>
      )}
      {page.data && flags.external_sources && !canDecide(user) && (
        <EmptyBlock title="Réservé aux propriétaires et administrateurs" testId="map-forbidden"><p>Demandez à un propriétaire ou un administrateur de lancer la recherche.</p></EmptyBlock>
      )}
    </div>
  );
}
