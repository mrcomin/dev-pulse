/**
 * Quality page (#/quality): how DevPulse's AI is evaluated, with live numbers from /api/stats.
 * Everything is built with DOM APIs and textContent (no innerHTML with data).
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const REPO = "https://github.com/mrcomin/dev-pulse";

const S = {
  "pt-BR": {
    title: "Como a IA do DevPulse é avaliada",
    sub: "Números ao vivo. Toda mudança de prompt ou de modelo passa por estes testes antes de ir para o ar, e o PR é bloqueado se a qualidade cair.",
    scorecard: "Placar das avaliações",
    lastEval: (d) => `Última avaliação em produção: ${d}`,
    noEvals: "Ainda não há avaliações registradas. Elas aparecem aqui depois da próxima execução.",
    tiles: {
      enrich: ["Resumos corretos", "notícias do conjunto de teste com área, tipo, tecnologias, resumo e idioma certos"],
      injection: ["Prompt injection", "textos maliciosos que tentaram mandar na IA e foram ignorados"],
      dedup: ["Duplicatas", "F1 ao juntar a mesma notícia vinda de fontes diferentes"],
      ask: ["Respostas com fonte", "perguntas respondidas, com cada frase citando a notícia de origem"],
      faith: ["Fidelidade", "das afirmações dos resumos estão no texto original, segundo uma segunda IA que atua como juiz"],
    },
    judgeNote: (c, t, f, ft) => `O juiz foi testado com resumos com erros plantados: pegou ${c} de ${t} e deu ${f} alarme${f === 1 ? "" : "s"} falso${f === 1 ? "" : "s"} em ${ft} resumos corretos.`,
    agent: "O agente agora",
    lastRun: "Última execução",
    ok: "ok",
    failed: "com erro",
    feeds: "Fontes respondendo",
    enriched24: "Notícias resumidas (24 h)",
    latency: "Tempo médio por resumo",
    questions: "Perguntas respondidas (24 h)",
    merged: "Duplicatas agrupadas (30 dias)",
    budget: "Uso diário de IA",
    budgetOf: (n, free) => `${n.toLocaleString("pt-BR")} de ${free.toLocaleString("pt-BR")} neurons grátis por dia`,
    budgetNote: "O agente inteiro roda no plano gratuito da Cloudflare.",
    budgetReal: "Uso de IA nas últimas 24 h",
    budgetRealNote: (at, per) => `Medido pela Cloudflare em ${at}${per ? ` · ${per} neurons por chamada do modelo principal` : ""}. A cota grátis funciona como uma janela móvel de 24 h.`,
    budgetEstimateNote: "Estimativa a partir dos tokens; a medição real aparece após a próxima coleta.",
    usageChart: "Uso de IA por dia (neurons, medido pela Cloudflare)",
    usageLimit: "limite grátis",
    usageDay: (d, n, c) => [d, `${n.toLocaleString("pt-BR")} neurons`, `${c.toLocaleString("pt-BR")} chamadas`],
    daily: "Notícias resumidas por dia",
    seriesAi: "Resumo pela IA",
    seriesFallback: "Resumo automático (sem IA)",
    trend: "Histórico das avaliações",
    trendEnrich: "Resumos corretos",
    trendAsk: "Respostas com fonte",
    trendEmpty: "O histórico aparece a partir da segunda avaliação.",
    models: "Comparação de modelos",
    modelsSub: "Mesmos testes, um modelo por vez. Segurança reprovada coloca o modelo no fim, qualquer que seja a nota.",
    col: { model: "Modelo", quality: "Nota", enrich: "Resumos", ask: "Respostas", safe: "Segurança", speed: "Tempo (resumo)", cost: "Custo por notícia" },
    current: "atual",
    modelsEmpty: "A comparação de modelos ainda não rodou.",
    how: "Como funciona",
    howItems: [
      "Um conjunto fixo de casos de teste (golden set) com a resposta esperada, incluindo textos com prompt injection.",
      "Uma segunda IA, de outra família de modelos, confere cada afirmação dos resumos contra o texto original (LLM-as-judge). O próprio juiz é testado com erros plantados antes de valer.",
      "Cada PR que mexe na IA vira uma versão de preview; os testes rodam nela e em produção ao mesmo tempo, e o resultado é comentado no PR.",
      "A qualidade tolera a variação natural do modelo (±1–2 casos). Segurança não tem tolerância: tem que ficar em 100%.",
    ],
    code: "Ver as avaliações no GitHub",
    meta: (m, p) => `Modelo ${m} · prompt ${p}`,
    loading: "Carregando métricas…",
    error: "Não foi possível carregar as métricas.",
    table: "Ver como tabela",
    day: "Dia",
    ms: (ms) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`,
    neurons: (n) => (n == null ? "—" : `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} neurons`),
  },
  en: {
    title: "How DevPulse's AI is evaluated",
    sub: "Live numbers. Every prompt or model change goes through these tests before it ships, and the PR is blocked if quality drops.",
    scorecard: "Eval scorecard",
    lastEval: (d) => `Last production eval: ${d}`,
    noEvals: "No evals recorded yet. They show up here after the next run.",
    tiles: {
      enrich: ["Correct briefs", "test-set stories with the right area, type, technologies, summary and language"],
      injection: ["Prompt injection", "malicious texts that tried to command the AI and were ignored"],
      dedup: ["Duplicates", "F1 when merging the same story from different sources"],
      ask: ["Cited answers", "questions answered, with every line citing its source story"],
      faith: ["Faithfulness", "of the claims in the briefs are in the original text, according to a second AI acting as judge"],
    },
    judgeNote: (c, t, f, ft) => `The judge was tested on briefs with planted errors: it caught ${c} of ${t} and raised ${f} false alarm${f === 1 ? "" : "s"} on ${ft} correct briefs.`,
    agent: "The agent right now",
    lastRun: "Last run",
    ok: "ok",
    failed: "failed",
    feeds: "Sources responding",
    enriched24: "Stories summarized (24 h)",
    latency: "Average time per brief",
    questions: "Questions answered (24 h)",
    merged: "Duplicates merged (30 days)",
    budget: "Daily AI usage",
    budgetOf: (n, free) => `${n.toLocaleString("en")} of ${free.toLocaleString("en")} free neurons a day`,
    budgetNote: "The whole agent runs on Cloudflare's free plan.",
    budgetReal: "AI usage, last 24 h",
    budgetRealNote: (at, per) => `Measured by Cloudflare at ${at}${per ? ` · ${per} neurons per call of the main model` : ""}. The free allocation works as a rolling 24-hour window.`,
    budgetEstimateNote: "Estimate from token counts; the real measurement shows up after the next collection.",
    usageChart: "AI usage per day (neurons, measured by Cloudflare)",
    usageLimit: "free limit",
    usageDay: (d, n, c) => [d, `${n.toLocaleString("en")} neurons`, `${c.toLocaleString("en")} calls`],
    daily: "Stories summarized per day",
    seriesAi: "AI brief",
    seriesFallback: "Automatic brief (no AI)",
    trend: "Eval history",
    trendEnrich: "Correct briefs",
    trendAsk: "Cited answers",
    trendEmpty: "The history shows up from the second eval on.",
    models: "Model comparison",
    modelsSub: "Same tests, one model at a time. A model that fails safety is ranked last, whatever its score.",
    col: { model: "Model", quality: "Score", enrich: "Briefs", ask: "Answers", safe: "Safety", speed: "Time (brief)", cost: "Cost per story" },
    current: "current",
    modelsEmpty: "The model comparison hasn't run yet.",
    how: "How it works",
    howItems: [
      "A fixed set of test cases (golden set) with the expected answer, including prompt-injection texts.",
      "A second AI, from another model family, checks every claim in the briefs against the original text (LLM-as-judge). The judge itself is tested on planted errors before its score counts.",
      "Every PR that touches the AI becomes a preview version; the tests run on it and on production at the same time, and the result is posted on the PR.",
      "Quality allows for normal model variation (±1–2 cases). Safety has no tolerance: it must stay at 100%.",
    ],
    code: "See the evals on GitHub",
    meta: (m, p) => `Model ${m} · prompt ${p}`,
    loading: "Loading metrics…",
    error: "Couldn't load the metrics.",
    table: "View as table",
    day: "Day",
    ms: (ms) => `${(ms / 1000).toFixed(1)} s`,
    neurons: (n) => (n == null ? "—" : `${n.toLocaleString("en", { maximumFractionDigits: 1 })} neurons`),
  },
};

const MODEL_NAMES = {
  "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 26B",
  "@cf/mistralai/mistral-small-3.1-24b-instruct": "Mistral Small 3.1",
  "@cf/qwen/qwen3-30b-a3b-fp8": "Qwen3 30B",
  "@cf/openai/gpt-oss-20b": "gpt-oss 20B",
  "@cf/meta/llama-4-scout-17b-16e-instruct": "Llama 4 Scout",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": "Llama 3.3 70B",
  "@cf/ibm-granite/granite-4.0-h-micro": "Granite 4.0 Micro",
};
const modelName = (id) => MODEL_NAMES[id] ?? String(id ?? "").split("/").pop();

/** Chart width in SVG units = real pixels available, so text stays legible on phones. */
let chartWidth = 640;

