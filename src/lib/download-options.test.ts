import { describe, expect, it, vi } from "vitest";
import { MAX_CUSTOMIZATION_BYTES, readDownloadOptions } from "./download-options";

const url = "https://example.invalid/templates/attendance-tracker/download";

function streamed(body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

describe("bounded customization parser", () => {
  it("rejects actual bytes beyond limit regardless of declared length", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_CUSTOMIZATION_BYTES));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    const req = streamed(body, { "Content-Length": "1" });
    await expect(readDownloadOptions(req, true)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects malformed UTF-8", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.from([0x7b, 0xff, 0x7d]));
        controller.close();
      },
    });
    await expect(readDownloadOptions(streamed(body), true)).rejects.toMatchObject({ status: 400 });
  });

  it("stops a stalled body after the short absolute deadline", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const pending = readDownloadOptions(streamed(new ReadableStream({ cancel })), true);
      const assertion = expect(pending).rejects.toMatchObject({ status: 408 });
      await vi.advanceTimersByTimeAsync(2_000);
      await assertion;
      expect(cancel).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles fragmented UTF-8 and preserves sanitization and field limits", async () => {
    const payload = new TextEncoder().encode(JSON.stringify({
      companyName: "  =SUM(1,1) é", reviewPeriod: "R".repeat(60),
      month: "2026-13", year: 1800, annualEntitlement: 999, holidayDate: "x".repeat(30),
    }));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of payload) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    await expect(readDownloadOptions(streamed(body), true)).resolves.toMatchObject({
      companyName: "'=SUM(1,1) é", reviewPeriod: "R".repeat(50),
      month: undefined, year: 1900, annualEntitlement: 365, holidayDate: "x".repeat(20),
    });
  });
});
