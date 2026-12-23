// QA e2e (Playwright, production build, TRIAL_MODE=1): "Learn from history" UI on SYNTHETIC workbooks.
// Run: NODE_PATH=$(npm root -g):<dir with axe-core> node tests/e2e/browser-learn.e2e.mjs <baseUrl> <full.xlsx> <partial-first-55-weeks.xlsx> <big-6mb.xlsx> [outDir]
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axeSrc = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const [base, full, part, big, out = "e2e-out"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
let fails = 0;
const check = (n, ok, info = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n}${info ? " — " + info : ""}`); };
const PAL = { sv: /Skriv in kartonger per pall/, en: /Type cartons per pallet/ };
const L = { sv: { reg: "Lärt från historiken", inactive: "Inaktiva", unreliable: "Osäkra", all: "Alla", user: "Satt av dig", changed: "Det här ändrades", accept: /Godkänn/, relearn: "Lär om nu", learn: /Lär/ }, en: { reg: "Learned from history", inactive: "Inactive", unreliable: "Unreliable", all: "All", user: "Set by you", changed: "What changed", accept: /Accept/, relearn: "Learn again now", learn: /Learning/ } };
const probe = () => { window.__lt = []; window.__prog = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: true }); } catch {} const snap = () => { const t = [...document.querySelectorAll('[role="status"]')].map((e) => (e.textContent || "").trim()).join("|"); const s = window.__prog; if (t && s[s.length - 1] !== t) s.push(t); }; new MutationObserver(snap).observe(document, { subtree: true, childList: true, characterData: true }); setInterval(snap, 100); };
const axe = async (page) => (await page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "best-practice"] })).violations.map((v) => `${v.id}(${v.nodes.length})`)));

const browser = await chromium.launch();
for (const lang of ["sv", "en"]) for (const [vp, viewport] of [["desktop", { width: 1280, height: 900 }], ["m375", { width: 375, height: 800 }]]) {
  const tag = `${lang}/${vp}`, t = L[lang], shot = (n) => `${out}/${tag.replace("/", "-")}-${n}.png`;
  const ctx = await browser.newContext({ viewport }); await ctx.addCookies([{ name: "lang", value: lang, url: base }]); await ctx.addInitScript(probe);
  const page = await ctx.newPage(); const reqs = [], errs = [];
  page.on("request", (r) => { if (r.method() !== "GET") reqs.push(r.url().split(new URL(base).host)[1] + ":" + (r.postDataBuffer()?.length ?? 0)); });
  page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 140))); page.on("pageerror", (e) => errs.push(String(e).slice(0, 140)));
  const importFile = async (file) => { await page.goto(`${base}/workbook`); await page.waitForLoadState("networkidle"); const t0 = Date.now(); await page.locator('input[type="file"]').setInputFiles(file); await page.locator('a[href="/lines"].btn').waitFor({ timeout: 180000 }); await page.waitForTimeout(4000); return Date.now() - t0; };

  // 1) first load of the partial file, then the full file => a "what changed" card with new/stopped/reactivated
  await importFile(part);
  const ms = await importFile(full);
  const st = await page.evaluate(() => ({ lt: window.__lt, prog: window.__prog }));
  check(`${tag} progress line mentions learning`, st.prog.some((x) => L[lang].learn.test(x)), st.prog.slice(0, 5).join(" / ").slice(0, 160));
  check(`${tag} import + learn on the full file`, ms < 60000, `${(ms / 1000).toFixed(1)} s, long tasks>100ms: ${st.lt.filter((x) => x > 100).length}`);

  // 2) register view
  await page.goto(`${base}/register`); await page.waitForLoadState("networkidle"); await page.addScriptTag({ content: axeSrc });
  const section = page.locator("#lh-title"); check(`${tag} register shows the learned section`, (await section.count()) === 1);
  const rows = await page.locator(".lh-table tbody tr").count(); const summary = await page.getByTestId("lh-summary").innerText();
  check(`${tag} register is filled without typing`, rows >= 30, `${rows} rows; ${summary.slice(0, 80)}`);
  check(`${tag} what-changed card present`, (await page.getByTestId("lh-changed").count()) > 0, (await page.getByTestId("lh-changed").first().innerText().catch(() => "")).replace(/\n+/g, " | ").slice(0, 200));
  const gone = page.getByText("Hummus Gone 275gx6", { exact: false });
  await page.locator('input[name="lh-filter"][value="inactive"]').check(); await page.waitForTimeout(300);
  check(`${tag} inactive filter lists the stopped product`, (await gone.count()) > 0 && (await page.locator(".lh-table tbody tr").count()) < rows, `${await page.locator(".lh-table tbody tr").count()} rows`);
  await page.locator('input[name="lh-filter"][value="unreliable"]').check(); await page.waitForTimeout(300);
  check(`${tag} unreliable filter lists thin products`, (await page.getByText("Tzatziki Thin One 500gx4").count()) > 0);
  const sel = page.locator(".lh-field select"); check(`${tag} "unreliable in" field select appears`, (await sel.count()) === 1);
  if (await sel.count()) { const opts = await sel.locator("option").allInnerTexts(); await sel.focus(); await page.keyboard.press("ArrowDown"); await page.waitForTimeout(300); check(`${tag} field select works by keyboard and counts update`, /\d+ (av|of) \d+/.test(await page.locator('[role="status"]').filter({ hasText: /\d+ (av|of) \d+/ }).first().innerText()), opts.join(" / ").slice(0, 120)); }
  const palBtn = page.getByRole("button", { name: PAL[lang] }).first();
  if (await palBtn.count()) { await palBtn.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(300); check(`${tag} "type cartons per pallet" button moves focus`, await page.evaluate(() => document.activeElement && document.activeElement !== document.body && document.activeElement.tagName !== "BUTTON"), await page.evaluate(() => document.activeElement?.tagName + ":" + (document.activeElement?.getAttribute("aria-label") ?? "").slice(0, 60))); }
  await page.locator('input[name="lh-filter"][value="all"]').check(); await page.waitForTimeout(300);
  check(`${tag} register axe`, (await axe(page)).length === 0, (await axe(page)).join(","));
  const ovf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check(`${tag} register no horizontal page overflow`, ovf <= 1, `${ovf}px`);
  await page.screenshot({ path: shot("register"), fullPage: false });

  // 3) accept one value by keyboard; it becomes "set by you" and survives a reload
  const btn = page.getByRole("button", { name: t.accept }).first(); const label = await btn.getAttribute("aria-label");
  await btn.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(500);
  check(`${tag} accept turns the value into "${t.user}"`, (await page.getByText(t.user, { exact: true }).count()) >= 1, label ?? "");
  await page.reload(); await page.waitForLoadState("networkidle");
  check(`${tag} accepted value survives reload`, (await page.getByText(t.user, { exact: true }).count()) >= 1);

  // 4) settings: invalid value is refused, valid re-learn keeps the accepted value
  const inactive = page.locator('.lh-settings input[type="number"]').first();
  await inactive.fill("0"); await page.waitForTimeout(200);
  check(`${tag} learning setting 0 rejected`, (await inactive.getAttribute("aria-invalid")) === "true" && (await page.getByRole("button", { name: t.relearn }).isDisabled()));
  await inactive.fill("300"); check(`${tag} learning setting 300 rejected`, (await inactive.getAttribute("aria-invalid")) === "true");
  await inactive.fill("26"); await page.getByRole("button", { name: t.relearn }).click(); await page.waitForTimeout(2500);
  check(`${tag} re-learn keeps the accepted value`, (await page.getByText(t.user, { exact: true }).count()) >= 1);

  // 5) capacity: learned section, nothing applied, axe, overflow
  await page.goto(`${base}/capacity`); await page.waitForLoadState("networkidle"); await page.addScriptTag({ content: axeSrc });
  check(`${tag} capacity shows learned capacity`, (await page.locator("#lh-cap-title").count()) === 1);
  const capTxt = await page.locator("section:has(#lh-cap-title)").innerText(); check(`${tag} capacity shows carton figures per day`, /\d{2,}\s*\/\s*\d{2,}/.test(capTxt), capTxt.replace(/\s+/g, " ").slice(0, 120));
  const a2 = await axe(page); check(`${tag} capacity axe`, a2.length === 0, a2.join(","));
  const ovf2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check(`${tag} capacity no horizontal page overflow`, ovf2 <= 1, `${ovf2}px`);
  await page.screenshot({ path: shot("capacity") });

  // 6) plan still works with learning present; nothing was sent anywhere
  await page.goto(`${base}/lines`); await page.waitForLoadState("networkidle");
  check(`${tag} plan page works`, (await page.locator("main").innerText()).length > 300);
  check(`${tag} zero non-GET requests`, reqs.length === 0, reqs.join(","));
  check(`${tag} no console errors`, errs.length === 0, errs[0] ?? "");
  await ctx.close();
}
// timings on the ~6 MB file (desktop sv)
{ const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.addInitScript(probe); const page = await ctx.newPage();
  await page.goto(`${base}/workbook`); await page.waitForLoadState("networkidle"); const t0 = Date.now(); await page.locator('input[type="file"]').setInputFiles(big); await page.locator('a[href="/lines"].btn').waitFor({ timeout: 180000 });
  const ms = Date.now() - t0; const lt = await page.evaluate(() => window.__lt); const times = await page.evaluate(() => window.__plannerTimes ?? null);
  check(`6 MB file with learning`, ms < 60000 && lt.filter((x) => x > 100).length === 0, `${(ms / 1000).toFixed(1)} s total, long tasks>100ms: ${lt.filter((x) => x > 100).length}, times ${JSON.stringify(times)}`); await ctx.close(); }
await browser.close();
console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
