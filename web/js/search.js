// Text search box: results from /api/search (last 30 days), or a local filter in demo mode.
// Matches are highlighted with <mark> built from text nodes (never innerHTML).

/** Same normalization as src/search.ts, applied per character so positions map back to the original. */
function normChar(c) {
  return c.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

export function normalize(text) {
  return [...String(text)].map(normChar).join("").replace(/[^\p{L}\p{N}#+.]+/gu, " ").replace(/\s+/g, " ").trim();
}

export function terms(q) {
  return [...new Set(normalize(q.slice(0, 80)).split(" ").map((w) => w.replace(/\.+$/, "")).filter((w) => w.length >= 2))].slice(0, 6);
}

/** Text with every term wrapped in <mark>, accent- and case-insensitive. */
export function highlight(text, words) {
  const frag = document.createDocumentFragment();
  if (!words.length) {
    frag.append(text);
    return frag;
  }
  // Build the normalized string with a map back to original character indexes.
  const chars = [...text];
  let norm = "";
  const map = [];
  chars.forEach((c, i) => {
    for (const n of normChar(c)) {
      norm += n;
      map.push(i);
    }
  });
  const marks = new Array(chars.length).fill(false);
  for (const w of words) {
    let from = 0;
    for (;;) {
      const at = norm.indexOf(w, from);
      if (at < 0) break;
      for (let k = at; k < at + w.length; k++) marks[map[k]] = true;
      from = at + w.length;
    }
  }
  let buf = "";
  let inMark = false;
  const flush = () => {
    if (!buf) return;
    if (inMark) {
      const m = document.createElement("mark");
      m.textContent = buf;
      frag.append(m);
    } else frag.append(buf);
    buf = "";
  };
  chars.forEach((c, i) => {
    if (marks[i] !== inMark) {
      flush();
      inMark = marks[i];
    }
    buf += c;
  });
  flush();
  return frag;
}

/** Demo mode has no backend: filter the loaded items locally (every word must match). */
export function localSearch(items, q, lang) {
  const ws = terms(q);
  if (!ws.length) return [];
  return items.filter((i) => {
    const text = normalize([i.title["pt-BR"], i.title.en, i.summary["pt-BR"], i.summary.en, i.source, ...i.techs, i.area].join(" "));
    return ws.every((w) => text.includes(w));
  });
}
