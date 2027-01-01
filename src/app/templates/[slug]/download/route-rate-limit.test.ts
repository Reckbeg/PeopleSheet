import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { build } = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock("@/lib/xlsx/templates", () => ({ buildTemplateWorkbook: build }));

const slug = "attendance-tracker";
const params = (name = slug) => ({ params: Promise.resolve({ slug: name }) });
const request = (ip: string) => new Request(`https://example.invalid/templates/${slug}/download`, {
  headers: { "x-vercel-forwarded-for": ip, "x-forwarded-for": ip },
});
const syntheticWorkbook = { buffer: Buffer.from("synthetic"), fileName: "synthetic.xlsx" };

async function waitForBuildCount(count: number) {
  for (let i = 0; i < 20 && build.mock.calls.length < count; i++) await Promise.resolve();
  expect(build).toHaveBeenCalledTimes(count);
}

describe("download limiter integration", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VERCEL", "1");
    build.mockReset();
    build.mockResolvedValue(syntheticWorkbook);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("admits the first twenty requests and limits before workbook generation", async () => {
    const { GET } = await import("./route");
    for (let i = 0; i < 20; i++) expect((await GET(request("192.0.2.1"), params())).status).toBe(200);
    const blocked = await GET(request("192.0.2.1"), params());
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("private, no-store");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(blocked.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    expect(build).toHaveBeenCalledTimes(20);
    expect((await GET(request("192.0.2.2"), params())).status).toBe(200);
  });

  it("shares the same request quota for GET, POST and malformed bodies", async () => {
    const { GET, POST } = await import("./route");
    const post = (body = "{}") => new Request(`https://example.invalid/templates/${slug}/download`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-vercel-forwarded-for": "192.0.2.1" },
      body,
    });
    for (let i = 0; i < 9; i++) {
      expect((await GET(request("192.0.2.1"), params())).status).toBe(200);
      expect((await POST(post(), params())).status).toBe(200);
    }
    expect((await POST(post("{"), params())).status).toBe(400);
    expect((await GET(request("192.0.2.1"), params())).status).toBe(200);
    expect((await POST(post(), params())).status).toBe(429);
    expect(build).toHaveBeenCalledTimes(19);
  });

  it("does not log or return submitted values when workbook generation fails", async () => {
    const { POST } = await import("./route");
    const synthetic = "PRIVATE_SYNTHETIC_NAME_XYZ";
    build.mockRejectedValue(new Error(synthetic));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await POST(new Request(`https://example.invalid/templates/${slug}/download`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-vercel-forwarded-for": "192.0.2.1" },
      body: JSON.stringify({ companyName: synthetic }),
    }), params());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(synthetic);
    expect(JSON.stringify(log.mock.calls)).not.toContain(synthetic);
  });

  it("rotating forged client IPs off Vercel does not bypass the limit", async () => {
    vi.stubEnv("VERCEL", "");
    const { GET } = await import("./route");
    for (let i = 0; i < 20; i++) expect((await GET(request(`192.0.2.${i}`), params())).status).toBe(200);
    expect((await GET(request("192.0.2.99"), params())).status).toBe(429);
    expect(build).toHaveBeenCalledTimes(20);
  });

  it("refuses additional generation while all four slots are busy", async () => {
    const resolvers: Array<(value: typeof syntheticWorkbook) => void> = [];
    build.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    const { GET } = await import("./route");
    const pending = Array.from({ length: 4 }, (_, i) => GET(request(`192.0.2.${i}`), params()));
    await waitForBuildCount(4);
    const busy = await GET(request("192.0.2.99"), params());
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("1");
    expect(busy.headers.get("cache-control")).toBe("private, no-store");
    resolvers.forEach((resolve) => resolve(syntheticWorkbook));
    expect((await Promise.all(pending)).map((r) => r.status)).toEqual([200, 200, 200, 200]);
    build.mockResolvedValue(syntheticWorkbook);
    expect((await GET(request("192.0.2.99"), params())).status).toBe(200);
  });

  it("does not release an active build slot just because the request times out", async () => {
    const resolvers: Array<(value: typeof syntheticWorkbook) => void> = [];
    build.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    const { GET } = await import("./route");
    const pending = Array.from({ length: 4 }, (_, i) => GET(request(`192.0.2.${i}`), params()));
    await waitForBuildCount(4);
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await Promise.all(pending)).map((r) => r.status)).toEqual([503, 503, 503, 503]);
    expect((await GET(request("192.0.2.99"), params())).status).toBe(503);
    expect(build).toHaveBeenCalledTimes(4);
    resolvers.forEach((resolve) => resolve(syntheticWorkbook));
    await Promise.resolve();
    await Promise.resolve();
    build.mockResolvedValue(syntheticWorkbook);
    expect((await GET(request("192.0.2.99"), params())).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});
