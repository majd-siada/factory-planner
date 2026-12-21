import { describe, expect, it, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { nextDateOnWeekday } from "@/lib/dates";
import { planFromUpload, UploadError } from "@/lib/trial";
import { proxy } from "@/proxy";

const sample = readFileSync(path.join(import.meta.dirname, "..", "data", "sample-orders.xlsx"));
const xlsx = (bytes: Buffer = sample, name = "orders.xlsx") => new File([new Uint8Array(bytes)], name);
const SUNDAY = new Date("2026-12-20T10:00:00Z");

describe("nextDateOnWeekday", () => {
  it("finds the coming weekday, never today", () => {
    expect(nextDateOnWeekday("2026-12-20", 1)).toBe("2026-12-21"); // Sun -> Mon
    expect(nextDateOnWeekday("2026-12-21", 1)).toBe("2026-12-28"); // Mon -> next Mon
    expect(nextDateOnWeekday("2026-12-21", 4)).toBe("2026-12-24");
  });
});

describe("planFromUpload (trial)", () => {
  it("defaults to tomorrow, 1 day look-ahead, and picks lines from product names", async () => {
    const run = await planFromUpload(xlsx(), null, null, SUNDAY);
    expect(run.planDate).toBe("2026-12-21");
    expect(run.result!.problems).toEqual([]);
    expect(run.result!.lookaheadDays).toBe(1);
    expect(run.result!.totalCartons).toBeGreaterThan(0);
    expect(run.sourceLabel).toBe("orders.xlsx");
  });

  it("plans a chosen weekday and look-ahead", async () => {
    const run = await planFromUpload(xlsx(), "4", "0", SUNDAY);
    expect(run.planDate).toBe("2026-12-24");
    expect(run.result!.lookaheadDays).toBe(0);
  });

  it("a chosen date wins over the weekday (for testing old files)", async () => {
    const run = await planFromUpload(xlsx(), "4", null, SUNDAY, "2026-12-15");
    expect(run.planDate).toBe("2026-12-15");
    expect(run.result!.problems).toEqual([]); // week 51 ("651") exists in the sample
    expect((await planFromUpload(xlsx(), null, null, SUNDAY, "nonsense")).planDate).toBe("2026-12-21");
  });

  it("uses the register sent from the browser, and the orders basis when chosen", async () => {
    const first = (await planFromUpload(xlsx(), null, null, SUNDAY)).result!.lines.flatMap((l) => l.items)[0];
    const register = JSON.stringify({ [first.id]: { line: 4, allergen: "Sesam", brand: "Test" }, "bad id!": { line: 1 } });
    const run = await planFromUpload(xlsx(), null, null, SUNDAY, null, register, "orders");
    const item = run.result!.lines[3].items.find((i) => i.id === first.id)!;
    expect(item.info).toMatchObject({ line: 4, allergen: "Sesam", brand: "Test" });
    expect(item.quantity).toBe(item.orders);
    expect(run.result!.quantityBasis).toBe("orders");
    // Broken JSON is ignored, not an error.
    expect((await planFromUpload(xlsx(), null, null, SUNDAY, null, "{oops", null)).result!.problems).toEqual([]);
  });

  it("plans Saturday and Sunday too", async () => {
    const sunday = await planFromUpload(xlsx(), "0", null, SUNDAY);
    expect(sunday.planDate).toBe("2026-12-27");
    expect(sunday.result!.problems).toEqual([]);
    expect((await planFromUpload(xlsx(), "6", null, SUNDAY)).planDate).toBe("2026-12-26");
  });

  it.each([
    ["no file", null, "no_file"],
    ["wrong type", xlsx(sample, "orders.csv"), "not_xlsx"],
    ["garbage", xlsx(Buffer.from("not a spreadsheet")), "unreadable"],
  ])("rejects %s", async (_label, file, code) => {
    await expect(planFromUpload(file as File | null, null, null, SUNDAY)).rejects.toEqual(new UploadError(code));
  });
});

describe("site password (proxy)", () => {
  afterEach(() => delete process.env.SITE_PASSWORD);
  const req = (auth?: string) => new NextRequest("http://localhost/", { headers: auth ? { authorization: auth } : {} });
  const basic = (pw: string) => "Basic " + Buffer.from(`anyone:${pw}`).toString("base64");

  it("is open when no password is set", () => {
    expect(proxy(req()).status).toBe(200);
  });
  it("asks for the password when set", () => {
    process.env.SITE_PASSWORD = "hummus";
    const res = proxy(req());
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("Basic");
    expect(proxy(req(basic("wrong"))).status).toBe(401);
    expect(proxy(req(basic("hummus"))).status).toBe(200);
  });
});
