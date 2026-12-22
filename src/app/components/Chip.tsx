import type { ReactNode } from "react";

export type ChipTone = "green" | "orange" | "neutral" | "teal";
/** Soft tinted pill. The text always says what it means; colour is only a hint. */
export function Chip({ tone = "neutral", children, title }: { tone?: ChipTone; children: ReactNode; title?: string }) {
  return <span className={`chip chip-${tone}`} title={title}>{children}</span>;
}
