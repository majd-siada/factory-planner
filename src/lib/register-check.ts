// Upload check: compare the products on the order sheet with the register. A warning only:
// it never blocks the plan. Pure.
import { suggestLine, type ProductRef } from "./planning";
import type { Register } from "./products";
import { own } from "./products";
import { GROUP_LINES, REQUIRED_FIELDS, registerRowLink, type RegisterCheck } from "./register-types";

export function compareRegister(products: ProductRef[], register: Register): RegisterCheck {
  const unknown: RegisterCheck["unknown"] = [];
  const incomplete: RegisterCheck["incomplete"] = [];
  for (const p of products) {
    const info = own(register, p.id);
    if (!info) {
      unknown.push({ id: p.id, name: p.name, registerRowLink: registerRowLink(p.id) });
      continue;
    }
    const missing: string[] = REQUIRED_FIELDS.filter((f) => info[f] === undefined || info[f] === "");
    // The group only matters on lines 1 and 2 (the line may still be unset: then the name suggests it).
    const line = info.line ?? suggestLine(p.name);
    if (line !== undefined && (GROUP_LINES as readonly number[]).includes(line) && !info.flexible && !info.group) missing.push("group");
    if (missing.length > 0) incomplete.push({ id: p.id, name: p.name, missing, registerRowLink: registerRowLink(p.id) });
  }
  return { unknown, incomplete };
}
