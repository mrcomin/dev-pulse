/**
 * Thin provider abstraction so the pipeline doesn't care which LLM runs it.
 *
 * - workers-ai (default): Cloudflare Workers AI binding — free daily allowance, no key.
 * - openai-compatible: any /chat/completions endpoint (Groq, Gemini's OpenAI
 *   endpoint, OpenRouter, a local Ollama via tunnel...). Many have free tiers.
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

export function createLlm(env: LlmEnv): LlmClient {
  const provider = env.LLM_PROVIDER || "workers-ai";
  const model = env.LLM_MODEL || "@cf/meta/llama-3.1-8b-instruct-fp8";

  if (provider === "workers-ai") {
    if (!env.AI) throw new Error("Workers AI binding `AI` is missing");
    const ai = env.AI;
    return {
      async chat(messages, opts = {}) {
        const start = Date.now();
        const res = (await ai.run(model as Parameters<Ai["run"]>[0], {
          messages,
          max_tokens: opts.maxTokens ?? 700,
          temperature: opts.temperature ?? 0.1,
        } as never)) as {
          response?: string | object;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const raw = res.response;
        return {
          text: typeof raw === "string" ? raw : JSON.stringify(raw ?? ""),
          model,
          inputTokens: res.usage?.prompt_tokens ?? null,
          outputTokens: res.usage?.completion_tokens ?? null,
          latencyMs: Date.now() - start,
        };
      },
    };
  }

  if (provider === "openai-compatible") {
    if (!env.LLM_BASE_URL || !env.LLM_API_KEY) {
      throw new Error("LLM_BASE_URL and LLM_API_KEY are required for openai-compatible");
    }
    const base = env.LLM_BASE_URL.replace(/\/$/, "");
    const key = env.LLM_API_KEY;
    return {
      async chat(messages, opts = {}) {
        const start = Date.now();
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            messages,
            max_tokens: opts.maxTokens ?? 700,
            temperature: opts.temperature ?? 0.1,
            response_format: { type: "json_object" },
          }),
        });
        if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
        const data = (await r.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        return {
          text: data.choices?.[0]?.message?.content ?? "",
          model,
          inputTokens: data.usage?.prompt_tokens ?? null,
          outputTokens: data.usage?.completion_tokens ?? null,
          latencyMs: Date.now() - start,
        };
      },
    };
  }

  throw new Error(`Unknown LLM_PROVIDER: ${provider}`);
}