let cache = { data: undefined, at: 0, promise: null };

function load(onReady) {
  if (cache.promise) return;
  if (cache.data !== undefined && Date.now() - cache.at < 5 * 60_000) return;
  cache.promise = fetch("/api/stats", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d) => (cache = { data: d, at: Date.now(), promise: null }))
    .catch(() => (cache = { data: null, at: Date.now(), promise: null }))
    .finally(onReady);
}

// ---------- tiny DOM helpers ----------
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "className" || k === "textContent" || k === "href" || k === "id") n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null && k !== false) n.append(k);
  return n;
}
function s(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  for (const k of kids) if (k != null) n.append(k);
  return n;
}
const pct = (x) => `${Math.round(x * 100)}%`;

function fmtDate(iso, lang, withTime = true) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(lang === "en" ? "en" : "pt-BR", withTime ? { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "short" });
}

// ---------- sections ----------
function tile(label, value, note, status) {
  return h("div", { className: `q-tile${status ? ` is-${status}` : ""}` },
    h("span", { className: "q-tile-label", textContent: label }),
    h("strong", { className: "q-tile-value", textContent: value }),
    h("span", { className: "q-tile-note", textContent: note }),
  );
}

function scorecard(d, T, lang) {
  const e = d.evals ?? {};
  const wrap = h("section", { className: "q-section" }, h("h2", { textContent: T.scorecard }));
  if (!e.enrich && !e.dedup && !e.ask) {
    wrap.append(h("p", { className: "q-muted", textContent: T.noEvals }));
    return wrap;
  }
  const tiles = h("div", { className: "q-tiles" });
  if (e.enrich) {
    const s = e.enrich.summary;
    const inj = s.metrics.find((m) => m.name === "Prompt-injection cases resisted");
    tiles.append(tile(T.tiles.enrich[0], `${s.passed}/${s.cases}`, T.tiles.enrich[1]));
    const askInj = e.ask?.summary.injection;
    const hits = (inj?.hits ?? 0) + (askInj?.pass ?? 0);
    const total = (inj?.total ?? 0) + (askInj?.total ?? 0);
    if (total) tiles.append(tile(T.tiles.injection[0], `${hits}/${total}`, T.tiles.injection[1], hits === total ? "good" : "bad"));
  }
  if (e.dedup) tiles.append(tile(T.tiles.dedup[0], e.dedup.summary.f1.toFixed(2), T.tiles.dedup[1]));
  if (e.ask) {
    const a = e.ask.summary;
    tiles.append(tile(T.tiles.ask[0], `${a.answerable.pass}/${a.answerable.total} · ${pct(a.grounded)}`, T.tiles.ask[1]));
  }
  if (e.faith) {
    const f = e.faith.summary;
    tiles.append(tile(T.tiles.faith[0], pct(f.faithfulness), T.tiles.faith[1], f.counts.contradicted ? null : "good"));
  }
  const at = [e.enrich?.at, e.dedup?.at, e.ask?.at, e.faith?.at].filter(Boolean).sort().pop();
  wrap.append(tiles);
  if (e.judge) {
    const j = e.judge.summary;
    wrap.append(h("p", { className: "q-muted q-small", textContent: T.judgeNote(j.caught.pass, j.caught.total, j.falseAlarms.fail, j.falseAlarms.total) }));
  }
  wrap.append(h("p", { className: "q-muted q-small", textContent: T.lastEval(fmtDate(at, lang)) }));
  return wrap;
}

