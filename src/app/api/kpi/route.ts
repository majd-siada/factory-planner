// PPIC KPIs from the order workbook. Stateless: nothing is stored; settings and register come with the request.
//   POST (multipart: file, from, to, line?, lang?, settings?, register?)  -> any mode (trial upload)
//   GET  ?from&to&line&lang                                               -> normal mode: the configured order source, the stored register
import { getRegister } from "@/lib/db";
import { isSameOriginRequest, readFormData } from "@/lib/http";
import { computeKpis } from "@/lib/kpi";
import { parseKpiQuery } from "@/lib/kpi-request";
import { isTrialMode } from "@/lib/mode";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { getOrderSource, parseWorkbook } from "@/lib/order-source";
import { buildKpiResponse, RegisterInvalidError, RequestError, SettingsInvalidError } from "@/lib/plan-engine";
import { sanitizeSettings } from "@/lib/settings-validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const q = parseKpiQuery((k) => url.searchParams.get(k));
  if (!q.ok) return Response.json({ error: q.error }, { status: 400 });
  try {
    const workbook = await getOrderSource().read();
    return Response.json(computeKpis(workbook.sheets, getRegister(), sanitizeSettings(undefined).settings, q.query, q.lang));
  } catch (err) {
    console.error("[kpi] failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "cross_site" }, { status: 403 });
  const read = await readFormData(request, MAX_UPLOAD_BYTES + 1_000_000); // the file plus the JSON fields; capped while reading
  if (!read.ok) return read.response;
  const form = read.form;
  const q = parseKpiQuery((k) => (typeof form.get(k) === "string" ? String(form.get(k)) : null));
  if (!q.ok) return Response.json({ error: q.error }, { status: 400 });
  const file = form.get("file");
  // No file in normal mode = the configured order source; in the trial a file is required.
  const useSource = !(file instanceof File) && !isTrialMode();
  if (!useSource) {
    if (!(file instanceof File) || file.size === 0) return Response.json({ error: "no_file" }, { status: 400 });
    if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "too_large" }, { status: 400 });
    if (!file.name.toLowerCase().endsWith(".xlsx")) return Response.json({ error: "not_xlsx" }, { status: 400 });
  }

  const json = (key: string): { ok: true; value: unknown } | { ok: false } => {
    const raw = form.get(key);
    if (typeof raw !== "string" || raw === "") return { ok: true, value: undefined };
    if (raw.length > 1_000_000) return { ok: false }; // settings / register JSON are small; a huge string is refused
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false };
    }
  };
  const settingsIn = json("settings");
  const registerIn = json("register");
  if (!settingsIn.ok) return Response.json({ errors: [{ path: "", code: "invalid" }] }, { status: 422 });
  if (!registerIn.ok) return Response.json({ errors: [{ id: "", field: "id", code: "invalid" }] }, { status: 422 });

  let sheets;
  try {
    sheets = useSource ? (await getOrderSource().read()).sheets : await parseWorkbook(Buffer.from(await (file as File).arrayBuffer()));
  } catch {
    return Response.json({ error: "unreadable" }, { status: useSource ? 500 : 400 });
  }
  // No register in the request: normal mode uses the stored register. Everything else is the shared engine (the browser calls it directly).
  const register = registerIn.value === undefined || registerIn.value === null ? (useSource ? getRegister() : {}) : registerIn.value;
  try {
    return Response.json(buildKpiResponse({ sheets, settings: settingsIn.value, register, from: q.query.fromDate, to: q.query.toDate, line: q.query.line, lang: q.lang }));
  } catch (err) {
    if (err instanceof SettingsInvalidError || err instanceof RegisterInvalidError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof RequestError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
