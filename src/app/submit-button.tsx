"use client";
import { useFormStatus } from "react-dom";

/** A submit button that disables itself while the form is being sent (prevents double runs). */
export function SubmitButton({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending}>
      {pending ? "…" : children}
    </button>
  );
}
