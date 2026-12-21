import { redirect } from "next/navigation";
import { saveRegisterAction } from "../actions";
import { getRegister, latestPlanRun } from "@/lib/db";
import { t, trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { RegisterForm } from "../register-editor";

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  if (isTrialMode()) redirect("/"); // the trial keeps its register in the browser
  const lang = await getLang();
  const tr = t(lang);
  const register = getRegister();
  // Products from the latest file read, plus any saved earlier that are not in today's sheet.
  // Products are keyed by article number; names come from the latest file read.
  const fromFile = latestPlanRun()?.result?.products ?? [];
  const names = new Map(fromFile.map((p) => [p.id, p.name]));
  const products = [...new Set([...fromFile.map((p) => p.id), ...Object.keys(register)])].map((id) => ({ id, name: names.get(id) ?? id }));

  return (
    <>
      <h1>{tr.navProducts}</h1>
      <p className="muted">{tr.productsIntro}</p>
      {saved && <p className="alert ok" role="status">{tr.savedAndReplanned}</p>}
      {error && <p className="alert error" role="alert">{tr.importFailed}</p>}
      {products.length === 0 ? (
        <p>{tr.productsEmpty}</p>
      ) : (
        <RegisterForm products={products} initial={register} tr={trialLabels(lang)} action={saveRegisterAction} />
      )}
    </>
  );
}
