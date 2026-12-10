/**
 * Workers AI prices in neurons per million tokens [input, output]
 * (developers.cloudflare.com/workers-ai/platform/pricing). Free tier: 10,000 neurons a day;
 * $0.011 per 1,000 neurons after that.
 */
export const PRICING: Record<string, [number, number]> = {
  "@cf/google/gemma-4-26b-a4b-it": [9091, 27273],
  "@cf/mistralai/mistral-small-3.1-24b-instruct": [31876, 50488],
  "@cf/qwen/qwen3-30b-a3b-fp8": [4625, 30475], // planned deprecation: Workers AI already refuses it
  "@cf/meta/llama-4-scout-17b-16e-instruct": [24545, 77273],
  "@cf/openai/gpt-oss-20b": [18182, 27273],
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": [26668, 204805],
  "@cf/ibm-granite/granite-4.0-h-micro": [1542, 10158],
  "@cf/meta/llama-3.1-8b-instruct-fp8-fast": [4119, 34868],
};

export const FREE_NEURONS_PER_DAY = 10_000;
export const USD_PER_1K_NEURONS = 0.011;

export function neurons(model: string, tokens: { input: number; output: number }): number | null {
  const p = PRICING[model];
  return p ? (tokens.input * p[0] + tokens.output * p[1]) / 1_000_000 : null;
}
