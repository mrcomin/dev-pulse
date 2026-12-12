/** Kept apart from judge.ts so the eval scripts (Node) can import it without the Worker types. */
export const JUDGE_VERSION = "judge-v2"; // v2: the title counts as source (false alarm on j07)
/**
 * Different family from the writer (Gemma 4, Google), so the judge does not share its blind spots.
 * gpt-oss-20b (OpenAI): ~14 neurons per brief. Qwen3 30B was the first choice, but Workers AI
 * already refuses it (planned deprecation) — the judge's own smoke test caught that.
 */
export const DEFAULT_JUDGE_MODEL = "@cf/openai/gpt-oss-20b";
