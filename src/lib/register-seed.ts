// Seeding a register row from a product on the order sheet. Pure, so the server and the trial (browser) seed identically.
// The sheet's own names are never validated and never flagged.
import { specFromName } from "./products";
import type { RegisterRow } from "./register-types";

/** "Sevan Hummus Original 275gx6" -> "Sevan Hummus Original" (the spec token removed). */
export function stripSpec(sheetName: string): string {
  const spec = specFromName(sheetName);
  if (!spec) return sheetName.trim();
  // every character may be followed by spaces ("150 gX6"), x is either case, a decimal comma may be a dot
  const pattern = [...spec].map((c) => (/x/i.test(c) ? "[xX]" : c === "." || c === "," ? "[.,]" : c.replace(/[^\w]/g, "\\$&"))).join("\\s*");
  return sheetName.replace(new RegExp(pattern, "i"), "").replace(/\s+/g, " ").trim();
}

/**
 * A new register row for a sheet product: name = the sheet name without the spec, spec set from it.
 * If digits still remain in the name, the sheet name is kept as `name` and also stored in the display-only `sheetName`.
 */
export function seedRowFromSheet(id: string, sheetName: string): RegisterRow {
  const spec = specFromName(sheetName);
  const stripped = stripSpec(sheetName);
  const row: RegisterRow = { id, name: stripped };
  if (spec) row.spec = spec;
  if (/\d/.test(stripped) || stripped === "") {
    row.name = sheetName.trim();
    row.sheetName = sheetName.trim();
  }
  return row;
}
