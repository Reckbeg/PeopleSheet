import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { templates } from "@/lib/templates";
import { MAX_CUSTOMIZATION_BYTES } from "@/lib/download-options";
import { GET, POST } from "./route";

const origin = "https://peoplesheet.biz.id";
const marker = "PT Sintetis QA 8362";
let client = 0;
const context = (slug: string) => ({ params: Promise.resolve({ slug }) });

function request(slug: string, init?: RequestInit, query = "") {
  const headers = new Headers(init?.headers);
  headers.set("x-vercel-forwarded-for", `192.0.2.${++client}`);
  return new Request(`${origin}/templates/${slug}/download${query}`, { ...init, headers });
}

function post(slug: string, values: unknown, query = "") {
  return request(slug, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
  }, query);
}

async function loadWorkbookFromResponse(response: Response) {
  const workbook = new ExcelJS.Workbook();
  const body = await response.arrayBuffer();
  await workbook.xlsx.load(body as Parameters<typeof workbook.xlsx.load>[0]);
  return workbook;
}

describe("template download route", () => {
  beforeEach(() => vi.stubEnv("VERCEL", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("returns 404 for unknown template slug", async () => {
    expect((await GET(request("unknown"), context("unknown"))).status).toBe(404);
  });

  it("sanitizes risky spreadsheet cell input from POST", async () => {
    const slug = "attendance-tracker";
    const response = await POST(post(slug, { companyName: "=SUM(1,1)" }), context(slug));
    expect(response.status).toBe(200);
    const workbook = await loadWorkbookFromResponse(response);
    expect(workbook.getWorksheet("Setup")?.getCell("B6").value).toBe("'=SUM(1,1)");
  });

  it("clamps out-of-range year to accepted bounds", async () => {
    const slug = "leave-tracker";
    const response = await POST(post(slug, { year: 1800 }), context(slug));
    expect(response.status).toBe(200);
    const workbook = await loadWorkbookFromResponse(response);
    expect(workbook.getWorksheet("Setup")?.getCell("B12").value).toBe(1900);
  });

  it.each(templates.map(t => [t.slug, t.fileName, t.sheets] as const))(
    "returns both default and customized %s workbooks without changing the filename or sheets",
    async (slug, filename, sheets) => {
      for (const [response, expectedCompany] of [
        [await GET(request(slug), context(slug)), "PT Contoh Indonesia"],
        [await POST(post(slug, { companyName: marker, month: "2026-06", year: 2026,
          annualEntitlement: 18, reviewPeriod: "H2 QA", taxYear: 2026, thrYear: 2026,
          holidayDate: "2026-06-01" }), context(slug)), marker],
      ] as const) {
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(response.headers.get("content-disposition")).toContain(`filename="${filename}"`);
        expect(response.headers.get("content-disposition")).not.toContain(marker);
        const workbook = await loadWorkbookFromResponse(response);
        expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([...sheets]);
        expect(workbook.getWorksheet("Setup")?.getCell("B6").value).toBe(expectedCompany);
      }
    },
  );

  it("rejects old query customization without echoing values", async () => {
    const slug = "attendance-tracker";
    for (const response of [
      await GET(request(slug, undefined, `?companyName=${encodeURIComponent(marker)}`), context(slug)),
      await POST(post(slug, { companyName: marker }, "?month=2027-01"), context(slug)),
    ]) {
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).not.toContain(marker);
    }
  });

  it.each([
    ["{", 400], ["null", 400], ["[]", 400], ['{"companyName":{"private":"injected"}}', 400],
    ['{"unknown":"injected"}', 400], ['{"year":1e400}', 400], ['{"__proto__":{"key":"injected"}}', 400],
    [JSON.stringify({ companyName: "X".repeat(MAX_CUSTOMIZATION_BYTES) }), 413],
  ])("rejects invalid/oversized customization without echoing payload", async (body, status) => {
    const slug = "attendance-tracker";
    const response = await POST(request(slug, { method: "POST", headers: {"Content-Type":"application/json"}, body }), context(slug));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("injected");
  });

  it("rejects non-JSON and oversized declared lengths", async () => {
    const slug = "attendance-tracker";
    const nonJson = await POST(request(slug, { method: "POST", body: marker }), context(slug));
    expect(nonJson.status).toBe(415);
    const oversized = await POST(request(slug, { method: "POST", headers: {
      "Content-Type": "application/json", "Content-Length": String(MAX_CUSTOMIZATION_BYTES + 1),
    }, body: "{}" }), context(slug));
    expect(oversized.status).toBe(413);
    expect(nonJson.headers.get("cache-control")).toBe("private, no-store");
    expect(oversized.headers.get("cache-control")).toBe("private, no-store");
  });

  it("accepts empty JSON options for the default workbook", async () => {
    const slug = "attendance-tracker";
    const response = await POST(post(slug, {}), context(slug));
    expect(response.status).toBe(200);
    expect((await loadWorkbookFromResponse(response)).getWorksheet("Setup")?.getCell("B6").value).toBe("PT Contoh Indonesia");
  });
});
