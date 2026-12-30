import { AREA_ICONS, LANGS, STRINGS } from "./i18n.js";
import { applyView, countByArea, groupByDay, highlights } from "./rank.js";
import { createWaitlist } from "./waitlist.js";
import { createAsk } from "./ask.js";
import { renderQuality } from "./quality.js";
import { syncSegs } from "./seg.js";
import { parseLocation, storyHref } from "./route.js";
import { highlight, localSearch, terms as searchTerms } from "./search.js";

// ---------- storage (best effort: the page still works if storage is blocked) ----------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`devpulse:${key}`);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`devpulse:${key}`, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  },
};

// ---------- state ----------
/** Stored values are user-editable: accept only known values. */
function sanitizeView(v) {
  const kinds = Object.keys(STRINGS.en.kinds);
  return {
    mode: v?.mode === "foryou" ? "foryou" : "home",
    kind: kinds.includes(v?.kind) ? v.kind : "any",
    onlyFav: v?.onlyFav === true,
    days: [1, 7, 30].includes(v?.days) ? v.days : 7,
  };
}
function sanitizePrefs(p) {
  if (!p || !Array.isArray(p.areas) || !Array.isArray(p.favTechs)) return null;
  const str = (x) => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x);
  return { areas: p.areas.filter(str).slice(0, 50), favTechs: p.favTechs.filter(str).slice(0, 100) };
}

const browserLang = (navigator.language || "").toLowerCase().startsWith("pt") ? "pt-BR" : "en";
const THEMES = ["system", "light", "dark"];
const state = {
  lang: LANGS.includes(store.get("lang")) ? store.get("lang") : browserLang,
  theme: THEMES.includes(store.get("theme")) ? store.get("theme") : "system",
  prefs: sanitizePrefs(store.get("prefs", null)), // { areas: string[], favTechs: string[] } — null until the user sets it up
  view: sanitizeView(store.get("view", {})),
  homeArea: "all",
  search: { q: "", items: null, loading: false, error: false }, // text search on the home page
  route: { itemId: null, page: null }, // set from the URL: /pt/n/<id>, /en/n/<id> or #/quality (route.js)
  details: new Map(), // id -> full item (with brief), fetched on demand
  demoAll: [], // full demo items (they already include the brief)
  scrollBeforeDetail: 0,
  areas: [],
  items: [],
  demo: new URLSearchParams(location.search).has("demo"),
  frozenAt: null, // set while the project is paused: periods count from the last edition
  status: "loading", // loading | ready | error
};

const $ = (sel, root = document) => root.querySelector(sel);
const t = () => STRINGS[state.lang];
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
};

/** Says one short sentence to screen readers, in place of having them read the whole page again. */
function announce(text) {
  const box = $("#announce");
  box.textContent = "";
  requestAnimationFrame(() => (box.textContent = text));
}

function persist() {
  store.set("lang", state.lang);
  store.set("theme", state.theme);
  store.set("prefs", state.prefs);
  store.set("view", { mode: state.view.mode, kind: state.view.kind, onlyFav: state.view.onlyFav, days: state.view.days });
}

// ---------- data ----------
async function loadData() {
  state.status = "loading";
  render();
  try {
    if (state.demo) throw new Error("demo");
    const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
    const [tax, items] = await Promise.all([get("/api/taxonomy"), get(`/api/items?days=${state.view.days}&limit=300`)]);
    state.areas = tax.areas;
    state.frozenAt = tax.frozenAt ?? null;
    state.items = items.items;
  } catch {
    // No backend reachable (or ?demo): sample data so the UI can still be explored.
    try {
      const demo = await fetch("/demo-data.json").then((r) => r.json());
      const now = Date.now();
      state.demo = true;
      state.areas = demo.areas;
      state.demoAll = demo.items.map((i) => ({ ...i, publishedAt: new Date(now - i.ageHours * 3_600_000).toISOString() }));
      state.items = state.demoAll.filter((i) => i.ageHours <= state.view.days * 24);
    } catch {
      state.status = "error";
      return render();
    }
  }
  state.status = "ready";
  render();
}

