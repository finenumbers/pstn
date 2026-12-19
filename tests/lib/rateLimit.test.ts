import { describe, expect, it, beforeEach } from "vitest";
import {
  checkRateLimit,
  getRateLimitBucketCountForTests,
  parseRateLimitEnv,
  RATE_LIMIT_MAX_BUCKETS,
  RATE_LIMIT_SWEEP_INTERVAL_MS,
  resetRateLimitBucketsForTests,
} from "@/lib/api/rateLimit";

describe("parseRateLimitEnv", () => {
  it("parses max/windowMs", () => {
    expect(parseRateLimitEnv("10/60000", { maxRequests: 1, windowMs: 1000 })).toEqual({
      maxRequests: 10,
      windowMs: 60000,
    });
  });

  it("falls back on invalid value", () => {
    const fallback = { maxRequests: 3, windowMs: 1000 };
    expect(parseRateLimitEnv("bad", fallback)).toEqual(fallback);
    expect(parseRateLimitEnv(undefined, fallback)).toEqual(fallback);
  });
});

describe("checkRateLimit", () => {
  beforeEach(() => {
    resetRateLimitBucketsForTests();
  });

  it("allows requests within limit", () => {
    const config = { maxRequests: 2, windowMs: 60_000 };
    expect(checkRateLimit("k", config, 1000).allowed).toBe(true);
    expect(checkRateLimit("k", config, 2000).allowed).toBe(true);
    expect(checkRateLimit("k", config, 3000).allowed).toBe(false);
  });

  it("resets window after expiry", () => {
    const config = { maxRequests: 1, windowMs: 10_000 };
    expect(checkRateLimit("k", config, 1000).allowed).toBe(true);
    expect(checkRateLimit("k", config, 2000).allowed).toBe(false);
    expect(checkRateLimit("k", config, 12_000).allowed).toBe(true);
  });

  it("returns retryAfterSec when blocked", () => {
    const config = { maxRequests: 1, windowMs: 10_000 };
    checkRateLimit("k", config, 1000);
    const blocked = checkRateLimit("k", config, 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("sweeps expired keys after the sweep interval while keeping active keys", () => {
    const shortWindow = { maxRequests: 2, windowMs: 10_000 };
    const longWindow = { maxRequests: 2, windowMs: 120_000 };
    const t0 = 1_000_000;

    checkRateLimit("expired-1", shortWindow, t0);
    checkRateLimit("expired-2", shortWindow, t0 + 1_000);
    checkRateLimit("active-key", longWindow, t0 + 2_000);
    expect(getRateLimitBucketCountForTests()).toBe(3);

    // Before sweep interval elapses, expired entries are not swept yet
    checkRateLimit("active-key", longWindow, t0 + 20_000);
    expect(getRateLimitBucketCountForTests()).toBe(3);

    // Once sweep interval passes, expired keys are removed and active key keeps its count
    const tSweep = t0 + RATE_LIMIT_SWEEP_INTERVAL_MS + 1;
    expect(checkRateLimit("fresh-key", shortWindow, tSweep).allowed).toBe(true);
    expect(getRateLimitBucketCountForTests()).toBe(2); // active-key + fresh-key

    // active-key already made 2 requests within 120_000 ms, so 3rd must still be blocked
    expect(checkRateLimit("active-key", longWindow, tSweep + 1).allowed).toBe(false);
  });

  it("caps bucket map size at RATE_LIMIT_MAX_BUCKETS without dropping active keys", () => {
    const config = { maxRequests: 2, windowMs: 60_000 };
    const t0 = 2_000_000;

    // Seed an active key first, then flood with unique keys
    expect(checkRateLimit("hot-key", config, t0).allowed).toBe(true);

    for (let i = 0; i < RATE_LIMIT_MAX_BUCKETS + 25; i++) {
      // Refresh hot-key midway so it stays recently active
      if (i === Math.floor(RATE_LIMIT_MAX_BUCKETS / 2)) {
        expect(checkRateLimit("hot-key", config, t0 + i).allowed).toBe(true);
      }
      expect(checkRateLimit(`ip-${i}`, config, t0 + i).allowed).toBe(true);
    }

    expect(getRateLimitBucketCountForTests()).toBeLessThanOrEqual(RATE_LIMIT_MAX_BUCKETS);
    // hot-key already consumed 2/2 requests in this window and must remain tracked & blocked
    expect(
      checkRateLimit("hot-key", config, t0 + RATE_LIMIT_MAX_BUCKETS + 30).allowed
    ).toBe(false);
  });

  it("prefers sweeping expired entries before evicting live entries at capacity", () => {
    const shortWindow = { maxRequests: 2, windowMs: 1_000 };
    const longWindow = { maxRequests: 1, windowMs: 60_000 };
    const t0 = 3_000_000;

    for (let i = 0; i < RATE_LIMIT_MAX_BUCKETS - 1; i++) {
      checkRateLimit(`short-${i}`, shortWindow, t0);
    }
    expect(checkRateLimit("live-key", longWindow, t0).allowed).toBe(true);
    expect(getRateLimitBucketCountForTests()).toBe(RATE_LIMIT_MAX_BUCKETS);

    // 5 seconds later (< sweep interval), all short-* keys are expired, live-key is still valid
    const t1 = t0 + 5_000;
    expect(checkRateLimit("new-key", longWindow, t1).allowed).toBe(true);
    expect(getRateLimitBucketCountForTests()).toBe(2); // live-key + new-key
    expect(checkRateLimit("live-key", longWindow, t1 + 1).allowed).toBe(false);
  });
});