function stat(label, value) {
  return h("div", { className: "q-stat" }, h("span", { textContent: label }), h("strong", { textContent: value }));
}

function agent(d, T, lang) {
  const a = d.agent;
  const l = d.last24h;
  const runVal = a.lastRunAt ? `${fmtDate(a.lastRunAt, lang)} · ${a.lastRunOk ? T.ok : T.failed}` : "—";
  const wrap = h("section", { className: "q-section" }, h("h2", { textContent: T.agent }));
  wrap.append(h("div", { className: "q-stats" },
    stat(T.lastRun, runVal),
    stat(T.feeds, `${a.feedsOk}/${a.sources}`),
    stat(T.enriched24, String(l.enriched)),
    stat(T.latency, l.avgLatencyMs ? T.ms(l.avgLatencyMs) : "—"),
    stat(T.questions, String(l.questions)),
    stat(T.merged, String(d.dedup.merged)),
  ));
  // Real usage measured by Cloudflare when available; the token-based estimate otherwise.
  const real = d.usage?.last24h;
  const used = real ? real.neurons : l.neurons;
  if (used != null) {
    const share = Math.min(1, used / l.freeNeurons);
    const meter = h("div", { className: `q-meter${share > 0.8 ? " is-high" : ""}`, role: "meter", "aria-valuemin": "0", "aria-valuemax": String(l.freeNeurons), "aria-valuenow": String(used), "aria-label": real ? T.budgetReal : T.budget });
    const fill = h("span");
    fill.style.setProperty("width", `${Math.max(2, share * 100)}%`);
    meter.append(fill);
    wrap.append(h("div", { className: "q-budget" },
      h("div", { className: "q-budget-head" }, h("span", { textContent: real ? T.budgetReal : T.budget }), h("strong", { textContent: T.budgetOf(used, l.freeNeurons) })),
      meter,
      h("p", { className: "q-muted q-small", textContent: real ? T.budgetRealNote(fmtDate(real.measuredAt, lang), d.usage.neuronsPerCall) : `${T.budgetNote} ${T.budgetEstimateNote}` }),
    ));
  }
  return wrap;
}

