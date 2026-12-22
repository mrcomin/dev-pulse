/**
 * Thin provider abstraction so the pipeline doesn't care which LLM runs it.
 *
 * - workers-ai (default): Cloudflare Workers AI binding — free daily allowance, no key.
 * - openai-compatible: any /chat/completions endpoint (Groq, Gemini's OpenAI
 *   endpoint, OpenRouter, a local Ollama via tunnel...). Many have free tiers.
 *
 * Models get deprecated (it happened to llama-3.1-8b-instruct-fp8 in Nov 2026),
 * so LLM_MODEL may list several models, comma-separated: when one is gone,
 * the client moves on to the next and remembers that for the rest of the run.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmResult {
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
}

export interface LlmEnv {
  AI?: Ai;
  LLM_PROVIDER?: string;
  LLM_MODEL?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
}

export interface LlmClient {
  chat(messages: ChatMessage[], opts?: { maxTokens?: number; temperature?: number }): Promise<LlmResult>;
}

export const DEFAULT_MODELS = ["@cf/google/gemma-4-26b-a4b-it", "@cf/openai/gpt-oss-20b"];

/** The model no longer exists / was deprecated: try the next one. */
export function isModelGone(message: string): boolean {
  return /\b(5028|5007)\b|deprecated|no such model|model not found|unknown model|not a valid model/i.test(message);
}

/**
 * A temporary limit (subrequests, rate limit, daily quota, capacity):
 * the item should stay pending and be retried in a later step — not marked as failed.
 */
export function isRetryLater(message: string): boolean {
  return /too many subrequests|rate limit|\b429\b|\b3036\b|\b4006\b|neurons|capacity|temporarily unavailable|\b503\b|timed? ?out/i.test(message);
}

export class RetryLaterError extends Error {
  /**
   * True when every model was too slow for this input. Unlike a quota error, that may be the item's own
   * fault, so the pipeline counts it as an attempt instead of retrying the same item forever.
   */
  readonly timedOut: boolean;
  constructor(message: string) {
    super(message);
    this.timedOut = /timed? ?out/i.test(message);
  }
}

/**
 * Extra options per model family. Reasoning models (Gemma 4, Qwen 3) are told not to "think";
 * other models get nothing extra — Mistral, for example, rejects chat_template_kwargs (error 8007),
 * which the evals caught: the backup model was failing on every call.
 */
export function modelOptions(model: string): Record<string, unknown> {
  if (/gemma-4|qwen3/i.test(model)) return { chat_template_kwargs: { enable_thinking: false } };
  if (/gpt-oss/i.test(model)) return { reasoning: { effort: "low" } };
  return {};
}

/** OpenAI's open models on Workers AI use the Responses API shape (input/max_output_tokens). */
export function usesResponsesApi(model: string): boolean {
  return /gpt-oss/i.test(model);
}

/** A single model call taking longer than this is abandoned and the next model is tried. */
export const CALL_TIMEOUT_MS = 45_000;

export class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`LLM call timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Workers AI returns {response} (classic models), OpenAI-style {choices} (newer ones) or the
 * Responses API {output: [..., {type: "message", content: [{text}]}]} (gpt-oss).
 */
export function extractText(res: unknown): string {
  const r = res as {
    response?: unknown;
    choices?: { message?: { content?: unknown } }[];
    output?: { type?: string; content?: { text?: string }[] }[];
  };
  const fromOutput = Array.isArray(r?.output)
    ? r.output.filter((o) => o?.type === "message").flatMap((o) => o.content ?? []).map((c) => c?.text ?? "").join("")
    : undefined;
  const raw = r?.response ?? r?.choices?.[0]?.message?.content ?? fromOutput ?? "";
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  // Reasoning models may inline their thinking; keep only the final answer.
  const end = text.lastIndexOf("</think>");
  return end >= 0 ? text.slice(end + 8) : text;
}

function usage(res: unknown): { input: number | null; output: number | null } {
  const u = (res as { usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number } })?.usage;
  return { input: u?.prompt_tokens ?? u?.input_tokens ?? null, output: u?.completion_tokens ?? u?.output_tokens ?? null };
}

type Call = (model: string, messages: ChatMessage[], maxTokens: number, temperature: number) => Promise<unknown>;

/** Wraps a raw call with model fallback, error classification and an optional call counter. */
function withFallback(models: string[], call: Call, onCall?: () => void, timeoutMs = CALL_TIMEOUT_MS): LlmClient {
  let index = 0; // shared across calls: once a model is gone, skip it for the rest of the run
  let lastGone = "";
  return {
    async chat(messages, opts = {}) {
      for (;;) {
        const model = models[index];
        if (!model) throw new Error(`no LLM model available (all configured models are deprecated or missing)${lastGone ? `; last error: ${lastGone}` : ""}`);
        const start = Date.now();
        onCall?.();
        try {
          const res = await withTimeout(call(model, messages, opts.maxTokens ?? 1200, opts.temperature ?? 0.1), timeoutMs);
          const u = usage(res);
          return { text: extractText(res), model, inputTokens: u.input, outputTokens: u.output, latencyMs: Date.now() - start };
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          // Gone (deprecated) or too slow (e.g. a reasoning model thinking for a minute): use the next model.
          if ((isModelGone(msg) || e instanceof TimeoutError) && index < models.length - 1) {
            console.warn(`model unusable, falling back: ${model}: ${msg.slice(0, 160)}`);
            index++;
            continue;
          }
          if (isModelGone(msg)) {
            lastGone = `${model}: ${msg.slice(0, 160)}`;
            index++;
            continue; // loops once more and throws "no LLM model available"
          }
          if (isRetryLater(msg)) throw new RetryLaterError(msg);
          throw e;
        }
      }
    },
  };
}

export function parseModels(value: string | undefined): string[] {
  const list = (value ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_MODELS;
}

export function createLlm(env: LlmEnv, onCall?: () => void, timeoutMs?: number): LlmClient {
  const provider = env.LLM_PROVIDER || "workers-ai";
  const models = parseModels(env.LLM_MODEL);

  if (provider === "workers-ai") {
    if (!env.AI) throw new Error("Workers AI binding `AI` is missing");
    const ai = env.AI;
    return withFallback(
      models,
      (model, messages, maxTokens, temperature) =>
        ai.run(
          model as Parameters<Ai["run"]>[0],
          (usesResponsesApi(model)
            ? { input: messages, max_output_tokens: maxTokens, temperature, ...modelOptions(model) }
            : { messages, max_tokens: maxTokens, max_completion_tokens: maxTokens, temperature, ...modelOptions(model) }) as never,
        ),
      onCall,
      timeoutMs,
    );
  }

  if (provider === "openai-compatible") {
    if (!env.LLM_BASE_URL || !env.LLM_API_KEY) {
      throw new Error("LLM_BASE_URL and LLM_API_KEY are required for openai-compatible");
    }
    const base = env.LLM_BASE_URL.replace(/\/$/, "");
    const key = env.LLM_API_KEY;
    return withFallback(
      models,
      async (model, messages, maxTokens, temperature) => {
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature, response_format: { type: "json_object" } }),
        });
        if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
        return r.json();
      },
      onCall,
      timeoutMs,
    );
  }

  throw new Error(`Unknown LLM_PROVIDER: ${provider}`);
}
