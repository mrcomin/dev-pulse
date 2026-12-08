import { readLimited, stripHtml } from "./feeds";

/**
 * Reads the original article so the LLM can write a real brief (feeds often carry
 * only a teaser). The text is used for the LLM call and then discarded — only the
 * summary written by the model is stored, never the publisher's text.
 */

export const MAX_ARTICLE_CHARS = 6000; // ~1,500 tokens: enough for a brief, keeps the daily cost low
const MAX_ARTICLE_BYTES = 1.5 * 1024 * 1024;
const MIN_USEFUL_CHARS = 400;
const USER_AGENT = "DevPulse/0.2 (daily tech digest; summarizes and links to the original)";

/** Hosts whose feed already contains the full text (release notes) — no need to fetch the page. */
const FEED_IS_ENOUGH = [/^github\.com$/];

export function shouldFetchPage(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false; // never plain http, never other schemes
    return !FEED_IS_ENOUGH.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/**
 * Plain-string extractor (used in tests and as a fallback):
 * prefers <article>, then <main>, then the whole body, minus navigation chrome.
 */
export function extractFromHtml(html: string, max = MAX_ARTICLE_CHARS): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[\s\S]*?<\/\1>/gi, " ");
  const pick = (tag: string) => {
    const m = cleaned.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
    return m ? stripHtml(m[1]!.replace(/<\/(p|li|h[1-6]|div|br)>/gi, "\n")) : "";
  };
  for (const tag of ["article", "main", "body"]) {
    const text = pick(tag);
    if (text.length >= MIN_USEFUL_CHARS) return text.slice(0, max);
  }
  return stripHtml(cleaned).slice(0, max);
}

/**
 * Streaming extractor with the Workers HTMLRewriter (native, very low CPU):
 * collects paragraph/list/heading text inside <article>, <main> and the whole page,
 * then keeps the most specific bucket that has enough text.
 */
async function extractWithRewriter(res: Response): Promise<string> {
  const buckets = { article: "", main: "", body: "" };
  const add = (key: keyof typeof buckets) => ({
    text(t: { text: string; lastInTextNode: boolean }) {
      if (buckets[key].length >= MAX_ARTICLE_CHARS) return;
      buckets[key] += t.text;
      if (t.lastInTextNode) buckets[key] += " ";
    },
    element() {
      if (buckets[key].length < MAX_ARTICLE_CHARS) buckets[key] += "\n";
    },
  });
  const blocks = "p, li, h1, h2, h3, h4, pre, blockquote";
  const scoped = (scope: string) => blocks.split(", ").map((b) => `${scope} ${b}`).join(", ");

  await new HTMLRewriter()
    .on(scoped("article"), add("article"))
    .on(scoped("main"), add("main"))
    .on(blocks, add("body"))
    .transform(res)
    .arrayBuffer();

  for (const key of ["article", "main", "body"] as const) {
    const text = stripHtml(buckets[key]);
    if (text.length >= MIN_USEFUL_CHARS) return text.slice(0, MAX_ARTICLE_CHARS);
  }
  return stripHtml(buckets.body).slice(0, MAX_ARTICLE_CHARS);
}

/** Fetches and extracts the article text. Returns "" on any problem — the caller falls back to the feed text. */
export async function fetchArticleText(url: string): Promise<string> {
  if (!shouldFetchPage(url)) return "";
  try {
    const res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return "";
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > MAX_ARTICLE_BYTES) return "";
    if (typeof HTMLRewriter !== "undefined" && res.body) {
      // Cut the stream at MAX_ARTICLE_BYTES even when no content-length was sent.
      let seen = 0;
      const limited = res.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            seen += chunk.byteLength;
            if (seen > MAX_ARTICLE_BYTES) return controller.terminate();
            controller.enqueue(chunk);
          },
        }),
      );
      return await extractWithRewriter(new Response(limited, { headers: res.headers }));
    }
    return extractFromHtml(await readLimited(res, MAX_ARTICLE_BYTES));
  } catch {
    return "";
  }
}
