"use client";
// Normal mode: every valid cell is saved on the server as soon as it is left.
import type { TrialLabels } from "@/lib/i18n";
import type { RegisterError, RegisterRow } from "@/lib/register-types";
import { RegisterEditor, type Persist, type PersistAdd } from "./register-editor";

export function ServerRegister({ rows, tr }: { rows: RegisterRow[]; tr: TrialLabels }) {
  const persist: Persist = async (id, field, value) => {
    const res = await fetch(`/api/register/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field, value }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { errors?: RegisterError[] } | null;
    return body?.errors?.length ? body.errors : [{ id, field, code: "invalid" }];
  };
  const persistAdd: PersistAdd = async (all) => {
    const res = await fetch("/api/register", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: all }) });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { errors?: RegisterError[] } | null;
    return body?.errors?.length ? body.errors : [{ id: "", field: "id", code: "invalid" }];
  };
  return <RegisterEditor initialRows={rows} tr={tr} persist={persist} persistAdd={persistAdd} />;
}
