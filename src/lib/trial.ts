// Trial mode: build a plan straight from an uploaded Excel file. Nothing is saved.
// The server-side path of the shared engine (src/lib/plan-engine.ts): parse the upload, then call the same functions the browser calls.
import { isValidDate } from "./dates";
import type { PlanRun } from "./plan-run-types";
import { parseWorkbook } from "./order-source";
import { computePlanRun, RegisterInvalidError, RequestError, SettingsInvalidError } from "./plan-engine";
import type { GroupOverrides } from "./register-types";
import { MAX_UPLOAD_BYTES } from "./limits";

export { MAX_UPLOAD_BYTES, RegisterInvalidError, SettingsInvalidError };
/** Upload problems (no_file, too_large, not_xlsx, unreadable, invalid_date): the same class the engine refuses with. */
export { RequestError as UploadError };

export async function planFromUpload(
  file: File | null,
  dateParam: string | null,
  lookaheadParam: string | null = null,
  now = new Date(),
  registerJson: string | null = null,
  basisParam: string | null = null,
  groupOverrides: GroupOverrides = {},
  settingsJson: string | null = null,
  columnMapJson: string | null = null,
): Promise<PlanRun> {
  if (!file || file.size === 0) throw new RequestError("no_file");
  if (file.size > MAX_UPLOAD_BYTES) throw new RequestError("too_large");
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new RequestError("not_xlsx");
  const wanted = dateParam?.trim() ?? "";
  if (wanted !== "" && !isValidDate(wanted)) throw new RequestError("invalid_date"); // before the (slow) parse; the engine checks it too

  let sheets;
  try {
    sheets = await parseWorkbook(Buffer.from(await file.arrayBuffer()));
  } catch {
    throw new RequestError("unreadable");
  }
  const parse = (json: string | null, onError: () => never): unknown => {
    try {
      return json ? JSON.parse(json) : undefined;
    } catch {
      return onError();
    }
  };
  // The register comes as JSON text; broken JSON counts as "no register" (as before).
  const register = parse(registerJson, () => ({}) as never) ?? {};
  const settings = parse(settingsJson, () => {
    throw new SettingsInvalidError([{ path: "", code: "invalid" }]);
  });
  const columnMap = parse(columnMapJson, () => {
    throw new SettingsInvalidError([{ path: "columnMap", code: "invalid" }]);
  });
  return computePlanRun({ sheets, settings, register, date: dateParam, lookahead: lookaheadParam, basis: basisParam, groupOverride1: groupOverrides[1], groupOverride2: groupOverrides[2], columnMap, now, sourceLabel: file.name });
}
