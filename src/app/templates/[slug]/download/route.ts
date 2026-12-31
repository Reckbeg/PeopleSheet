import { NextResponse } from "next/server";
import { getTemplate } from "@/lib/templates";
import { createDownloadRateLimiter, downloadClientKey } from "@/lib/download-rate-limit";
import { buildTemplateWorkbook, type TemplateBuildOptions } from "@/lib/xlsx/templates";

export const runtime = "nodejs";
export const maxDuration = 20;

const downloadRateLimiter = createDownloadRateLimiter();
const BUILD_TIMEOUT_MS = 15_000;
const MAX_ACTIVE_BUILDS = 4;
let activeBuilds = 0;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Workbook generation timed out")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Neutralize spreadsheet formula injection prefixes */
function sanitizeCell(value: string): string {
  const trimmed = value.trim();
  if (/^[=+\-@\t\r]/.test(trimmed) || trimmed.startsWith("cmd|")) {
    return "'" + trimmed;
  }
  return trimmed;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const rateLimit = downloadRateLimiter.check(downloadClientKey(request.headers, process.env.VERCEL === "1"));
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfter),
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const { slug } = await params;
  const template = getTemplate(slug);

  if (!template) {
    return NextResponse.json({ error: "Template not found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }

  const searchParams = new URL(request.url).searchParams;
  const parseNumber = (value: string | null, min?: number, max?: number) => {
    if (!value) return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return undefined;
    if (min !== undefined && parsed < min) return min;
    if (max !== undefined && parsed > max) return max;
    return Math.floor(parsed);
  };

  const sanitize = (value: string | null, maxLen: number): string | undefined => {
    if (!value) return undefined;
    return sanitizeCell(value.slice(0, maxLen));
  };

  const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

  const options: TemplateBuildOptions = {
    companyName: sanitize(searchParams.get("companyName"), 100),
    month: monthPattern.test(searchParams.get("month") || "") ? searchParams.get("month")! : undefined,
    year: parseNumber(searchParams.get("year"), 1900, 3000),
    annualEntitlement: parseNumber(searchParams.get("annualEntitlement"), 0, 365),
    reviewPeriod: sanitize(searchParams.get("reviewPeriod"), 50),
    taxYear: parseNumber(searchParams.get("taxYear"), 1900, 3000),
    thrYear: parseNumber(searchParams.get("thrYear"), 1900, 3000),
    holidayDate: sanitize(searchParams.get("holidayDate"), 20),
  };

  if (activeBuilds >= MAX_ACTIVE_BUILDS) {
    return NextResponse.json(
      { error: "Template generation is busy. Please try again." },
      { status: 503, headers: { "Retry-After": "1", "Cache-Control": "private, no-store" } },
    );
  }

  activeBuilds++;
  // A timed-out generation may still be running. Retain its slot until the
  // actual build settles rather than allowing more expensive work to pile up.
  const build = Promise.resolve()
    .then(() => buildTemplateWorkbook(template.slug, options))
    .finally(() => { activeBuilds--; });

  try {
    const { buffer, fileName } = await withTimeout(build, BUILD_TIMEOUT_MS);

    // Sanitize filename for Content-Disposition
    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const encodedFileName = encodeURIComponent(safeFileName);

    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeFileName}"; filename*=UTF-8''${encodedFileName}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to generate template workbook", {
      slug,
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return NextResponse.json(
      { error: "Failed to generate template. Please try again." },
      {
        status: 503,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  }
}
