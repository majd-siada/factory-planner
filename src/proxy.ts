// Shared password for the whole site (trial). Runs before every request.
// If SITE_PASSWORD is not set, the site is open (local use).
// The browser shows its own login box; any user name works, only the password is checked.
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

function passwordMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function proxy(request: NextRequest) {
  const expected = process.env.SITE_PASSWORD;
  if (!expected) return NextResponse.next();

  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const password = decoded.slice(decoded.indexOf(":") + 1);
    if (passwordMatches(password, expected)) return NextResponse.next();
  }
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Produktionsplan", charset="UTF-8"' },
  });
}

export const config = {
  // Everything except Next.js build files and the favicon.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
