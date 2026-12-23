import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AppShell } from "./components/AppShell";
import { t } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";

export const metadata: Metadata = { title: "Factory Planner" };

const body = Inter({ subsets: ["latin"], variable: "--font-body" });

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  const tr = t(lang);
  const trial = isTrialMode();
  return (
    <html lang={lang} className={body.variable}>
      <body>
        <AppShell
          lang={lang}
          trial={trial}
          labels={{
            appName: tr.shellName, subtitle: tr.shellSubtitle, workspace: tr.shellWorkspace, preferences: tr.shellPreferences, skip: tr.shellSkip, exportPdf: tr.shellExportPdf,
            navOverview: tr.navOverview, navWorkbook: tr.navWorkbook, navLines: tr.navLines, navCapacity: tr.navCapacity, navOutlook: tr.navOutlook, navPrintout: tr.navPrintout,
            navRegister: tr.navRegister, navDashboard: tr.navDashboard, navSettings: tr.navSettings,
            workspaceCard: tr.shellWorkspaceCard, workspaceMode: trial ? tr.shellModeTrial : tr.shellModeLive, language: tr.language,
            progress: { reading: tr.bpReading, learning: tr.lhProgress, outlook: tr.bpOutlook, planning: tr.bpPlanning, kpi: tr.bpKpi, pdf: tr.bpPdf },
          }}
        >
          {children}
        </AppShell>
      </body>
    </html>
  );
}
