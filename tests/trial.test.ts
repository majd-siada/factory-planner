import { describe, expect, it, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { nextDateOnWeekday } from "@/lib/dates";
import { planFromUpload, RegisterInvalidError, UploadError } from "@/lib/trial";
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
    expect(run.result!.problems.filter((p) => p.kind !== "count_differs")).toEqual([]);
    expect(run.result!.lookaheadDays).toBe(1);
    expect(run.result!.totalCartons).toBeGreaterThan(0);
    expect(run.sourceLabel).toBe("orders.xlsx");
  });

  it("plans a chosen weekday and look-ahead", async () => {
    const run = await planFromUpload(xlsx(), "2026-12-24", "0", SUNDAY);
    expect(run.planDate).toBe("2026-12-24");
    expect(run.result!.lookaheadDays).toBe(0);
  });

  it("a chosen date wins over the weekday (for testing old files)", async () => {
    const run = await planFromUpload(xlsx(), "2026-12-15", null, SUNDAY);
    expect(run.planDate).toBe("2026-12-15");
    expect(run.result!.problems.filter((p) => p.kind !== "count_differs")).toEqual([]); // week 51 ("651") exists in the sample
  });

  it("the date is the day: blank = tomorrow, a date that is not on the calendar is an error", async () => {
    expect((await planFromUpload(xlsx(), "", null, SUNDAY)).planDate).toBe("2026-12-21");
    expect((await planFromUpload(xlsx(), null, null, SUNDAY)).planDate).toBe("2026-12-21");
    expect((await planFromUpload(xlsx(), " 2026-12-23 ", null, SUNDAY)).planDate).toBe("2026-12-23");
    for (const bad of ["nonsense", "2026-02-30", "23/12/2026", "2026-13-01"]) {
      await expect(planFromUpload(xlsx(), bad, null, SUNDAY)).rejects.toEqual(new UploadError("invalid_date"));
    }
  });


  it("uses the register sent from the browser, and the orders basis when chosen", async () => {
    const first = (await planFromUpload(xlsx(), null, null, SUNDAY)).result!.lines.flatMap((l) => l.items)[0];
    const register = JSON.stringify({ [first.id]: { line: 4, allergen: "Sesam", brand: "Test" } });
    const run = await planFromUpload(xlsx(), null, null, SUNDAY, register, "orders");
    const item = run.result!.lines[3].items.find((i) => i.id === first.id)!;
    expect(item.info).toMatchObject({ line: 4, allergen: "Sesam", brand: "Test" });
    expect(item.quantity).toBe(item.orders);
    expect(run.result!.quantityBasis).toBe("orders");
    // Broken JSON is ignored, not an error.
    expect((await planFromUpload(xlsx(), null, null, SUNDAY, "{oops")).result!.problems.filter((p) => p.kind !== "count_differs")).toEqual([]);
  });

  it("plans Saturday and Sunday too", async () => {
    const sunday = await planFromUpload(xlsx(), "2026-12-27", null, SUNDAY);
    expect(sunday.planDate).toBe("2026-12-27");
    expect(sunday.result!.problems.filter((p) => p.kind !== "count_differs")).toEqual([]);
    expect((await planFromUpload(xlsx(), "2026-12-26", null, SUNDAY)).planDate).toBe("2026-12-26");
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

describe("planFromUpload: register, groups and day facts", () => {
  it("adds date, weekday, sheet, register check and production groups", async () => {
    const run = await planFromUpload(xlsx(), "2026-12-24", null, SUNDAY);
    const r = run.result!;
    expect(r.date).toBe("2026-12-24");
    expect(r.weekday).toBe(4);
    expect(r.sheet).toEqual({ name: "652", found: true });
    expect(r.registerCheck!.unknown.length).toBeGreaterThan(0); // empty register: every product is unknown
    expect(r.registerCheck!.unknown[0].registerRowLink).toMatch(/^\/register#row-\d+$/);
    expect(r.groups!.map((g) => g.line)).toEqual([1, 2]);
    // hummus defaults: <=200 g Small, >=275 g Medium/Large -> one of them is chosen on line 1
    expect(["Small", "Medium/Large"]).toContain(r.groups![0].chosen);
  });

  it("applies a group override from the planner", async () => {
    const auto = (await planFromUpload(xlsx(), "2026-12-24", null, SUNDAY)).result!;
    const other = auto.groups![0].chosen === "Small" ? "Medium/Large" : "Small";
    const run = await planFromUpload(xlsx(), "2026-12-24", null, SUNDAY, null, null, { 1: other });
    expect(run.result!.groups![0]).toMatchObject({ chosen: other, overridden: true });
    const manual = [...auto.needsManualAdd!, ...auto.lines.flatMap((l) => l.items)].filter((i) => i.info.line === 1 && i.info.group === other && !i.info.flexible);
    expect(run.result!.lines[0].items.filter((i) => i.info.group === other).map((i) => i.id).sort()).toEqual(manual.map((i) => i.id).sort());
  });

  it("reports a missing sheet with found:false", async () => {
    const run = await planFromUpload(xlsx(), "2027-03-02", null, SUNDAY);
    expect(run.result!.sheet?.found).toBe(false);
    expect(run.result!.date).toBe("2027-03-02");
  });

  it("re-validates the register the browser sends: invalid cells give RegisterInvalidError, nothing is planned", async () => {
    const register = JSON.stringify({ "100101": { line: 1, reserve: -3 }, "abc": { line: 1 }, "100102": { group: "S".repeat(80) } });
    const err = await planFromUpload(xlsx(), null, null, SUNDAY, register).catch((e) => e);
    expect(err).toBeInstanceOf(RegisterInvalidError);
    expect(err.errors).toHaveLength(2); // "abc" is fine: article numbers on the sheet may have letters
    expect(err.errors).toEqual(expect.arrayContaining([
      { id: "100101", field: "reserve", code: "negative" }, { id: "100102", field: "group", code: "invalid" },
    ]));
    const bad = await planFromUpload(xlsx(), null, null, SUNDAY, JSON.stringify({ "bad id!": { line: 1 } })).catch((e) => e);
    expect(bad.errors).toEqual([{ id: "bad id!", field: "id", code: "invalid" }]);
    // a legacy register (no names, only line etc.) still works
    const ok = await planFromUpload(xlsx(), null, null, SUNDAY, JSON.stringify({ "100101": { line: 1, allergen: "Sesam" } }));
    expect(ok.result!.registerCheck!.unknown.map((u) => u.id)).not.toContain("100101");
  });
});

describe("POST /api/trial/plan: date-first", () => {
  it("answers 400 invalid_date for a bad date and ignores a legacy weekday field", async () => {
    process.env.TRIAL_MODE = "1";
    try {
      const { POST } = await import("@/app/api/trial/plan/route");
      const post = (fields: Record<string, string>) => {
        const form = new FormData();
        form.set("file", xlsx());
        for (const [k, v] of Object.entries(fields)) form.set(k, v);
        return POST(new Request("http://x/api/trial/plan", { method: "POST", body: form }));
      };
      const bad = await post({ date: "2026-02-30" });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ error: "invalid_date" });
      const ok = await post({ date: "2026-12-23", weekday: "5" }); // weekday is ignored
      const body = (await ok.json()) as { date: string; weekday: number; sheet: { name: string; found: boolean } };
      expect(body).toMatchObject({ date: "2026-12-23", weekday: 3, sheet: { name: "652", found: true } });
    } finally {
      delete process.env.TRIAL_MODE;
    }
  });
});

describe("plan date range", () => {
  it("accepts only years 2000-2100", async () => {
    for (const bad of ["0000-01-01", "1999-12-31", "2101-01-01", "9999-12-31"]) {
      await expect(planFromUpload(xlsx(), bad, null, SUNDAY)).rejects.toEqual(new UploadError("invalid_date"));
    }
    expect((await planFromUpload(xlsx(), "2000-01-01", null, SUNDAY)).planDate).toBe("2000-01-01");
  });
});

describe("planFromUpload: columnMap", () => {
  it("validates the map (SettingsInvalidError with path/code) and plans with a valid one", async () => {
    const bad = await planFromUpload(xlsx(), "2026-12-22", null, SUNDAY, null, null, {}, null, JSON.stringify({ id: 999 })).catch((e) => e);
    expect(bad.errors).toEqual([{ path: "columnMap.id", code: "range" }]);
    const worse = await planFromUpload(xlsx(), "2026-12-22", null, SUNDAY, null, null, {}, null, "{oops").catch((e) => e);
    expect(worse.errors).toEqual([{ path: "columnMap", code: "invalid" }]);
    const ok = await planFromUpload(xlsx(), "2026-12-22", null, SUNDAY, null, null, {}, null, JSON.stringify({ id: "Artikelnr", name: "Artikel", stock: "Inv. Jeeves" }));
    expect(ok.result!.problems.filter((p) => p.kind !== "count_differs")).toEqual([]);
    expect(ok.result!.products.length).toBeGreaterThan(5);
  });
});
