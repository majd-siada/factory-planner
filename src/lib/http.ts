// Small request helpers shared by the API routes (no database imports, so the stateless routes work in trial mode too).

/** Only JSON bodies are accepted. A cross-site HTML form cannot send application/json without a CORS preflight,
 *  so this keeps another website from posting to these routes with the browser's cached login. */
export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

/** Reads a JSON request body, at most `max` bytes (413 above that). A body that is not valid JSON gives `null`. */
export async function readJsonBody(request: Request, max = 1_000_000): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: Response.json({ error: "too_large" }, { status: 413 }) });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) return tooLarge();
  const text = await request.text();
  if (text.length > max) return tooLarge();
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: true, body: null };
  }
}

