// The app frame: dark sidebar (logo tile, grouped icon navigation, workspace card),
// a top bar (breadcrumb, language, the one primary action) and the light content area.
import Link from "next/link";
import { setLanguage } from "../actions";
import type { Lang } from "@/lib/i18n";
import { ProgressStatus } from "./ProgressStatus";
import { LangSelect } from "./LangSelect";
import { Breadcrumb } from "./Breadcrumb";
import { IconCalendar, IconCapacity, IconDownload, IconKpi, IconLines, IconOverview, IconPrint, IconRegister, IconSettings, IconWorkbook } from "./icons";
import { Nav, type NavGroup } from "./Nav";

export interface ShellLabels {
  appName: string; subtitle: string; workspace: string; preferences: string; skip: string; exportPdf: string;
  navOverview: string; navWorkbook: string; navLines: string; navCapacity: string; navOutlook: string; navPrintout: string; navRegister: string; navDashboard: string; navSettings: string;
  workspaceCard: string; workspaceMode: string; language: string;
  progress: { reading: string; learning: string; outlook: string; planning: string; kpi: string; pdf: string };
}

export function AppShell({ lang, labels: l, trial, children }: { lang: Lang; labels: ShellLabels; trial: boolean; children: React.ReactNode }) {
  const groups: NavGroup[] = [
    {
      label: l.workspace,
      items: [
        { href: "/", label: l.navOverview, icon: <IconOverview /> },
        { href: "/workbook", label: l.navWorkbook, icon: <IconWorkbook /> },
        { href: "/lines", label: l.navLines, icon: <IconLines /> },
        { href: "/capacity", label: l.navCapacity, icon: <IconCapacity /> },
        { href: "/outlook", label: l.navOutlook, icon: <IconCalendar /> },
        { href: "/printout", label: l.navPrintout, icon: <IconPrint /> },
        { href: "/register", label: l.navRegister, icon: <IconRegister /> },
        { href: "/dashboard", label: l.navDashboard, icon: <IconKpi /> },
      ],
    },
    ...(trial ? [] : [{ label: l.preferences, items: [{ href: "/settings", label: l.navSettings, icon: <IconSettings /> }] }]),
  ];
  return (
    <div className="app-shell">
      <a href="#content" className="skip-link">{l.skip}</a>
      <aside className="sidebar" aria-label={l.appName}>
        <Link href="/" className="brand">
          <span className="logo-tile" aria-hidden="true">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/sevan-logo.png" alt="" width={28} height={28} /></span>
          <span className="brand-text">
            <span className="brand-name">{l.appName}</span>
            <span className="brand-sub">{l.subtitle}</span>
          </span>
        </Link>
        <Nav groups={groups} />
        <div className="workspace-card">
          <p className="workspace-title">{l.workspaceCard}</p>
          <p className="workspace-mode">{l.workspaceMode}</p>
        </div>
      </aside>
      <div className="content-col">
        <header className="topbar">
          <Breadcrumb rootLabel={l.workspace} groups={groups} />
          <div className="topbar-actions">
            <LangSelect lang={lang} action={setLanguage} label={l.language} />
            <Link href="/printout" className="btn primary"><IconDownload />{l.exportPdf}</Link>
          </div>
        </header>
        <main id="content" tabIndex={-1}><ProgressStatus labels={l.progress} />{children}</main>
      </div>
    </div>
  );
}
