// "Ask the feed": question box + cited answer. Everything is rendered with textContent;
// citation markers [n] become links to the in-site article page of that source.

import { storyHref } from "./route.js";

export function createAsk({ getStrings, getLang, getSuggestions, onUpdate, announce }) {
  const ITEM_HREF = (id) => storyHref(id, getLang());
  const state = { question: "", loading: false, result: null, error: null, lastAsked: "" };
  const s = () => getStrings().ask;

  async function ask(question) {
    const q = question.trim();
    if (q.length < 3 || state.loading) return;
    state.question = q;
    state.lastAsked = q;
    state.loading = true;
    state.error = null;
    state.result = null;
    onUpdate();
    announce(s().thinking);
    try {
      const r = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q, lang: getLang() }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.status === 429) state.error = data.error === "daily_limit" ? s().errDaily : s().errRate;
      else if (!r.ok) state.error = s().errGeneric;
      else state.result = data;
    } catch {
      state.error = s().errGeneric;
    } finally {
      state.loading = false;
      onUpdate();
      announce(state.error ?? String(state.result?.answer ?? "").replace(/\s*\[\d+\]/g, ""));
    }
  }

  /** Turns "text [1] more [2]" into text nodes and citation links. */
  function withCitations(line, sources) {
    const frag = document.createDocumentFragment();
    for (const part of line.split(/(\[\d+\])/g)) {
      const m = part.match(/^\[(\d+)\]$/);
      const src = m && sources.find((x) => x.n === Number(m[1]));
      if (src) {
        const a = document.createElement("a");
        a.className = "cite";
        a.href = ITEM_HREF(src.id);
        a.textContent = String(src.n);
        a.title = `${src.title} — ${src.source}`;
        frag.append(a);
      } else if (part) frag.append(document.createTextNode(part));
    }
    return frag;
  }

  function renderAnswer(result) {
    const box = document.createElement("div");
    box.className = `ask-answer${result.insufficient ? " insufficient" : ""}`;
    const lines = String(result.answer || "").split("\n").filter(Boolean);
    let list = null;
    for (const line of lines) {
      if (/^\s*[-•*]\s+/.test(line)) {
        if (!list) {
          list = document.createElement("ul");
          box.append(list);
        }
        const li = document.createElement("li");
        li.append(withCitations(line.replace(/^\s*[-•*]\s+/, ""), result.sources));
        list.append(li);
      } else {
        list = null;
        const p = document.createElement("p");
        p.append(withCitations(line, result.sources));
        box.append(p);
      }
    }
    if (result.insufficient && result.related?.length) {
      const h = Object.assign(document.createElement("h3"), { textContent: s().related });
      const ul = document.createElement("ul");
      ul.className = "ask-sources ask-related";
      for (const it of result.related) {
        const li = document.createElement("li");
        li.append(
          Object.assign(document.createElement("a"), { href: ITEM_HREF(it.id), textContent: it.title }),
          Object.assign(document.createElement("span"), { textContent: ` — ${it.source}` }),
        );
        ul.append(li);
      }
      box.append(h, ul);
    }
    if (result.sources?.length) {
      const h = Object.assign(document.createElement("h3"), { textContent: s().sources });
      const ol = document.createElement("ol");
      ol.className = "ask-sources";
      for (const src of result.sources) {
        const li = document.createElement("li");
        li.value = src.n;
        const a = Object.assign(document.createElement("a"), { href: ITEM_HREF(src.id), textContent: src.title });
        const meta = Object.assign(document.createElement("span"), {
          textContent: ` — ${src.source}, ${new Date(src.publishedAt).toLocaleDateString(getLang(), { day: "numeric", month: "short" })}`,
        });
        li.append(a, meta);
        ol.append(li);
      }
      box.append(h, ol);
    }
    box.append(Object.assign(document.createElement("p"), { className: "note", textContent: s().disclaimer }));
    return box;
  }

  /** The section shown on the home page. */
  function section() {
    const t = s();
    const wrap = document.createElement("section");
    wrap.className = "ask";
    const head = document.createElement("div");
    head.className = "ask-head";
    head.append(
      Object.assign(document.createElement("span"), { className: "ask-badge", textContent: "RAG" }),
      Object.assign(document.createElement("h2"), { textContent: t.title }),
    );

    const form = document.createElement("form");
    form.className = "ask-form";
    form.setAttribute("role", "search");
    const input = Object.assign(document.createElement("input"), {
      type: "search", name: "q", maxLength: 300, placeholder: t.placeholder, value: state.question, autocomplete: "off",
    });
    input.setAttribute("aria-label", t.title);
    input.addEventListener("input", () => (state.question = input.value));
    const btn = Object.assign(document.createElement("button"), { type: "submit", className: "btn-primary", textContent: state.loading ? t.thinking : t.ask, disabled: state.loading });
    form.append(input, btn);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      ask(input.value);
    });

    const chips = document.createElement("div");
    chips.className = "ask-suggestions";
    const suggestions = getSuggestions();
    for (const q of suggestions) {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: q, disabled: state.loading });
      b.addEventListener("click", () => ask(q));
      chips.append(b);
    }

    wrap.append(head, form, chips);
    if (state.loading) {
      const sk = document.createElement("div");
      sk.className = "ask-answer skeleton";
      sk.setAttribute("aria-label", t.thinking);
      sk.append(document.createElement("span"), document.createElement("span"), document.createElement("span"));
      wrap.append(sk);
    } else if (state.error) {
      wrap.append(Object.assign(document.createElement("p"), { className: "ask-error", textContent: state.error }));
    } else if (state.result) {
      wrap.append(Object.assign(document.createElement("p"), { className: "ask-q", textContent: `“${state.lastAsked}”` }), renderAnswer(state.result));
    }
    return wrap;
  }

  return { section };
}