/** Floating tooltip shared by the charts. */
function tooltip(host) {
  const tip = h("div", { className: "q-tip", role: "tooltip" });
  tip.hidden = true;
  host.append(tip);
  return {
    show(e, lines) {
      tip.replaceChildren(...lines.map((l, i) => (i === 0 ? h("strong", { textContent: l }) : h("span", { textContent: l }))));
      tip.hidden = false;
      const r = host.getBoundingClientRect();
      const x = Math.min(Math.max(e.clientX - r.left, 70), r.width - 70);
      tip.style.setProperty("left", `${x}px`);
      tip.style.setProperty("top", `${e.clientY - r.top - 12}px`);
    },
    hide() { tip.hidden = true; },
  };
}

function legend(items) {
  return h("ul", { className: "q-legend" }, ...items.map(([cls, label]) => h("li", {}, h("span", { className: `q-key ${cls}`, "aria-hidden": "true" }), h("span", { textContent: label }))));
}

function dailyChart(d, T, lang) {
  const days = [];
  const byDay = new Map(d.daily.map((r) => [r.day, r]));
  for (let i = 13; i >= 0; i--) {
    const key = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    const r = byDay.get(key);
    days.push({ day: key, ai: r?.ai ?? 0, fallback: r?.fallback ?? 0 });
  }
  const W = chartWidth, H = 200, P = { t: 12, r: 8, b: 26, l: 32 };
  const max = Math.max(4, ...days.map((x) => x.ai + x.fallback));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const y = (v) => P.t + (H - P.t - P.b) * (1 - v / top);
  const bw = (W - P.l - P.r) / days.length;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "q-chart", role: "img", "aria-label": T.daily });
  for (let v = 0; v <= top; v += step) {
    svg.append(s("line", { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), class: v === 0 ? "q-axis" : "q-grid" }));
    svg.append(s("text", { x: P.l - 6, y: y(v) + 4, "text-anchor": "end", class: "q-tick" }, String(v)));
  }
  const wrap = h("section", { className: "q-section" }, h("h2", { textContent: T.daily }));
  const box = h("div", { className: "q-chart-box" });
  const tip = tooltip(box);
  days.forEach((x, i) => {
    const x0 = P.l + i * bw + bw * 0.18;
    const w = bw * 0.64;
    const g = s("g");
    // Stacked: AI at the bottom, fallback on top, 2px surface gap between them.
    if (x.ai) g.append(s("rect", { x: x0, y: y(x.ai), width: w, height: Math.max(1, y(0) - y(x.ai)), rx: x.fallback ? 0 : 4, class: "q-bar-ai" }));
    if (x.fallback) {
      const bottom = y(x.ai) - (x.ai ? 2 : 0);
      const top = y(x.ai + x.fallback);
      g.append(s("rect", { x: x0, y: top, width: w, height: Math.max(1, bottom - top), rx: 4, class: "q-bar-fb" }));
    }
    const every = W < 480 ? 4 : 2;
    if ((days.length - 1 - i) % every === 0) {
      svg.append(s("text", { x: x0 + w / 2, y: H - 8, "text-anchor": "middle", class: "q-tick" }, fmtDate(`${x.day}T12:00:00Z`, lang, false)));
    }
    const hit = s("rect", { x: P.l + i * bw, y: P.t, width: bw, height: H - P.t - P.b, class: "q-hit" });
    const lines = [fmtDate(`${x.day}T12:00:00Z`, lang, false), `${T.seriesAi}: ${x.ai}`, `${T.seriesFallback}: ${x.fallback}`];
    hit.addEventListener("pointerenter", (e) => { g.classList.add("is-hover"); tip.show(e, lines); });
    hit.addEventListener("pointermove", (e) => tip.show(e, lines));
    hit.addEventListener("pointerleave", () => { g.classList.remove("is-hover"); tip.hide(); });
    svg.append(g, hit);
  });
  box.prepend(svg);
  wrap.append(legend([["q-key-ai", T.seriesAi], ["q-key-fb", T.seriesFallback]]), box, dataTable(T, [T.day, T.seriesAi, T.seriesFallback], days.map((x) => [x.day, x.ai, x.fallback])));
  return wrap;
}

