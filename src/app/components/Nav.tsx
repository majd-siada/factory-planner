"use client";
// Sidebar navigation. Client component only to mark the current page (aria-current + dot).
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export interface NavItem { href: string; label: string; icon: ReactNode }
export interface NavGroup { label: string; items: NavItem[] }

export const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

export function Nav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname() ?? "/";
  return (
    <nav aria-label="Main" className="side-nav">
      {groups.map((g) => (
        <div key={g.label} className="nav-group">
          <p className="nav-group-label">{g.label}</p>
          <ul>
            {g.items.map((it) => {
              const active = isActive(path, it.href);
              return (
                <li key={it.href}>
                  <Link href={it.href} className={`nav-item${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
                    <span className="nav-icon">{it.icon}</span>
                    <span className="nav-label">{it.label}</span>
                    {active && <span className="nav-dot" aria-hidden="true" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
