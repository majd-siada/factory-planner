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
    expect((await post({ settings: null })).status).toBe(200); // an explicit null is the defaults
  });
});

describe("POST /api/settings/validate: a corrupted import is an error, not the defaults", () => {
  it("400 for invalid JSON, 422 for a missing settings key", async () => {
    const bad = await POST(new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_json" });
    for (const body of [{}, { other: 1 }]) {
      const r = await post(body);
      expect(r.status).toBe(422);
      expect(await r.json()).toEqual({ errors: [{ path: "settings", code: "required" }] });
    }
    expect((await POST(new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": "application/json" }, body: "[1]" }))).status).toBe(400);
  });
});

describe("request body caps stop a chunked body early", () => {
  it("readJsonBody cuts a streamed body off at the cap without buffering it all", async () => {
    const { readJsonBody } = await import("@/lib/http");
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(100_000).fill(32));
        if (pulled > 200) controller.close();
      },
    });
    const req = new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit);
    const r = await readJsonBody(req, 1_000_000);
    expect(r.ok).toBe(false);
    expect(pulled).toBeLessThan(20); // stopped after ~1 MB, not 20 MB
  });
  it("readFormData reads a multipart body without content-length and refuses an oversized one", async () => {
    const { readFormData } = await import("@/lib/http");
    const form = new FormData();
    form.set("a", "b");
    const small = await readFormData(new Request("http://x/", { method: "POST", body: form }), 10_000);
    expect(small.ok && small.form.get("a")).toBe("b");
    const big = new FormData();
    big.set("a", "x".repeat(20_000));
    const refused = await readFormData(new Request("http://x/", { method: "POST", body: big }), 10_000);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.response.status).toBe(413);
  });
});
