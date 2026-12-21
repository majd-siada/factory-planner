import type { Metadata } from "next";
import Link from "next/link";
import { Bebas_Neue, Nunito } from "next/font/google";
import "./globals.css";
import { setLanguage } from "./actions";
import { t, LANGS } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";

export const metadata: Metadata = { title: "Sevan Produktionsplan" };

// Free look-alikes of Sevan's brand fonts (DukeFill for headings, Museo Sans Rounded
// for text). Next.js downloads them at build time and serves them from the app itself.
const heading = Bebas_Neue({ weight: "400", subsets: ["latin"], variable: "--font-heading" });
const body = Nunito({ subsets: ["latin"], variable: "--font-body" });

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  const tr = t(lang);
  return (
    <html lang={lang} className={`${heading.variable} ${body.variable}`}>
      <body>
        <header className="brandbar">
          <Link href="/" className="logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/sevan-logo.png" alt="Sevan" width={105} height={50} />
            <span>{tr.appName}</span>
          </Link>
          <form action={setLanguage} className="lang">
            {LANGS.map((l) => (
              <button key={l} name="lang" value={l} aria-pressed={l === lang} className={l === lang ? "active" : ""}>
                {l === "sv" ? "Svenska" : "English"}
              </button>
            ))}
          </form>
        </header>
        <div className="navbar">
          <nav aria-label="Main">
            <Link href="/">{tr.navPlan}</Link>
            {!isTrialMode() && <Link href="/dashboard">{tr.navDashboard}</Link>}
            {!isTrialMode() && (
              <>
                <Link href="/products">{tr.navProducts}</Link>
                <Link href="/settings">{tr.navSettings}</Link>
              </>
            )}
          </nav>
        </div>
        <main>{children}</main>
      </body>
    </html>
  );
}
