// Addresses of the app. A story has a real URL (/pt/n/<id>, /en/n/<id>) that the server also renders,
// so it can be shared and indexed. The sample data (demo) has no server: it keeps the #/item/<id> form.
const STORY_RE = /^\/(pt|en)\/n\/([A-Za-z0-9-]{1,64})\/?$/;
const OLD_RE = /^#\/item\/([A-Za-z0-9-]{1,64})$/;
const PREFIX = { "pt-BR": "pt", en: "en" };

export const storyHref = (id, lang, demo = false) =>
  demo ? `#/item/${encodeURIComponent(id)}` : `/${PREFIX[lang] ?? "en"}/n/${encodeURIComponent(id)}`;

/** @returns {{ itemId: string | null, page: string | null, lang: string | null, old: boolean }} */
export function parseLocation({ pathname, hash }) {
  if (hash === "#/quality") return { itemId: null, page: "quality", lang: null, old: false };
  const old = hash.match(OLD_RE);
  if (old) return { itemId: old[1], page: null, lang: null, old: true };
  const m = pathname.match(STORY_RE);
  return { itemId: m ? m[2] : null, page: null, lang: m ? (m[1] === "pt" ? "pt-BR" : "en") : null, old: false };
}
