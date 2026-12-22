import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/settings/validate/route";

const post = (body: unknown, type = "application/json") => POST(new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": type }, body: JSON.stringify(body) }));

describe("POST /api/settings/validate", () => {
  it("200 with the cleaned settings (defaults filled in)", async () => {
    const r = await post({ settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 18 } } } } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { settings: { capacity: { lines: Record<string, { shifts: number; palletsPerShift: number | null }> } } };
    expect(body.settings.capacity.lines[1]).toMatchObject({ shifts: 2, palletsPerShift: 18 });
    expect(body.settings.capacity.lines[2]).toMatchObject({ shifts: 2, palletsPerShift: null });
  });
  it("422 with every error and its path", async () => {
    const r = await post({ settings: { capacity: { lines: { 1: { shifts: 5, palletsPerShift: -1 } } }, adjustments: [{ id: "", scope: {}, mode: "x", value: "y", from: "z", to: "z" }] } });
    expect(r.status).toBe(422);
    const { errors } = (await r.json()) as { errors: { path: string; code: string }[] };
    expect(errors).toEqual(expect.arrayContaining([{ path: "capacity.lines.1.shifts", code: "invalid" }, { path: "capacity.lines.1.palletsPerShift", code: "negative" }, { path: "adjustments.0.id", code: "required" }, { path: "adjustments.0.mode", code: "invalid" }]));
  });
  it("415 without a JSON content type, 413 for a huge body, 200 defaults for no settings", async () => {
    expect((await post({ settings: {} }, "text/plain")).status).toBe(415);
    expect((await post({ settings: {}, pad: "x".repeat(1_100_000) })).status).toBe(413);
    expect((await post({})).status).toBe(200);
  });
});
