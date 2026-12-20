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
  it("defaults to the next working day and picks lines from product names", async () => {
    const run = await planFromUpload(xlsx(), null, SUNDAY);
    expect(run.planDate).toBe("2026-12-21");
    expect(run.result!.problems).toEqual([]);
    expect(run.result!.totalCartons).toBe(435); // same as the database version
    expect(run.sourceLabel).toBe("orders.xlsx");
  });

  it("plans a chosen weekday", async () => {
    const run = await planFromUpload(xlsx(), "4", SUNDAY);
    expect(run.planDate).toBe("2026-12-24");
    // "Hummus Pesto" matches "hummus", so it gets line 1 automatically in the trial
    expect(run.result!.lines[0].items.map((i) => i.product)).toContain("Hummus Pesto 250 g");
  });

  it("plans Friday to Sunday too; a missing sheet is reported", async () => {
    const sunday = await planFromUpload(xlsx(), "0", SUNDAY);
    expect(sunday.planDate).toBe("2026-12-27");
    expect(sunday.result!.problems).toEqual([{ kind: "sheet_missing", sheet: "söndag" }]);
    expect((await planFromUpload(xlsx(), "5", SUNDAY)).planDate).toBe("2026-12-25");
  });

  it.each([
    ["no file", null, "no_file"],
    ["wrong type", xlsx(sample, "orders.csv"), "not_xlsx"],
    ["garbage", xlsx(Buffer.from("not a spreadsheet")), "unreadable"],
  ])("rejects %s", async (_label, file, code) => {
    await expect(planFromUpload(file as File | null, null, SUNDAY)).rejects.toEqual(new UploadError(code));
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
