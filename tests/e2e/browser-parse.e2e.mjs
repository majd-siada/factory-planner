// QA e2e (Playwright, production build): choose a big SYNTHETIC workbook on /workbook; plan is made in the browser.
// Run: NODE_PATH=$(npm root -g) node tests/e2e/browser-parse.e2e.mjs <baseUrl> <6mb.xlsx> <10mb.xlsx> <over10mb.xlsx> [outDir]
// Asserts: no request body above LIMIT bytes, nothing carrying a file, pages + PDF work, >10 MB rejected with sizes and nothing sent.
// Reports: parse/plan/open timings, long tasks (>50 ms; >100 ms counted), progress indicator updates. Aggregates only; never uses the real file.
import fs from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // global install: run with NODE_PATH=$(npm root -g)

const [base, f6, f10, fOver, out = "e2e-out"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const LIMIT = 8 * 1024; // "a few KB"
const results = [], fails = [];
const check = (name, ok, info = "") => { results.push({ name, ok, info }); if (!ok) fails.push(name); console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? " — " + info : ""}`); };

const probe = () => {
  window.__lt = []; window.__prog = []; window.__frames = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch {}
  let last = performance.now();
  const tick = (t) => { window.__frames.push(Math.round(t - last)); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const snap = () => {
    const els = [...document.querySelectorAll('[role="progressbar"], progress, [data-testid*="progress"], [aria-busy="true"]')];
    const v = els.map((e) => `${e.getAttribute("aria-valuenow") ?? e.value ?? ""}|${(e.textContent || "").trim().slice(0, 40)}`).join(";");
    const s = window.__prog; if (v && s[s.length - 1]?.[1] !== v) s.push([Math.round(performance.now()), v]);
  };
  new MutationObserver(snap).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  setInterval(snap, 100);
};

async function session(browser, { lang, viewport, tag }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  await ctx.addCookies([{ name: "lang", value: lang, url: base }]);
  await ctx.addInitScript(probe);
  const page = await ctx.newPage();
  const reqs = [], errs = [];
  page.on("request", (r) => { if (r.method() !== "GET" || r.postDataBuffer()) reqs.push({ m: r.method(), url: new URL(r.url()).pathname, bytes: r.postDataBuffer()?.length ?? 0, ct: r.headers()["content-type"] ?? "" }); });
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
  return { ctx, page, reqs, errs, tag };
}
const maxBody = (reqs) => reqs.reduce((a, r) => Math.max(a, r.bytes), 0);
const stats = async (page) => page.evaluate(() => {
  const lt = window.__lt, f = window.__frames.slice().sort((a, b) => a - b);
  return { longTasks50: lt.length, longTasks100: lt.filter((x) => x[1] > 100).length, longMaxMs: Math.max(0, ...lt.map((x) => x[1])), longTotalMs: lt.reduce((a, x) => a + x[1], 0), progressUpdates: window.__prog.length, progressSamples: window.__prog.slice(0, 12).map((x) => x[1]), frames: f.length, frameP95: f[Math.floor(f.length * 0.95)] ?? 0, frameMax: f[f.length - 1] ?? 0 };
});

async function importFile(s, file) {
  const { page } = s; const t0 = Date.now();
  await page.goto(`${base}/workbook`); await page.waitForLoadState("networkidle");
  await page.locator('input[type="file"]').setInputFiles(file);
  const link = page.locator('a[href="/lines"].btn');
  const alert = page.locator('[role="alert"]').first();
  await link.or(alert).waitFor({ state: "visible", timeout: 180000 });
  if (!(await link.isVisible())) throw new Error("error instead of plan: " + (await alert.innerText()).slice(0, 120));
  return Date.now() - t0;
}

const browser = await chromium.launch();
const timings = {};
for (const lang of ["sv", "en"]) for (const [vp, viewport] of [["desktop", { width: 1280, height: 900 }], ["m375", { width: 375, height: 800 }]]) {
  const tag = `${lang}/${vp}`;
  // ---- 6 MB (all combos) and 10 MB (desktop sv/en)
  const files = [["6MB", f6]]; if (vp === "desktop") files.push(["10MB", f10]);
  for (const [label, file] of files) {
    const s = await session(browser, { lang, viewport, tag });
    const size = fs.statSync(file).size;
    let ms; try { ms = await importFile(s, file); } catch (e) { check(`${tag} ${label} plan appears`, false, String(e).slice(0, 120)); await s.ctx.close(); continue; }
    const st = await stats(s.page);
    timings[`${tag} ${label}`] = { sizeMB: +(size / 1048576).toFixed(2), importToPlanMs: ms, ...st };
    check(`${tag} ${label} plan appears`, true, `${(ms / 1000).toFixed(1)} s, longtasks>100ms: ${st.longTasks100} (max ${st.longMaxMs} ms), progress updates: ${st.progressUpdates}`);
    check(`${tag} ${label} no request body > ${LIMIT} B`, maxBody(s.reqs) <= LIMIT, `max ${maxBody(s.reqs)} B, ${s.reqs.length} non-GET`);
    check(`${tag} ${label} no file/multipart sent`, !s.reqs.some((r) => /multipart/i.test(r.ct) || (/trial\/plan|\/api\/kpi/.test(r.url) && r.bytes > 2048)), JSON.stringify(s.reqs.map((r) => r.url + ":" + r.bytes)).slice(0, 200));
    if (label === "6MB") {
      const txt = await s.page.locator("main").innerText();
      check(`${tag} no false columns_dropped warning`, !/dropped|uteslut|kolumner.*(l[äa]stes ej|hoppa)/i.test(txt) , "");
      await s.page.screenshot({ path: `${out}/${tag.replace("/", "-")}-wizard.png` });
      // navigate the plan pages via client links (plan lives in the browser session)
      for (const route of ["/lines", "/capacity", "/dashboard", "/printout"]) {
        const a = s.page.locator(`nav a[href="${route}"], a[href="${route}"]`).first();
        const t1 = Date.now();
        try { await a.click(); await s.page.waitForURL(`**${route}`, { timeout: 20000 }); await s.page.waitForLoadState("networkidle"); } catch { await s.page.goto(`${base}${route}`); }
        const body = (await s.page.locator("main").innerText()).trim();
        const ok = body.length > 200 && !/no plan|ingen plan|Inget underlag|Import a workbook|Importera en/i.test(body.slice(0, 600));
        check(`${tag} ${route} shows the plan`, ok, `${Date.now() - t1} ms, ${body.length} chars`);
        if (route === "/lines") { await s.page.screenshot({ path: `${out}/${tag.replace("/", "-")}-lines.png` }); }
        timings[`${tag} ${route}`] = Date.now() - t1;
      }
      // PDF
      const btn = s.page.getByRole("button", { name: /pdf/i }).or(s.page.getByRole("link", { name: /pdf/i })).first();
      try {
        const [dl] = await Promise.all([s.page.waitForEvent("download", { timeout: 60000 }), btn.click()]);
        const buf = fs.readFileSync(await dl.path()); fs.writeFileSync(`${out}/${tag.replace("/", "-")}.pdf`, buf);
        check(`${tag} PDF is valid`, buf.subarray(0, 5).toString() === "%PDF-" && buf.length > 3000, `${buf.length} B`);
      } catch (e) { check(`${tag} PDF is valid`, false, String(e).slice(0, 100)); }
      check(`${tag} still no big request body after navigation + PDF`, maxBody(s.reqs) <= LIMIT * 2, `max ${maxBody(s.reqs)} B (${s.reqs.map((r) => r.url + ":" + r.bytes).join(", ").slice(0, 200)})`);
    }
    check(`${tag} ${label} no console errors`, s.errs.length === 0, s.errs[0] ?? "");
    await s.ctx.close();
  }
  // ---- over the limit
  {
    const s = await session(browser, { lang, viewport, tag });
    await s.page.goto(`${base}/workbook`); await s.page.waitForLoadState("networkidle");
    await s.page.locator('input[type="file"]').setInputFiles(fOver);
    await s.page.waitForTimeout(2500);
    const alert = (await s.page.locator('[role="alert"]').allInnerTexts()).join(" ");
    const sizes = alert.match(/\d+([.,]\d+)?\s*MB/gi) ?? [];
    check(`${tag} >10 MB rejected with message`, sizes.length >= 2, `"${alert.slice(0, 140)}"`);
    check(`${tag} >10 MB: nothing sent`, s.reqs.length === 0, JSON.stringify(s.reqs));
    check(`${tag} >10 MB: no plan`, (await s.page.locator('a[href="/lines"].btn').count()) === 0);
    await s.page.screenshot({ path: `${out}/${tag.replace("/", "-")}-toolarge.png` });
    await s.ctx.close();
  }
}
await browser.close();
fs.writeFileSync(`${out}/timings.json`, JSON.stringify({ timings, results }, null, 1));
console.log(`\n${results.length - fails.length}/${results.length} passed`); console.log(JSON.stringify(timings, null, 1).slice(0, 3000));
process.exit(fails.length ? 1 : 0);