// ---------- formatting ----------
const newsNow = () => (state.frozenAt ? Date.parse(state.frozenAt) : Date.now());
const area = (id) => state.areas.find((a) => a.id === id);
const areaName = (id) => area(id)?.name[state.lang] ?? id;
const techName = (id) => {
  for (const a of state.areas) {
    const tech = a.techs.find((x) => x.id === id);
    if (tech) return tech.name;
  }
  return id;
};
/**
 * Suggested questions built from the news that is actually in the feed, so a first click
 * never lands on "nothing found": the user's favorite tech with news this week, the area with
 * the most news, and security only when there is security news.
 */
function askSuggestions() {
  const S = t().ask;
  const weekAgo = newsNow() - 7 * 86_400_000;
  const week = state.items.filter((i) => Date.parse(i.publishedAt) >= weekAgo);
  const pool = week.length >= 3 ? week : state.items;
  const count = (keys) => {
    const m = new Map();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  };
  const techs = count(pool.flatMap((i) => i.techs));
  const areas = count(pool.map((i) => i.area)).filter((a) => a !== "security");
  const out = [];
  const fav = (state.prefs?.favTechs ?? []).find((id) => techs.includes(id));
  const tech = fav ?? techs[0];
  if (tech) out.push(S.suggestTech(techName(tech)));
  if (areas[0]) out.push(S.suggestArea(areaName(areas[0])));
  if (pool.some((i) => i.area === "security" || i.kind === "security")) out.push(S.suggest[1]);
  else if (areas[1]) out.push(S.suggestArea(areaName(areas[1])));
  for (const a of areas.slice(1)) if (out.length < 3) out.push(S.suggestArea(areaName(a)));
  // Fixed examples only when there is no data yet (they could point at empty areas).
  return (out.length ? [...new Set(out)] : S.suggest).slice(0, 3);
}