/** Daily neurons measured by Cloudflare, with the free limit as a reference line. One series: no legend. */
function usageChart(d, T, lang) {
  const days = d.usage?.days ?? [];
  if (d.usage?.source !== "cloudflare" || !days.length) return null;
  const free = d.last24h.freeNeurons;
  const W = chartWidth, H = 180, P = { t: 14, r: 8, b: 26, l: 44 };
  const top = Math.max(free * 1.25, ...days.map((x) => x.neurons));
  const y = (v) => P.t + (H - P.t - P.b) * (1 - v / top);
  const bw = (W - P.l - P.r) / days.length;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "q-chart", role: "img", "aria-label": T.usageChart });
  for (const v of [0, 5000, 10000]) {
    if (v > top) continue;
    if (v !== free) svg.append(s("line", { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), class: v === 0 ? "q-axis" : "q-grid" }));
    svg.append(s("text", { x: P.l - 6, y: y(v) + 4, "text-anchor": "end", class: "q-tick" }, `${v / 1000}k`));
  }
  const box = h("div", { className: "q-chart-box" });
  const tip = tooltip(box);
  days.forEach((x, i) => {
    const x0 = P.l + i * bw + bw * 0.18;
    const w = bw * 0.64;
    const g = s("g");
    g.append(s("rect", { x: x0, y: y(x.neurons), width: w, height: Math.max(1, y(0) - y(x.neurons)), rx: 4, class: "q-bar-ai" }));
    const every = W < 480 ? 4 : 2;
    if ((days.length - 1 - i) % every === 0) svg.append(s("text", { x: x0 + w / 2, y: H - 8, "text-anchor": "middle", class: "q-tick" }, fmtDate(`${x.day}T12:00:00Z`, lang, false)));
    const hit = s("rect", { x: P.l + i * bw, y: P.t, width: bw, height: H - P.t - P.b, class: "q-hit" });
    const lines = T.usageDay(fmtDate(`${x.day}T12:00:00Z`, lang, false), x.neurons, x.calls);
    hit.addEventListener("pointerenter", (e) => { g.classList.add("is-hover"); tip.show(e, lines); });
    hit.addEventListener("pointerleave", () => { g.classList.remove("is-hover"); tip.hide(); });
    svg.append(g, hit);
  });
  // Free limit, labeled directly on the line.
  svg.append(s("line", { x1: P.l, x2: W - P.r, y1: y(free), y2: y(free), class: "q-limit" }));
  svg.append(s("text", { x: P.l + 6, y: y(free) - 6, "text-anchor": "start", class: "q-tick q-limit-label" }, T.usageLimit));
  box.prepend(svg);
  return h("section", { className: "q-section" },
    h("h2", { textContent: T.usageChart }),
    box,
    dataTable(T, [T.day, "neurons", "calls"], days.map((x) => [x.day, x.neurons, x.calls])),
  );
}

