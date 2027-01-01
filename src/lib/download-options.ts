import type { TemplateBuildOptions } from "./xlsx/templates";

export const MAX_CUSTOMIZATION_BYTES = 4096;
const BODY_TIMEOUT_MS = 2_000;
const optionKeys = new Set([
  "companyName", "month", "year", "annualEntitlement", "reviewPeriod",
  "taxYear", "thrYear", "holidayDate",
]);

export class DownloadInputError extends Error {
  constructor(readonly status: 400 | 408 | 413 | 415, message: string) {
    super(message);
  }
}

function invalidInput() {
  return new DownloadInputError(400, "Invalid customization.");
}

function tooLarge() {
  return new DownloadInputError(413, "Customization is too large.");
}

/** Read no more than the byte limit, even without a Content-Length header. */
async function readBoundedJson(request: Request): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new DownloadInputError(415, "Use application/json.");
  }
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) throw invalidInput();
    if (Number(length) > MAX_CUSTOMIZATION_BYTES) throw tooLarge();
  }

  if (!request.body) throw invalidInput();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_CUSTOMIZATION_BYTES);
  let used = 0;
  let complete = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DownloadInputError(408, "Customization timed out.")), BODY_TIMEOUT_MS);
    });
    while (true) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) {
        complete = true;
        break;
      }
      if (value.byteLength > MAX_CUSTOMIZATION_BYTES - used) throw tooLarge();
      bytes.set(value, used);
      used += value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used)));
  } catch (error) {
    if (error instanceof DownloadInputError) throw error;
    // Parsing/stream errors can contain submitted content. Do not log or return them.
    throw invalidInput();
  } finally {
    clearTimeout(timer);
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Neutralize spreadsheet formula injection prefixes. */
function sanitizeCell(value: string): string {
  const trimmed = value.trim();
  if (/^[=+\-@\t\r]/.test(trimmed) || trimmed.startsWith("cmd|")) {
    return "'" + trimmed;
  }
  return trimmed;
}

/** Only known scalar options reach the workbook builder; preserve prior bounds/defaults. */
export async function readDownloadOptions(request: Request, customized: boolean): Promise<TemplateBuildOptions> {
  // Do not accept legacy query customization, including requests that use both URL and body.
  // A server-side rejection cannot remove a URL already recorded by an upstream log.
  if (new URL(request.url).search) {
    throw new DownloadInputError(400, "Send customization in a POST JSON body, not the URL.");
  }
  if (!customized) return {};

  const raw = await readBoundedJson(request);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput();
  const params = raw as Record<string, unknown>;
  for (const [key, value] of Object.entries(params)) {
    if (!optionKeys.has(key) || (typeof value !== "string" && typeof value !== "number") ||
        (typeof value === "number" && !Number.isFinite(value))) throw invalidInput();
  }

  const parseNumber = (key: string, min: number, max: number) => {
    const value = params[key];
    if (value === undefined || value === "") return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return undefined;
    return Math.floor(Math.min(max, Math.max(min, parsed)));
  };
  const sanitize = (key: string, maxLen: number): string | undefined => {
    const value = params[key];
    if (value === undefined || value === "") return undefined;
    return sanitizeCell(String(value).slice(0, maxLen));
  };
  const month = typeof params.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)
    ? params.month : undefined;

  return {
    companyName: sanitize("companyName", 100),
    month,
    year: parseNumber("year", 1900, 3000),
    annualEntitlement: parseNumber("annualEntitlement", 0, 365),
    reviewPeriod: sanitize("reviewPeriod", 50),
    taxYear: parseNumber("taxYear", 1900, 3000),
    thrYear: parseNumber("thrYear", 1900, 3000),
    holidayDate: sanitize("holidayDate", 20),
  };
}