const safeHref = (url) => (/^https?:\/\//i.test(url) ? url : "#");
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function dayLabel(key) {
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (key === dayKey(today)) return t().today;
  if (key === dayKey(y)) return t().yesterday;
  const [yy, mm, dd] = key.split("-").map(Number);
  const label = new Date(yy, mm - 1, dd).toLocaleDateString(state.lang, { weekday: "long", day: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function ago(iso) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  const a = t().ago;
  if (mins < 2) return a.now;
  if (mins < 60) return a.m(mins);
  if (mins < 60 * 24) return a.h(Math.round(mins / 60));
  return a.d(Math.round(mins / 1440));
}

// ---------- components ----------
function card(item, { featured = false, marks = [] } = {}) {
  const node = $("#card-tpl").content.firstElementChild.cloneNode(true);
  node.dataset.area = item.area;
  node.dataset.kind = item.kind;
  if (featured) node.classList.add("featured");

  $(".area-name", node).textContent = areaName(item.area);
  $(".kind", node).textContent = t().kinds[item.kind] ?? item.kind;
  const imp = $(".badge-imp", node);
  if (item.importance >= 4) imp.textContent = t().important;
  else imp.remove();

  const title = $("h3 a", node);
  title.replaceChildren(highlight(item.title[state.lang] || item.title.en, marks));
  title.href = storyHref(item.id, state.lang, state.demo);

  const summary = $(".summary", node);
  summary.textContent = item.summary[state.lang] || item.summary.en;
  if (!item.aiGenerated) summary.append(el("em", { className: "fallback", textContent: ` (${t().fallbackNote})` }));

  const techs = $(".techs", node);
  for (const id of item.techs) {
    const fav = state.prefs?.favTechs.includes(id);
    techs.append(el("li", { className: fav ? "fav" : "", textContent: `${fav ? "★ " : ""}${techName(id)}` }));
  }
  if (!item.techs.length) techs.remove();

  $(".source", node).textContent = item.source;
  const more = item.alsoIn?.length ?? 0;
  const moreEl = $(".more-sources", node);
  if (more) {
    moreEl.textContent = ` ${t().moreSources(more)}`;
    moreEl.title = item.alsoIn.map((a) => a.source).join(", ");
  } else moreEl.remove();
  const time = $("time", node);
  time.dateTime = item.publishedAt;
  time.textContent = ago(item.publishedAt);
  time.title = new Date(item.publishedAt).toLocaleString(state.lang);

  $(".read", node).textContent = `${t().openBrief} →`;
  return node;
}

const grid = (items, opts) => el("div", { className: opts?.featured ? "grid grid-featured" : "grid" }, ...items.map((i) => card(i, opts)));

function sectionHead(text, count, extra) {
  return el("div", { className: "section-head" }, el("h2", { textContent: text }), count != null ? el("span", { className: "count", textContent: t().items(count) }) : null, extra);
}

function messageBox(text, cls = "") {
  return el("div", { className: `message ${cls}` }, el("p", { textContent: text }));
}

function dayGroups(items) {
  const frag = document.createDocumentFragment();
  for (const [key, list] of groupByDay(items)) {
    frag.append(el("h3", { className: "day" }, el("span", { textContent: dayLabel(key) }), el("small", { textContent: t().items(list.length) })), grid(list));
  }
  return frag;
}

/** The latest scheduled run, 07:00 or 19:00 in São Paulo (UTC-3, no DST), shown as the feed's edition. */
function editionStamp(now = new Date(newsNow())) {
  const brt = new Date(now.getTime() - 3 * 3600_000);
  const h = brt.getUTCHours();
  if (h < 7) brt.setUTCDate(brt.getUTCDate() - 1);
  const time = h >= 7 && h < 19 ? "07:00" : "19:00";
  const date = new Intl.DateTimeFormat(state.lang, { day: "numeric", month: "short", timeZone: "UTC" }).format(brt);
  return t().edition(time, date);
}

// ---------- views ----------
function renderHome(root) {
  const items = [...state.items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const counts = countByArea(items);
  const activeAreas = state.areas.filter((a) => counts[a.id]);

  root.append(
    el("section", { className: "hero" },
      el("div", { className: "edition", textContent: editionStamp() }),
      el("h1", { textContent: t().heroTitle(items.length, activeAreas.length) }),
      el("p", { textContent: t().heroSub(state.view.days, state.frozenAt && new Date(state.frozenAt).toLocaleDateString(state.lang, { day: "numeric", month: "long", timeZone: "America/Sao_Paulo" })) }),
    ),
  );

  // Ask the feed (RAG) — not in demo mode, which has no backend.
  if (!state.demo) root.append(askBox.section());

  root.append(searchBox());
  if (state.search.q.trim().length >= 2) return renderSearchResults(root);

  // Area chips: "All" is the default — the home page is unfiltered unless you tap one.
  const chips = el("div", { className: "chips", role: "toolbar" });
  const chip = (id, label, n, icon) => {
    const b = el("button", { type: "button", className: "chip" }, icon ? el("span", { className: "dot", ariaHidden: "true" }) : null, el("span", { textContent: label }), el("b", { textContent: String(n) }));
    b.dataset.area = id;
    b.dataset.focus = `area:${id}`;
    b.setAttribute("aria-pressed", String(state.homeArea === id));
    b.addEventListener("click", () => {
      state.homeArea = id;
      render();
      announce(`${label}: ${t().items(n)}`);
    });
    return b;
  };
  chips.append(chip("all", t().allAreas, items.length));
  activeAreas.forEach((a) => chips.append(chip(a.id, a.name[state.lang], counts[a.id], true)));
  root.append(chips);
  // Phone layout only: bring the selected chip into view by scrolling the chip row itself.
  // (scrollIntoView would also scroll the page, which shifted the whole layout sideways.)
  requestAnimationFrame(() => {
    const active = chips.querySelector('[aria-pressed="true"]');
    if (!active || chips.scrollWidth <= chips.clientWidth) return;
    chips.scrollLeft = active.offsetLeft - (chips.clientWidth - active.offsetWidth) / 2;
  });

  if (!items.length) return root.append(messageBox(t().empty));

  if (state.homeArea === "all") {
    const top = highlights(items, 3, 48, newsNow());
    if (top.length) {
      root.append(sectionHead(t().highlights), grid(top, { featured: true }));
    }
    const wl = waitlist.banner("home");
    if (wl) root.append(wl);
    const topIds = new Set(top.map((i) => i.id));
    root.append(sectionHead(t().latest, items.length), dayGroups(items.filter((i) => !topIds.has(i.id))));
  } else {
    const list = items.filter((i) => i.area === state.homeArea);
    root.append(sectionHead(areaName(state.homeArea), list.length), dayGroups(list));
  }
}

// ---------- text search ----------
let searchTimer = 0;
let searchSeq = 0;

function runSearch(q) {
  const seq = ++searchSeq;
  if (q.trim().length < 2) {
    state.search = { q, items: null, loading: false, error: false };
    return render();
  }
  if (state.demo) {
    state.search = { q, items: localSearch(state.demoAll, q, state.lang), loading: false, error: false };
    return render();
  }
  state.search = { ...state.search, q, loading: true, error: false };
  render();
  fetch(`/api/search?q=${encodeURIComponent(q.trim().slice(0, 80))}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((d) => seq === searchSeq && (state.search = { q, items: d.items, loading: false, error: false }))
    .catch(() => seq === searchSeq && (state.search = { q, items: [], loading: false, error: true }))
    .finally(() => {
      if (seq !== searchSeq) return;
      render();
      const { items, error } = state.search;
      announce(error ? t().error : items?.length ? t().searchResults(items.length, q.trim()) : t().searchEmpty);
    });
}

function searchBox() {
  const T = t();
  const input = el("input", { type: "search", name: "news-q", className: "search-input", placeholder: T.searchPlaceholder, autocomplete: "off", maxLength: 80 });
  input.value = state.search.q;
  input.setAttribute("aria-label", T.searchLabel);
  input.addEventListener("input", () => {
    state.search.q = input.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(input.value), 300);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value) {
      e.preventDefault();
      clearTimeout(searchTimer);
      runSearch("");
    }
  });
  const clear = el("button", { type: "button", className: "search-clear", textContent: "×", title: T.searchClear, hidden: !state.search.q });
  clear.setAttribute("aria-label", T.searchClear);
  clear.addEventListener("click", () => {
    clearTimeout(searchTimer);
    runSearch("");
    document.querySelector(".search-input")?.focus();
  });
  return el("div", { className: "search", role: "search" },
    el("span", { className: "search-icon", ariaHidden: "true", textContent: "⌕" }),
    input,
    clear,
  );
}

function renderSearchResults(root) {
  const T = t();
  const s = state.search;
  const q = s.q.trim();
  if (s.loading && !s.items) return root.append(messageBox(T.searching, "loading"));
  const list = s.items ?? [];
  root.append(sectionHead(T.searchResults(list.length, q)));
  if (!list.length) return root.append(messageBox(s.error ? T.error : T.searchEmpty));
  root.append(el("div", { className: "grid" }, ...list.map((i) => card(i, { marks: searchTerms(q) }))));
}

function renderForYou(root) {
  if (!state.prefs) {
    root.append(
      el("section", { className: "setup" },
        el("div", { className: "setup-icons", ariaHidden: "true" }, ...Object.keys(AREA_ICONS).map((id) => { const d = el("span", { className: "dot" }); d.dataset.area = id; return d; })),
        el("h1", { textContent: t().setupTitle }),
        el("p", { textContent: t().setupText }),
        Object.assign(el("button", { type: "button", className: "btn-primary", textContent: t().setupCta }), { onclick: openPrefs }),
      ),
    );
    return;
  }

  const editBtn = el("button", { type: "button", className: "ghost-btn", textContent: `✎ ${t().edit}` });
  editBtn.addEventListener("click", openPrefs);
  const picked = el("div", { className: "picked" },
    ...state.prefs.areas.map((id) => { const p = el("span", { className: "pill" }, el("span", { className: "dot", ariaHidden: "true" }), el("span", { textContent: areaName(id) })); p.dataset.area = id; return p; }),
    ...state.prefs.favTechs.map((id) => el("span", { className: "pill fav", textContent: `★ ${techName(id)}` })),
    editBtn,
  );

  const kind = el("select", { className: "select", ariaLabel: t().kindLabel }, new Option(t().kindAny, "any"), ...Object.entries(t().kinds).map(([id, label]) => new Option(label, id)));
  kind.dataset.focus = "kind";
  kind.value = state.view.kind;
  kind.addEventListener("change", () => {
    state.view.kind = kind.value;
    persist();
    render();
  });
  const fav = el("input", { type: "checkbox", checked: state.view.onlyFav });
  fav.dataset.focus = "only-fav";
  fav.addEventListener("change", () => {
    state.view.onlyFav = fav.checked;
    persist();
    render();
  });

  root.append(
    el("section", { className: "hero hero-small" }, el("h1", { textContent: t().forYouTitle }), el("p", { textContent: t().forYouSub }), picked),
    el("div", { className: "filters" }, el("label", { className: "switch" }, fav, el("span", { className: "track", ariaHidden: "true" }), el("span", { textContent: t().onlyFav })), kind),
  );

  const wl = waitlist.banner("foryou");
  if (wl) root.append(wl);
  if (!state.prefs.areas.length) return root.append(messageBox(t().emptyPrefs));
  const list = applyView(state.items, state.prefs, state.view, newsNow());
  if (!list.length) return root.append(messageBox(t().empty));
  root.append(sectionHead(t().forYou, list.length), grid(list));
}

function renderPrefs() {
  const box = $("#prefs-areas");
  box.replaceChildren();
  const prefs = state.prefs ?? { areas: [], favTechs: [] };
  for (const a of state.areas) {
    const on = prefs.areas.includes(a.id);
    const favs = a.techs.filter((x) => prefs.favTechs.includes(x.id)).length;

    const cb = el("input", { type: "checkbox", checked: on, className: "sr-only" });
    cb.dataset.focus = `pref:${a.id}`;
    cb.addEventListener("change", () => {
      ensurePrefs();
      state.prefs.areas = cb.checked ? [...state.prefs.areas, a.id] : state.prefs.areas.filter((x) => x !== a.id);
      persist();
      render();
    });
    const head = el("label", { className: "pref-head" },
      cb,
      el("span", { className: "pref-icon", ariaHidden: "true" }),
      el("span", { className: "pref-name", textContent: a.name[state.lang] }),
      el("small", { textContent: t().favCount(favs) }),
      el("span", { className: "track", ariaHidden: "true" }),
    );

    const techs = el("div", { className: "pref-techs" });
    for (const tech of a.techs) {
      const isFav = prefs.favTechs.includes(tech.id);
      const b = el("button", { type: "button", className: `tech-chip${isFav ? " fav" : ""}`, disabled: !on, textContent: `${isFav ? "★" : "☆"} ${tech.name}` });
      b.dataset.focus = `tech:${a.id}:${tech.id}`;
      b.setAttribute("aria-pressed", String(isFav));
      b.addEventListener("click", () => {
        ensurePrefs();
        state.prefs.favTechs = isFav ? state.prefs.favTechs.filter((x) => x !== tech.id) : [...state.prefs.favTechs, tech.id];
        persist();
        render();
      });
      techs.append(b);
    }
    const section = el("section", { className: `pref-area${on ? " on" : ""}` }, head, techs);
    section.dataset.area = a.id;
    box.append(section);
  }
}

// ---------- article page ----------
async function loadDetail(id) {
  if (state.details.has(id)) return state.details.get(id);
  if (state.demo) {
    const demo = state.demoAll.find((i) => i.id === id) ?? null;
    state.details.set(id, demo);
    return demo;
  }
  try {
    const r = await fetch(`/api/items/${encodeURIComponent(id)}`);
    // Always store null (never undefined) when there's no item, or the page would keep re-fetching it.
    const data = r.ok ? ((await r.json()).item ?? null) : null;
    state.details.set(id, data);
    return data;
  } catch {
    return null; // not cached: a later visit can try again
  }
}

function relatedTo(item) {
  const shared = (i) => i.techs.filter((x) => item.techs.includes(x)).length;
  return state.items
    .filter((i) => i.id !== item.id && (shared(i) > 0 || i.area === item.area))
    .sort((a, b) => shared(b) - shared(a) || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 3);
}

function renderDetail(root, id) {
  const back = el("button", { type: "button", className: "back-btn", textContent: `← ${t().back}` });
  back.addEventListener("click", goBack);
  root.append(back);

  const full = state.details.get(id);
  const basic = full ?? state.items.find((i) => i.id === id);
  if (full === undefined) {
    // First visit: show what we already have, fetch the brief, then re-render.
    loadDetail(id).then(() => {
      if (state.route.itemId === id) render();
    });
  }
  if (!basic) {
    root.append(full === null ? messageBox(t().notFound) : messageBox(t().loading, "loading"));
    return;
  }

  const item = basic;
  const L = state.lang;
  const article = el("article", { className: "detail" });
  article.dataset.area = item.area;
  article.dataset.kind = item.kind;

  const top = el("div", { className: "card-top" },
    el("span", { className: "area-tag" }, el("span", { className: "area-icon", ariaHidden: "true" }), el("span", { textContent: areaName(item.area) })),
    el("span", { className: "kind", textContent: t().kinds[item.kind] ?? item.kind }),
    item.importance >= 4 ? el("span", { className: "badge-imp", textContent: t().important }) : null,
  );
  const meta = el("p", { className: "detail-meta" },
    el("strong", { textContent: item.source }),
    document.createTextNode(` · ${t().published} ${new Date(item.publishedAt).toLocaleDateString(L, { day: "numeric", month: "long", year: "numeric" })} · `),
    el("time", { dateTime: item.publishedAt, textContent: ago(item.publishedAt) }),
  );

  // Focus target when the story opens from a list (click handler below).
  const title = el("h1", { textContent: item.title[L] || item.title.en, tabIndex: -1 });
  title.dataset.focus = "story-title";
  article.append(
    top,
    title,
    meta,
    el("p", { className: "lead", textContent: item.summary[L] || item.summary.en }),
  );

  const points = full?.points?.[L] ?? [];
  const impact = full?.impact?.[L] ?? "";
  if (full === undefined) {
    article.append(el("div", { className: "skeleton", ariaHidden: "true" }, el("span"), el("span"), el("span")));
  } else if (points.length) {
    article.append(
      el("section", { className: "brief" },
        el("h2", { textContent: t().keyPoints }),
        el("ul", {}, ...points.map((p) => el("li", { textContent: p }))),
      ),
    );
    if (impact) {
      article.append(el("section", { className: "impact" }, el("h2", { textContent: t().impact }), el("p", { textContent: impact })));
    }
  } else {
    article.append(el("p", { className: "note", textContent: t().noBrief }));
  }

  if (item.techs.length) {
    article.append(el("ul", { className: "techs" }, ...item.techs.map((x) => el("li", { className: state.prefs?.favTechs.includes(x) ? "fav" : "", textContent: techName(x) }))));
  }

  // The original is always the reference: prominent link + honest note about the AI brief.
  let host = "";
  try {
    host = new URL(item.url).hostname.replace(/^www\./, "");
  } catch {
    /* ignore */
  }
  const cta = el("a", { className: "btn-primary btn-source", href: safeHref(item.url), target: "_blank", rel: "noopener noreferrer" },
    el("span", { textContent: t().readOriginal }), el("span", { textContent: "↗", ariaHidden: "true" }));
  const fromFeed = full && full.readFullPage === false && points.length ? ` ${t().briefFromFeed}` : "";
  const others = (full?.alsoIn ?? item.alsoIn ?? []).filter((o) => /^https?:\/\//i.test(o.url));
  const alsoBox = others.length
    ? el("div", { className: "also-in" },
        el("span", { textContent: `${t().alsoIn}:` }),
        ...others.map((o) => el("a", { href: safeHref(o.url), target: "_blank", rel: "noopener noreferrer", textContent: `${o.source} ↗` })))
    : null;
  article.append(
    el("div", { className: "source-box" },
      cta,
      el("p", { className: "source-url", textContent: host }),
      alsoBox,
      el("p", { className: "note", textContent: t().sourceNote(item.source) + fromFeed }),
    ),
  );
  root.append(article);
  const wl = waitlist.banner("article");
  if (wl) root.append(wl);

  const rel = relatedTo(item);
  if (rel.length) root.append(sectionHead(t().related), grid(rel));
}

function goBack() {
  if (history.state?.fromList) history.back();
  else go("/");
}

/** Changes the address without loading the page again. The query (?demo) is kept. */
function go(path) {
  history.pushState({}, "", path.replace(/^[^#]*/, (p) => (p || "/") + location.search));
  parseRoute();
  render();
  window.scrollTo({ top: 0 });
}

function parseRoute() {
  const r = parseLocation(location);
  state.route = { itemId: r.itemId, page: r.page };
  // The address says the language of a shared story; it is not saved as the reader's preference.
  if (r.lang) state.lang = r.lang;
  // Links shared before stories had their own address keep working.
  if (r.old && !state.demo && /^[0-9a-f]{32}$/.test(r.itemId)) {
    history.replaceState(history.state, "", storyHref(r.itemId, state.lang) + location.search);
  }
}

// ---------- chrome ----------
function applyTheme() {
  const root = document.documentElement;
  if (state.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = state.theme;
  const icons = {
    system: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" class="fill"/></svg>',
    light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    dark: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  };
  const btn = $("#theme-btn");
  btn.innerHTML = icons[state.theme]; // static markup, no user data
  const label = `${t().themeLabel}: ${t().themes[state.theme]}`;
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

function renderChrome() {
  document.documentElement.lang = state.lang;
  const story = state.route.itemId && (state.details.get(state.route.itemId) ?? state.items.find((i) => i.id === state.route.itemId));
  if (story) document.title = `${story.title[state.lang] || story.title.en} — DevPulse`;
  else if (!state.route.itemId) document.title = t().docTitle;
  $("#rss-link").href = state.lang === "en" ? "/en/feed.xml" : "/feed.xml";
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    const v = t()[node.dataset.i18n];
    if (typeof v === "string") node.textContent = v;
  });
  document.querySelectorAll(".lang-switch button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === state.lang)));
  document.querySelectorAll(".tabs button").forEach((b) => {
    const current = b.dataset.page ? state.route.page === b.dataset.page : !state.route.itemId && !state.route.page && b.dataset.mode === state.view.mode;
    if (current) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("#days").hidden = state.route.page === "quality";
  const days = $("#days");
  days.setAttribute("aria-label", t().period);
  days.replaceChildren(new Option(t().days1, "1"), new Option(t().days7, "7"), new Option(t().days30, "30"));
  days.value = String(state.view.days);
  $("#demo-banner").hidden = !state.demo;
  $("#open-prefs").title = t().preferences;
  applyTheme();
  syncSegs();
}

function render() {
  // Keep typing in the search box while results re-render the page.
  const active = document.activeElement;
  const keep = active?.name === "news-q" ? { start: active.selectionStart, end: active.selectionEnd } : null;
  // Every render draws the controls again: without this, keyboard focus would fall back to the top of the page.
  const focusKey = active?.dataset?.focus;
  renderBody();
  if (focusKey) document.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  if (keep) {
    const input = document.querySelector(".search-input");
    input?.focus();
    input?.setSelectionRange(keep.start, keep.end);
  }
}

function renderBody() {
  renderChrome();
  countVisit();
  waitlist.refresh();
  const root = $("#view");
  if (keepServerPage(root)) return;
  root.replaceChildren();
  root.dataset.mode = state.route.itemId ? "detail" : state.route.page ?? state.view.mode;
  if (state.route.page === "quality") renderQuality(root, { lang: state.lang, onReady: () => state.route.page === "quality" && render() });
  else if (state.status === "loading") root.append(messageBox(t().loading, "loading"));
  else if (state.status === "error") root.append(messageBox(t().error));
  else if (state.route.itemId) renderDetail(root, state.route.itemId);
  else if (state.view.mode === "foryou") renderForYou(root);
  else renderHome(root);
  renderPrefs();
}

/**
 * A shared story arrives with its text already in the HTML. Keep it on screen until the app has
 * everything to draw the same page, instead of flashing "loading" over it.
 */
function keepServerPage(root) {
  const id = root.dataset.ssr;
  if (!id) return false;
  if (state.route.itemId === id && state.lang === ssrLang) {
    if (state.status === "loading") return true;
    if (!state.details.has(id)) {
      loadDetail(id).then(() => {
        delete root.dataset.ssr;
        render();
      });
      return true;
    }
  }
  delete root.dataset.ssr;
  return false;
}

function ensurePrefs() {
  if (!state.prefs) state.prefs = { areas: [], favTechs: [] };
}

function openPrefs() {
  const d = $("#prefs");
  if (!d.open) d.showModal();
}

// ---------- events ----------
document.querySelectorAll(".lang-switch button").forEach((b) =>
  b.addEventListener("click", () => {
    state.lang = b.dataset.lang;
    persist();
    // A story's address carries its language.
    if (state.route.itemId && !state.demo) history.replaceState(history.state, "", storyHref(state.route.itemId, state.lang) + location.search);
    render();
  }),
);
document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.page) return go(`/#/${b.dataset.page}`);
    state.view.mode = b.dataset.mode;
    persist();
    if (state.route.itemId || state.route.page) return go("/");
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }),
);
$("#theme-btn").addEventListener("click", () => {
  state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
  persist();
  applyTheme();
});
$("#days").addEventListener("change", (e) => {
  state.view.days = Number(e.target.value);
  persist();
  loadData();
});
$("#open-prefs").addEventListener("click", openPrefs);
$("#prefs-all").addEventListener("click", () => {
  ensurePrefs();
  state.prefs.areas = state.areas.map((a) => a.id);
  persist();
  render();
});
$("#prefs-clear").addEventListener("click", () => {
  state.prefs = { areas: [], favTechs: [] };
  persist();
  render();
});
$("#prefs").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.close();
});
$("#prefs").addEventListener("close", (e) => {
  // After "Save", jump to the personalized feed; closing by the backdrop just closes.
  if (e.currentTarget.returnValue === "done" && state.prefs) {
    e.currentTarget.returnValue = "";
    state.view.mode = "foryou";
    persist();
    render();
  }
});

// Opening an article from a list: remember the scroll position and mark the history entry,
// so "Back" returns to the same place in the list.
document.addEventListener("click", (e) => {
  const a = e.target.closest?.('a[href^="/pt/n/"], a[href^="/en/n/"], a[href^="#/item/"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  state.scrollBeforeDetail = window.scrollY;
  history.replaceState({ ...(history.state ?? {}), scroll: window.scrollY }, "");
  const href = a.getAttribute("href");
  history.pushState({ fromList: true }, "", href.startsWith("#") ? href : href + location.search);
  parseRoute();
  render();
  document.querySelector('[data-focus="story-title"]')?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
});
window.addEventListener("popstate", () => {
  const left = state.route.itemId;
  parseRoute();
  render();
  // Back in the list: continue from the story that was open.
  if (left && !state.route.itemId) document.querySelector(`.card h3 a[href$="${CSS.escape(left)}"]`)?.focus({ preventScroll: true });
  window.scrollTo({ top: state.route.itemId ? 0 : (history.state?.scroll ?? state.scrollBeforeDetail) });
});
window.addEventListener("hashchange", () => {
  parseRoute();
  render();
});

const waitlist = createWaitlist({
  getStrings: () => t(),
  getLang: () => state.lang,
  getFavTechs: () => state.prefs?.favTechs ?? [],
});
waitlist.onChange(() => render());
const askBox = createAsk({
  getStrings: () => t(),
  getLang: () => state.lang,
  getSuggestions: () => askSuggestions(),
  announce,
  onUpdate: () => {
    if (!state.route.itemId && state.view.mode === "home") {
      const focused = document.activeElement?.name === "q";
      render();
      if (focused) document.querySelector('.ask-form input[name="q"]')?.focus();
    }
  },
});

// ---------- visit counter (privacy-friendly, see src/visits.ts) ----------
// No cookies or ids. Skipped for Do Not Track / Global Privacy Control, and for the owner:
// open the site once with ?notrack to stop counting this browser (?track to count again).
const tracking = (() => {
  const p = new URLSearchParams(location.search);
  if (p.has("notrack")) store.set("notrack", true);
  if (p.has("track")) store.set("notrack", false);
  return !store.get("notrack", false) && navigator.doNotTrack !== "1" && !navigator.globalPrivacyControl && !navigator.webdriver && !state.demo;
})();
let firstHit = true;
let lastHit = "";
function countVisit() {
  if (!tracking) return;
  const page = state.route.itemId ? "item" : state.route.page ?? state.view.mode;
  const key = `${page}:${state.route.itemId ?? ""}`;
  if (key === lastHit) return;
  lastHit = key;
  const body = JSON.stringify(firstHit ? { page, ref: document.referrer || undefined } : { page });
  firstHit = false;
  try {
    navigator.sendBeacon?.("/api/hit", new Blob([body], { type: "application/json" })) ||
      fetch("/api/hit", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch { /* counting must never break the page */ }
}

parseRoute();
const ssrLang = document.documentElement.lang;
loadData();