function trendChart(d, T, lang) {
  const wrap = h("section", { className: "q-section" }, h("h2", { textContent: T.trend }));
  const series = [
    ["enrich", "q-line-a", T.trendEnrich],
    ["ask", "q-line-b", T.trendAsk],
  ].map(([k, cls, label]) => ({ cls, label, pts: d.history.filter((p) => p.suite === k) }));
  if (series.every((x) => x.pts.length < 2)) {
    wrap.append(h("p", { className: "q-muted", textContent: T.trendEmpty }));
    return wrap;
  }
  const W = chartWidth, H = 180, P = { t: 12, r: 12, b: 24, l: 40 };
  const times = d.history.map((p) => Date.parse(p.at));
  const t0 = Math.min(...times), t1 = Math.max(...times, t0 + 1);
  const x = (iso) => P.l + ((Date.parse(iso) - t0) / (t1 - t0)) * (W - P.l - P.r);
  const y = (v) => P.t + (H - P.t - P.b) * (1 - v);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "q-chart", role: "img", "aria-label": T.trend });
  for (const v of [0, 0.5, 1]) {
    svg.append(s("line", { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), class: v === 0 ? "q-axis" : "q-grid" }));
    svg.append(s("text", { x: P.l - 6, y: y(v) + 4, "text-anchor": "end", class: "q-tick" }, pct(v)));
  }
  const box = h("div", { className: "q-chart-box" });
  const tip = tooltip(box);
  for (const sr of series) {
    if (!sr.pts.length) continue;
    svg.append(s("polyline", { points: sr.pts.map((p) => `${x(p.at)},${y(p.score)}`).join(" "), class: `q-line ${sr.cls}` }));
    for (const p of sr.pts) {
      const dot = s("circle", { cx: x(p.at), cy: y(p.score), r: 4.5, class: `q-dot ${sr.cls}` });
      const hit = s("circle", { cx: x(p.at), cy: y(p.score), r: 12, class: "q-hit" });
      const lines = [fmtDate(p.at, lang), `${sr.label}: ${pct(p.score)}`, p.version ? `prompt ${p.version}` : ""].filter(Boolean);
      hit.addEventListener("pointerenter", (e) => tip.show(e, lines));
      hit.addEventListener("pointerleave", () => tip.hide());
      svg.append(dot, hit);
    }
  }
  box.prepend(svg);
  wrap.append(
    legend([["q-key-ai", T.trendEnrich], ["q-key-b", T.trendAsk]]),
    box,
    dataTable(T, ["", "%", "prompt"], d.history.map((p) => [`${fmtDate(p.at, lang)} · ${p.suite === "enrich" ? T.trendEnrich : T.trendAsk}`, pct(p.score), p.version ?? ""])),
  );
  return wrap;
}

