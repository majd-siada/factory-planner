// Seeding a register row from a product on the order sheet. Pure, so the server and the trial (browser) seed identically.
import { specFromName } from "./products";
import type { RegisterRow } from "./register-types";

/** A new register row for a sheet product: the FULL sheet name as the name, and the spec (if the name has one) as a default. */
export function seedRowFromSheet(id: string, sheetName: string): RegisterRow {
  const name = sheetName.trim();
  const spec = specFromName(name);
  return spec ? { id, name, spec } : { id, name };
}
