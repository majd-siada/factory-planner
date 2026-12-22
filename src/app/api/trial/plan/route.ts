// Trial mode only: POST an Excel file, get the plan back as JSON or PDF.
import { isSameOriginRequest, readFormData } from "@/lib/http";
import { isLang } from "@/lib/i18n";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { isTrialMode } from "@/lib/mode";
import { planPdf } from "@/lib/pdf";
import type { GroupOverrides } from "@/lib/register-types";
import { pdfResponse } from "@/lib/pdf-response";
import { planResponseBody } from "@/lib/plan-response";
import { planFromUpload, RegisterInvalidError, SettingsInvalidError, UploadError } from "@/lib/trial";

export const dynamic = "force-dynamic";

/** groupOverride1 / groupOverride2: the group the planner picked for line 1 / 2 (empty = automatic). */
function groupOverridesFrom(form: FormData): GroupOverrides {
  const pick = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" && v.trim() !== "" && v.length <= 60 ? v.trim() : undefined;
  };
  return { ...(pick("groupOverride1") ? { 1: pick("groupOverride1") } : {}), ...(pick("groupOverride2") ? { 2: pick("groupOverride2") } : {}) };
}

export async function POST(request: Request) {
  if (!isTrialMode()) return new Response("Not found", { status: 404 });

  if (!isSameOriginRequest(request)) return Response.json({ error: "cross_site" }, { status: 403 });
  const read = await readFormData(request, MAX_UPLOAD_BYTES + 1_000_000); // the file plus the JSON fields; capped while reading
  if (!read.ok) return read.response;
  const form = read.form;
  const langParam = form.get("lang");
  const lang = isLang(langParam) ? langParam : "sv";
  const file = form.get("file");

  let run;
  try {
    run = await planFromUpload(file instanceof File ? file : null, String(form.get("date") ?? ""), String(form.get("lookahead") ?? ""), new Date(), String(form.get("register") ?? ""), String(form.get("basis") ?? ""), groupOverridesFrom(form), typeof form.get("settings") === "string" ? String(form.get("settings")) : null, typeof form.get("columnMap") === "string" ? String(form.get("columnMap")) : null);
  } catch (err) {
    if (err instanceof SettingsInvalidError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof RegisterInvalidError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    console.error("[trial] plan failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }

  if (form.get("format") === "pdf" || new URL(request.url).searchParams.get("format") === "pdf") return pdfResponse(await planPdf(run, lang), run.planDate);
  return Response.json(planResponseBody(run, lang));
}
