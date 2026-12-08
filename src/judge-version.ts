/** Kept apart from judge.ts so the eval scripts (Node) can import it without the Worker types. */
export const JUDGE_VERSION = "judge-v1";
/** Different family from the writer (Gemma 4), so the judge does not share its blind spots. */
export const DEFAULT_JUDGE_MODEL = "@cf/qwen/qwen3-30b-a3b-fp8";
