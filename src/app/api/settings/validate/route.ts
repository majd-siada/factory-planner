import { isJsonRequest, readJsonBody } from "@/lib/http";
import { sanitizeSettings } from "@/lib/settings-validation";

export const dynamic = "force-dynamic";

/** Stateless: POST { settings } -> 200 { settings } (cleaned) | 422 { errors: [{ path, code }] }. Nothing is stored (settings live in the browser). Works in trial mode too. */
export async function POST(request: Request) {
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  // A corrupted import (not JSON, or no `settings` key) must not look like valid defaults and overwrite saved settings.
  if (parsed.body === null || typeof parsed.body !== "object" || Array.isArray(parsed.body)) return Response.json({ error: "invalid_json" }, { status: 400 });
  const body = parsed.body as { settings?: unknown };
  if (!("settings" in body)) return Response.json({ errors: [{ path: "settings", code: "required" }] }, { status: 422 });
  const { settings, errors } = sanitizeSettings(body.settings);
  if (errors.length > 0) return Response.json({ errors }, { status: 422 });
  return Response.json({ settings });
}
