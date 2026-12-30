/**
 * The moment "last 24 hours" and "last 7 days" count from. Normally now. While the project is paused
 * (FROZEN_AT in wrangler.toml) it is the end of the last run, so the site keeps showing its last edition
 * instead of slowly becoming empty. Rate limits, caches and the pipeline always use the real clock.
 */
export function frozenAt(env: { FROZEN_AT?: string }): string | null {
  const t = Date.parse(env.FROZEN_AT ?? "");
  return Number.isFinite(t) && t < Date.now() ? new Date(t).toISOString() : null;
}

export function newsNow(env: { FROZEN_AT?: string }): number {
  const frozen = frozenAt(env);
  return frozen ? Date.parse(frozen) : Date.now();
}
