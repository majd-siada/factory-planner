// QA e2e: features on top of the browser-parse import (SYNTHETIC files): manual mapping, final-plan editor, dashboard KPI, axe on the progress state.
// Run: NODE_PATH=$(npm root -g):<dir with axe-core> node tests/e2e/browser-parse-features.e2e.mjs <baseUrl> <6mb.xlsx> <6mb-with-Benämning-instead-of-Artikel.xlsx> [outDir]
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axeSrc = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const [base, f6, fMap, out = "e2e-out"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
let fails = 0;
const check = (n, ok, info = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n}${info ? " — " + info : ""}`); };
const browser = await chromium.launch();
const L = { sv: { edit: /Redigera slutlig plan/, reset: /Återställ/, changed: "Ändrad", compute: /Beräkna nyckeltal/, apply: /Använd kopplingen/ }, en: { edit: /Edit final plan/, reset: /Reset/, changed: "Changed", compute: /Calculate|Compute|Show KPI/i, apply: /Use the mapping|Apply/i } };

for (const lang of ["sv", "en"]) for (const [vp, viewport] of [["desktop", { width: 1280, height: 900 }], ["m375", { width: 375, height: 800 }]]) {
  const tag = `${lang}/${vp}`, t = L[lang];
  const ctx = await browser.newContext({ viewport }); await ctx.addCookies([{ name: "lang", value: lang, url: base }]);
  const page = await ctx.newPage(); const reqs = [], errs = [];
  page.on("request", (r) => { if (r.method() !== "GET") reqs.push(r.url().split(new URL(base).host)[1] + ":" + (r.postDataBuffer()?.length ?? 0)); });
  page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 120)));
  const ready = page.locator('a[href="/lines"].btn');

  // ---- axe on the progress state of /workbook
  await page.goto(`${base}/workbook`); await page.waitForLoadState("networkidle");
  await page.addScriptTag({ content: axeSrc });
  await page.locator('input[type="file"]').setInputFiles(f6);
  let busyAxe = null;
  try { await page.locator('[role="status"], [aria-busy="true"]').first().waitFor({ state: "attached", timeout: 3000 }); busyAxe = await page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "best-practice"] })).violations.map((v) => v.id)); } catch {}
  await ready.waitFor({ timeout: 120000 });
  const doneAxe = await page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "best-practice"] })).violations.map((v) => v.id));
  check(`${tag} axe /workbook during progress`, busyAxe !== null && busyAxe.length === 0, busyAxe === null ? "progress state not caught" : busyAxe.join(","));
  check(`${tag} axe /workbook plan ready`, doneAxe.length === 0, doneAxe.join(","));

  // ---- final-plan editor on /lines
  await page.locator('a[href="/lines"].btn').click(); await page.waitForURL("**/lines");
  await page.getByRole("button", { name: t.edit }).first().click();
  const input = page.locator('input[aria-label*="Slutlig kvantitet"], input[aria-label*="Final quantity"]').first();
  check(`${tag} editor input focused`, await input.evaluate((e) => e === document.activeElement));
  for (const bad of ["-1", "1.5", "abc", "1e3"]) { await input.fill(bad); await input.press("Enter"); check(`${tag} editor rejects "${bad}"`, (await input.getAttribute("aria-invalid")) === "true" && (await page.locator('[role="alert"][id^="fp-hint"]').count()) === 1); }
  await input.fill("1234"); await input.press("Enter");
  await page.waitForTimeout(1500);
  check(`${tag} Enter saves; chip "${t.changed}" shown`, (await input.count()) === 0 && (await page.getByText(t.changed, { exact: true }).count()) > 0);
  await page.getByRole("button", { name: t.edit }).first().click(); await page.keyboard.press("Escape");
  check(`${tag} Esc closes without losing the saved value`, (await page.locator('input[aria-label*="Slutlig"], input[aria-label*="Final quantity"]').count()) === 0 && (await page.getByText("1234").count()) > 0);
  await page.screenshot({ path: `${out}/${tag.replace("/", "-")}-editor.png` });
  const rst = page.getByRole("button", { name: t.reset }).first(); if (await rst.count()) { await rst.click(); }
  // survives reload (settings kept in the browser) and nothing was sent
  check(`${tag} editor sent nothing`, reqs.length === 0, reqs.join(","));

  // ---- dashboard KPI locally
  await page.locator('a[href="/dashboard"]').first().click(); await page.waitForURL("**/dashboard");
  await page.getByRole("button", { name: t.compute }).click(); await page.waitForTimeout(8000);
  const dash = await page.locator("main").innerText();
  check(`${tag} dashboard KPI computed from the stored file`, !/ladda upp den här|upload it here|kunde inte läsas|could not be read/i.test(dash) && /%|WAPE|MAPE/i.test(dash), dash.slice(-120).replace(/\n/g, " "));
  check(`${tag} dashboard sent no file`, !reqs.some((r) => /kpi/.test(r)), reqs.join(","));
  check(`${tag} no console errors`, errs.length === 0, errs[0] ?? "");
  await ctx.close();

  // ---- manual mapping, local
  const c2 = await browser.newContext({ viewport }); await c2.addCookies([{ name: "lang", value: lang, url: base }]);
  const p2 = await c2.newPage(); const rq2 = []; p2.on("request", (r) => { if (r.method() !== "GET") rq2.push(r.url() + ":" + (r.postDataBuffer()?.length ?? 0)); });
  await p2.goto(`${base}/workbook`); await p2.waitForLoadState("networkidle");
  await p2.locator('input[type="file"]').setInputFiles(fMap);
  const mapper = p2.locator("section.mapper"); await mapper.waitFor({ timeout: 120000 });
  const sel = mapper.locator("select").first();
  const opt = await sel.locator("option").evaluateAll((os) => os.map((o) => [o.value, o.textContent]).find(([, x]) => /Ben.mning/.test(x ?? "")));
  check(`${tag} mapper lists the header cell "Benämning"`, !!opt);
  if (opt) { await sel.selectOption(opt[0]); await mapper.getByRole("button", { name: t.apply }).click(); await p2.locator('a[href="/lines"].btn').waitFor({ timeout: 120000 }); await p2.waitForTimeout(1500); }
  const txt = await p2.locator("main").innerText();
  check(`${tag} manual mapping gives a plan locally`, (await p2.locator('a[href="/lines"].btn').count()) === 1 && (await p2.locator("section.mapper").count()) === 0, "");
  check(`${tag} mapping sent nothing`, rq2.length === 0, rq2.join(","));
  await p2.screenshot({ path: `${out}/${tag.replace("/", "-")}-mapped.png` });
  await c2.close();
}
await browser.close();
console.log(fails ? `\n${fails} FAILED` : "\nall passed"); process.exit(fails ? 1 : 0);
