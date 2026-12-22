/**
 * Rate-limiting helpers shared by the public endpoints.
 */

/** Expands an IPv6 address to its 8 groups; null when it isn't one. */
function ipv6Groups(ip: string): string[] | null {
  const [head = "", tail, extra] = ip.toLowerCase().split("%")[0]!.split("::");
  if (extra !== undefined) return null;
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => g.replace(/^0+(?=.)/, "")) : null;
}

/**
 * The network a request comes from: the IPv4 address, or the /64 prefix of an IPv6 address.
 * One home or server usually owns a whole /64, so counting full IPv6 addresses would give a
 * single visitor billions of identities.
 */
export function networkKey(ip: string | null | undefined): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1]!;
  const groups = ipv6Groups(ip);
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : ip;
}

export const clientNetwork = (req: Request) => networkKey(req.headers.get("cf-connecting-ip"));

/**
 * Per-minute burst limit with the Workers Rate Limiting binding: no database access, and the key is never
 * stored by us. It is approximate: measured on a preview, it stopped part of a parallel burst (20 at a time)
 * and none of 150 requests sent one after the other. Treat it as a brake, never as the only control. Without the binding (tests, other hosts), or if it fails, the request goes on: the daily
 * limits kept in D1 still apply.
 */
export async function withinBurst(limiter: RateLimit | undefined, req: Request): Promise<boolean> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key: clientNetwork(req) })).success;
  } catch {
    return true;
  }
}
