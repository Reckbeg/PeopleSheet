import { describe, expect, it } from "vitest";
import { createDownloadRateLimiter, downloadClientKey } from "./download-rate-limit";

const headers = (values: Record<string, string> = {}) => new Headers(values);

describe("download client key", () => {
  it("does not trust spoofable request headers off Vercel", () => {
    expect(downloadClientKey(headers({ "x-forwarded-for": "192.0.2.1", "x-vercel-forwarded-for": "192.0.2.2", "x-real-ip": "192.0.2.3" }), false)).toBe("unknown");
  });

  it("uses the verified platform header rather than a competing header", () => {
    expect(downloadClientKey(headers({ "x-vercel-forwarded-for": "192.0.2.1", "x-forwarded-for": "192.0.2.2" }), true)).toBe("192.0.2.1");
    expect(downloadClientKey(headers({ "x-forwarded-for": "192.0.2.2" }), true)).toBe("192.0.2.2");
  });

  it.each(["bad", "192.0.2.1, 192.0.2.2", "fe80::1%eth0", "192.0.2.1:80", "x".repeat(4096)])("collapses invalid or ambiguous input to one bounded bucket", (ip) => {
    expect(downloadClientKey(headers({ "x-vercel-forwarded-for": ip, "x-forwarded-for": "192.0.2.3" }), true)).toBe("unknown");
  });

  it("uses consistent keys for equivalent IPv6 and mapped IPv4", () => {
    expect(downloadClientKey(headers({ "x-vercel-forwarded-for": "2001:DB8:0:0::1" }), true)).toBe("2001:db8::1");
    expect(downloadClientKey(headers({ "x-vercel-forwarded-for": "::ffff:192.0.2.1" }), true)).toBe("192.0.2.1");
  });
});

describe("bounded download rate limiter", () => {
  function setup(overrides: { maxClients?: number; maxRequestsPerClient?: number; maxRequestsPerInstance?: number } = {}) {
    let now = 0;
    const limiter = createDownloadRateLimiter({
      windowMs: 60_000,
      maxClients: 4,
      maxRequestsPerClient: 2,
      maxRequestsPerInstance: 8,
      ...overrides,
      now: () => now,
    });
    return { limiter, advance: (ms: number) => { now += ms; } };
  }

  it("blocks only after the per-client quota and returns remaining seconds", () => {
    const { limiter, advance } = setup();
    expect(limiter.check("192.0.2.1").allowed).toBe(true);
    advance(10_001);
    expect(limiter.check("192.0.2.1").allowed).toBe(true);
    expect(limiter.check("192.0.2.1")).toEqual({ allowed: false, retryAfter: 50 });
    expect(limiter.check("192.0.2.2").allowed).toBe(true);
    advance(49_999);
    expect(limiter.check("192.0.2.1").allowed).toBe(true);
  });

  it("evicts expired entries globally without revisiting keys", () => {
    const { limiter, advance } = setup({ maxClients: 2 });
    expect(limiter.check("192.0.2.1").allowed).toBe(true);
    advance(1_000);
    expect(limiter.check("192.0.2.2").allowed).toBe(true);
    advance(59_000);
    expect(limiter.check("192.0.2.3").allowed).toBe(true);
    expect(limiter.activeClients).toBe(2);
    advance(60_000);
    expect(limiter.check("192.0.2.4").allowed).toBe(true);
    expect(limiter.activeClients).toBe(1);
  });

  it("never evicts active keys to admit unlimited new identities", () => {
    const { limiter, advance } = setup({ maxClients: 2 });
    limiter.check("192.0.2.1");
    limiter.check("192.0.2.1");
    limiter.check("192.0.2.2");
    for (let i = 0; i < 500; i++) {
      expect(limiter.check(`2001:db8::${i}`).allowed).toBe(false);
    }
    expect(limiter.activeClients).toBe(2);
    expect(limiter.check("192.0.2.1").allowed).toBe(false);
    expect(limiter.check("192.0.2.2").allowed).toBe(true);
    advance(60_000);
    expect(limiter.check("192.0.2.3").allowed).toBe(true);
  });

  it("bounds total admitted work even when clients rotate", () => {
    const { limiter, advance } = setup({ maxRequestsPerInstance: 3, maxClients: 10 });
    for (let i = 0; i < 3; i++) expect(limiter.check(`192.0.2.${i}`).allowed).toBe(true);
    expect(limiter.check("192.0.2.5")).toEqual({ allowed: false, retryAfter: 60 });
    expect(limiter.activeClients).toBe(3);
    advance(60_000);
    expect(limiter.check("192.0.2.5").allowed).toBe(true);
  });
});
