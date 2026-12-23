/** Best-effort sliding-window limit per instance; Google Cloud quotas remain the hard limit. */
export function createRateLimit(maxPerWindow: number, windowMs = 60_000) {
  const hits = new Map<string, number[]>();
  return (request: Request) => {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= maxPerWindow) return true;
    recent.push(now);
    if (hits.size > 1000) hits.delete(hits.keys().next().value!);
    hits.set(ip, recent);
    return false;
  };
}
