export interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
}

export const RATE_LIMIT_MAX_BUCKETS = 10_000;
export const RATE_LIMIT_SWEEP_INTERVAL_MS = 60_000;
const CAPACITY_SWEEP_COOLDOWN_MS = 1_000;

interface WindowEntry {
  timestamps: number[];
  expiresAt: number;
}

const buckets = new Map<string, WindowEntry>();
let lastSweepAt: number | null = null;

function sweepExpiredBuckets(now: number): void {
  for (const [bucketKey, entry] of buckets) {
    if (entry.expiresAt <= now) {
      buckets.delete(bucketKey);
    }
  }
  lastSweepAt = now;
}

/** Parse env like `10/60000` → max requests per windowMs. */
export function parseRateLimitEnv(
  envValue: string | undefined,
  fallback: RateLimitConfig
): RateLimitConfig {
  if (!envValue) return fallback;
  const match = envValue.trim().match(/^(\d+)\/(\d+)$/);
  if (!match) return fallback;
  const maxRequests = Number(match[1]);
  const windowMs = Number(match[2]);
  if (!Number.isFinite(maxRequests) || !Number.isFinite(windowMs)) {
    return fallback;
  }
  if (maxRequests < 1 || windowMs < 1) return fallback;
  return { maxRequests, windowMs };
}

export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
  now = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  if (lastSweepAt === null) {
    lastSweepAt = now;
  } else if (now - lastSweepAt >= RATE_LIMIT_SWEEP_INTERVAL_MS) {
    sweepExpiredBuckets(now);
  }

  let entry = buckets.get(key);
  if (entry) {
    // Refresh Map insertion order (LRU) so active keys are not evicted before idle ones
    buckets.delete(key);
    buckets.set(key, entry);
  } else {
    if (buckets.size >= RATE_LIMIT_MAX_BUCKETS) {
      if (lastSweepAt === null || now - lastSweepAt >= CAPACITY_SWEEP_COOLDOWN_MS) {
        sweepExpiredBuckets(now);
      }
      while (buckets.size >= RATE_LIMIT_MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }
    entry = { timestamps: [], expiresAt: now + config.windowMs };
    buckets.set(key, entry);
  }

  const cutoff = now - config.windowMs;
  entry.timestamps = entry.timestamps.filter((timestamp) => timestamp > cutoff);

  if (entry.timestamps.length >= config.maxRequests) {
    const oldest = entry.timestamps[0]!;
    const latest = entry.timestamps[entry.timestamps.length - 1]!;
    entry.expiresAt = latest + config.windowMs;
    const retryAfterMs = Math.max(0, oldest + config.windowMs - now);
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  entry.timestamps.push(now);
  entry.expiresAt = now + config.windowMs;
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimitBucketsForTests(): void {
  buckets.clear();
  lastSweepAt = null;
}

export function getRateLimitBucketCountForTests(): number {
  return buckets.size;
}

export const RATE_LIMIT_DEFAULTS = {
  import: { maxRequests: 3, windowMs: 10 * 60 * 1000 },
  export: { maxRequests: 10, windowMs: 60 * 1000 },
  facets: { maxRequests: 60, windowMs: 60 * 1000 },
  lookup: { maxRequests: 5000, windowMs: 60 * 1000 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMIT_DEFAULTS;

export function resolveRateLimitConfig(bucket: RateLimitBucket): RateLimitConfig {
  const envKeys: Record<RateLimitBucket, string> = {
    import: "RATE_LIMIT_IMPORT",
    export: "RATE_LIMIT_EXPORT",
    facets: "RATE_LIMIT_FACETS",
    lookup: "RATE_LIMIT_LOOKUP",
  };
  return parseRateLimitEnv(process.env[envKeys[bucket]], RATE_LIMIT_DEFAULTS[bucket]);
}
