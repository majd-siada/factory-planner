import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { setLanguage } from "./actions";
import { t, LANGS } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";

export const metadata: Metadata = { title: "Produktionsplan" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  const tr = t(lang);
  return (
    <html lang={lang}>
      <body>
        <header className="topbar">
          <span className="brand">{tr.appName}</span>
          <nav aria-label="Main">
            <Link href="/">{tr.navPlan}</Link>
            {!isTrialMode() && (
              <>
                <Link href="/products">{tr.navProducts}</Link>
                <Link href="/settings">{tr.navSettings}</Link>
              </>
            )}
          </nav>
          <form action={setLanguage} className="lang">
            {LANGS.map((l) => (
              <button key={l} name="lang" value={l} aria-pressed={l === lang} className={l === lang ? "active" : ""}>
                {l === "sv" ? "Svenska" : "English"}
              </button>
            ))}
          </form>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
