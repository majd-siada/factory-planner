// Small request helpers shared by the API routes (no database imports, so the stateless routes work in trial mode too).

/** Only JSON bodies are accepted. A cross-site HTML form cannot send application/json without a CORS preflight,
 *  so this keeps another website from posting to these routes with the browser's cached login. */
export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

/**
 * Browser requests from ANOTHER site are refused (multipart forms can be posted cross-site without a preflight).
 * Uses Sec-Fetch-Site when the browser sends it, else the Origin header against the request's own host; requests
 * with neither (scripts, server-to-server, tests) are allowed: only a browser can be tricked into a cross-site post.
 */
export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Reads the body as text, stopping as soon as it passes `max` bytes (null). */
export async function readLimitedText(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Reads the body as bytes, stopping as soon as it passes `max` (null). */
async function readLimitedBytes(request: Request, max: number): Promise<Buffer | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Multipart routes: the declared length is checked first; a body without one (chunked, HTTP/2) is read with a hard cap and then parsed. 413 above the cap. */
export async function readFormData(request: Request, max: number): Promise<{ ok: true; form: FormData } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: Response.json({ error: "too_large" }, { status: 413 }) });
  if (Number(request.headers.get("content-length") ?? 0) > max) return tooLarge();
  const bytes = await readLimitedBytes(request, max);
  if (bytes === null) return tooLarge();
  try {
    const form = await new Request(request.url, { method: "POST", headers: request.headers, body: new Uint8Array(bytes) }).formData();
    return { ok: true, form };
  } catch {
    return { ok: false, response: Response.json({ error: "no_file" }, { status: 400 }) };
  }
}

/** Reads a JSON request body, at most `max` bytes (413 above that). A body that is not valid JSON gives `null`. */
export async function readJsonBody(request: Request, max = 1_000_000): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: Response.json({ error: "too_large" }, { status: 413 }) });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) return tooLarge();
  const text = await readLimitedText(request, max); // chunked bodies are cut off at the cap, never buffered whole
  if (text === null) return tooLarge();
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: true, body: null };
  }
}

