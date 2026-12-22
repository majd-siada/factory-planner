import type { ReactNode } from "react";
import { IconInfo } from "./icons";

/** Footer note with an info icon, e.g. "All quantities are in cartons". */
export function InfoNote({ children }: { children: ReactNode }) {
  return <p className="info-note"><IconInfo /><span>{children}</span></p>;
}
