"use client";
import { usePathname } from "next/navigation";
import { isActive, type NavGroup } from "./Nav";

/** "Workspace > Page", the page name taken from the sidebar items. */
export function Breadcrumb({ rootLabel, groups }: { rootLabel: string; groups: NavGroup[] }) {
  const path = usePathname() ?? "/";
  const items = groups.flatMap((g) => g.items);
  const current = [...items].sort((a, b) => b.href.length - a.href.length).find((i) => isActive(path, i.href));
  return (
    <nav aria-label="Breadcrumb" className="breadcrumb">
      <ol>
        <li>{rootLabel}</li>
        {current && <li aria-current="page">{current.label}</li>}
      </ol>
    </nav>
  );
}
