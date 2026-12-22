"use client";
import type { Lang } from "@/lib/i18n";

/** Language dropdown: changing it submits the server action that stores the choice in a cookie. */
export function LangSelect({ lang, action, label }: { lang: Lang; action: (formData: FormData) => Promise<void>; label: string }) {
  return (
    <form action={action} className="lang-select">
      <label>
        <span className="sr-only">{label}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>
        <select name="lang" defaultValue={lang} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          <option value="sv">Svenska</option>
          <option value="en">English</option>
        </select>
      </label>
    </form>
  );
}