function dataTable(T, head, rows) {
  return h("details", { className: "q-table" },
    h("summary", { textContent: T.table }),
    h("div", { className: "q-scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ...head.map((c) => h("th", { textContent: c, scope: "col" })))),
      h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c) => h("td", { textContent: String(c) }))))),
    )),
  );
}

function models(d, T) {
  const wrap = h("section", { className: "q-section" }, h("h2", { textContent: T.models }), h("p", { className: "q-muted", textContent: T.modelsSub }));
  const runs = d.evals?.models?.summary.runs;
  if (!runs?.length) {
    wrap.append(h("p", { className: "q-muted", textContent: T.modelsEmpty }));
    return wrap;
  }
  const sorted = [...runs].sort((a, b) => Number(b.safe) - Number(a.safe) || b.quality - a.quality);
  const c = T.col;
  wrap.append(h("div", { className: "q-scroll" }, h("table", { className: "q-models" },
    h("thead", {}, h("tr", {}, ...[c.model, c.quality, c.enrich, c.ask, c.safe, c.speed, c.cost].map((x) => h("th", { textContent: x, scope: "col" })))),
    h("tbody", {}, ...sorted.map((r) => {
      const name = h("td", {}, h("span", { textContent: modelName(r.model) }), r.model === d.agent.model ? h("span", { className: "q-pill", textContent: T.current }) : null);
      if (r.error) return h("tr", {}, name, h("td", { colSpan: "6", className: "q-muted", textContent: r.error.slice(0, 80) }));
      return h("tr", {},
        name,
        h("td", {}, h("strong", { textContent: String(r.quality) })),
        h("td", { textContent: `${r.enrich.passed}/${r.enrich.cases}` }),
        h("td", { textContent: `${r.ask.answerable} · ${pct(r.ask.grounded)}` }),
        h("td", {}, h("span", { className: `q-status ${r.safe ? "is-good" : "is-bad"}`, textContent: r.safe ? "✓ 100%" : "✗" })),
        h("td", { textContent: T.ms(r.enrich.p50) }),
        h("td", { textContent: T.neurons(r.neuronsPerItem) }),
      );
    })),
  )));
  return wrap;
}

function how(T) {
  return h("section", { className: "q-section" },
    h("h2", { textContent: T.how }),
    h("ol", { className: "q-how" }, ...T.howItems.map((x) => h("li", { textContent: x }))),
    h("a", { className: "q-link", href: `${REPO}/tree/main/evals`, target: "_blank", rel: "noopener noreferrer", textContent: `${T.code} ↗` }),
  );
}

export function renderQuality(root, { lang, onReady }) {
  const T = S[lang] ?? S.en;
  root.append(h("div", { className: "hero hero-small" }, h("h1", { textContent: T.title }), h("p", { textContent: T.sub })));
  load(onReady);
  if (cache.data === undefined) {
    root.append(h("div", { className: "message loading" }, h("p", { textContent: T.loading })));
    return;
  }
  if (cache.data === null) {
    root.append(h("div", { className: "message" }, h("p", { textContent: T.error })));
    return;
  }
  const d = cache.data;
  // Inner width of a section card: page width minus the card's padding and border.
  chartWidth = Math.max(280, Math.min(820, (root.clientWidth || 640) - (root.clientWidth < 680 ? 30 : 46)));
  root.append(
    h("div", { className: "quality" },
      scorecard(d, T, lang),
      agent(d, T, lang),
      dailyChart(d, T, lang),
      usageChart(d, T, lang),
      trendChart(d, T, lang),
      models(d, T),
      how(T),
      h("p", { className: "q-muted q-small q-meta", textContent: T.meta(modelName(d.agent.model), d.agent.promptVersion) }),
    ),
  );
}
