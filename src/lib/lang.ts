import { cookies } from "next/headers";
import { isLang, type Lang } from "./i18n";

/** UI language, chosen per browser with a cookie. Swedish by default. */
export async function getLang(): Promise<Lang> {
  const v = (await cookies()).get("lang")?.value;
  return isLang(v) ? v : "sv";
}
