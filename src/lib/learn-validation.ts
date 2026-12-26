// Validation of AppSettings.learned (the stored learning result in the browser's settings / JSON import): shape, types and bounds.
// Pure and browser-safe. Anything invalid is reported with a path and a code; nothing is trusted.
import type { LearnedProductionType, Metrics } from "./stock-build-types";
import { DEFAULT_LEARN_SETTINGS, MAX_LEARNED_PRODUCTS, type Learned, type LearnedLine, type LearnedProduct, type LearnedStore, type LearnEvidence, type LearnReason } from "./learn-types";
import { LINE_IDS, type LineId, type SettingsError, type SettingsErrorCode } from "./settings-types";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);
const WEEK_KEY = /^(\d{4}-W\d{2})?$/;
const ID = /^[\w.-]{1,30}$/;
const emptyMetrics = (): Metrics => ({ produceAgreement: null, withinOnePallet: null, within20pct: null, shortageRate: null, excessRate: null, plannerShortageRate: null, plannerExcessRate: null, cartonsEngine: 0, cartonsPlanner: 0, n: 0 });
const REASONS: LearnReason[] = ["too_few_events", "too_few_weeks", "no_data", "no_pattern", "inactive"];
const MAX_VALUE = 1_000_000_000;

export function sanitizeLearned(input: unknown): { learned: LearnedStore | undefined; errors: SettingsError[] } {
  const errors: SettingsError[] = [];
  const err = (path: string, code: SettingsErrorCode) => void errors.push({ path: `learned${path ? "." + path : ""}`, code });
  if (input === undefined || input === null) return { learned: undefined, errors };
  if (!isObj(input)) return { learned: undefined, errors: [{ path: "learned", code: "invalid" }] };

  const num = (v: unknown, path: string, max = MAX_VALUE): number | undefined => {
    if (typeof v !== "number" || !Number.isFinite(v)) return void err(path, "not_number");
    if (v < 0) return void err(path, "negative");
    if (v > max) return void err(path, "range");
    return v;
  };
  const optNum = (o: Record<string, unknown>, k: string, path: string) => (own(o, k) === undefined ? undefined : num(own(o, k), `${path}.${k}`));
  const week = (v: unknown, path: string): string => {
    if (typeof v !== "string" || !WEEK_KEY.test(v)) return void err(path, "invalid"), "";
    return v;
  };

  const evidenceOf = (raw: Record<string, unknown>, path: string): LearnEvidence | undefined => {
    const ev = own(raw, "evidence");
    if (ev === undefined) return undefined;
    if (!isObj(ev)) return void err(`${path}.evidence`, "invalid");
    const evidence: LearnEvidence = { weeks: num(own(ev, "weeks"), `${path}.evidence.weeks`, 1000) ?? 0 };
    for (const k of ["min", "median", "max", "events"] as const) {
      const n = optNum(ev, k, `${path}.evidence`);
      if (n !== undefined) evidence[k] = n;
    }
    return evidence;
  };

  /** A Learned<number>; `allowed` limits the values (a line number, a shift count). */
  const learned = (raw: unknown, path: string, allowed?: readonly number[], maxValue = MAX_VALUE): Learned<number> => {
    const bad: Learned<number> = { value: null, source: "learned", reliable: false };
    if (!isObj(raw)) return err(path, "invalid"), bad;
    const out: Learned<number> = { value: null, source: "learned", reliable: false };
    const value = own(raw, "value");
    if (value === null) out.value = null;
    else if (allowed) {
      if (typeof value === "number" && allowed.includes(value)) out.value = value;
      else err(`${path}.value`, "invalid");
    } else out.value = num(value, `${path}.value`, maxValue) ?? null;
    const source = own(raw, "source");
    if (source === "user" || source === "learned") out.source = source;
    else err(`${path}.source`, "invalid");
    if (typeof own(raw, "reliable") === "boolean") out.reliable = own(raw, "reliable") as boolean;
    else err(`${path}.reliable`, "invalid");
    const reason = own(raw, "reason");
    if (reason !== undefined) {
      if (REASONS.includes(reason as LearnReason)) out.reason = reason as LearnReason;
      else err(`${path}.reason`, "invalid");
    }
    const evidence = evidenceOf(raw, path);
    if (evidence) out.evidence = evidence;
    return out;
  };

  /** Learned<ProductionType> with its evidence (runs, runsAtZeroStock, shareZero, basis). */
  const learnedType = (raw: unknown, path: string): LearnedProductionType | undefined => {
    if (!isObj(raw)) return void err(path, "invalid");
    const value = own(raw, "value");
    const source = own(raw, "source");
    if (value !== null && value !== "stock" && value !== "order") return void err(`${path}.value`, "invalid");
    if (source !== "user" && source !== "learned") return void err(`${path}.source`, "invalid");
    if (typeof own(raw, "reliable") !== "boolean") return void err(`${path}.reliable`, "invalid");
    const reason = own(raw, "reason");
    if (reason !== undefined && !REASONS.includes(reason as LearnReason)) err(`${path}.reason`, "invalid");
    const basis = own(raw, "basis");
    if (basis !== "share" && basis !== "volume" && basis !== "cover") err(`${path}.basis`, "invalid");
    const cover = own(raw, "coverAfter") === undefined ? undefined : num(own(raw, "coverAfter"), `${path}.coverAfter`, 1000);
    const runs = num(own(raw, "runs"), `${path}.runs`, 100_000) ?? 0;
    const zero = num(own(raw, "runsAtZeroStock"), `${path}.runsAtZeroStock`, 100_000) ?? 0;
    const share = num(own(raw, "shareZero"), `${path}.shareZero`, 1) ?? 0;
    const evidence = evidenceOf(raw, path);
    return { value: value as "stock" | "order" | null, source, ...(evidence ? { evidence } : {}), reliable: own(raw, "reliable") as boolean, ...(reason ? { reason: reason as LearnReason } : {}), runs, runsAtZeroStock: zero, shareZero: share, basis: basis === "volume" || basis === "cover" ? basis : "share", ...(cover !== undefined ? { coverAfter: cover } : {}) };
  };

  const settingsIn = own(input, "settings");
  const settings = { ...DEFAULT_LEARN_SETTINGS };
  if (settingsIn !== undefined) {
    if (!isObj(settingsIn)) err("settings", "invalid");
    else {
      const after = own(settingsIn, "inactiveAfterWeeks");
      if (typeof after !== "number" || !Number.isInteger(after)) err("settings.inactiveAfterWeeks", "not_whole");
      else if (after < 1 || after > 260) err("settings.inactiveAfterWeeks", "range");
      else settings.inactiveAfterWeeks = after;
      const min = own(settingsIn, "minEventsReliable");
      if (typeof min !== "number" || !Number.isInteger(min)) err("settings.minEventsReliable", "not_whole");
      else if (min < 1 || min > 1000) err("settings.minEventsReliable", "range");
      else settings.minEventsReliable = min;
    }
  }

  const products: LearnedProduct[] = [];
  const productsIn = own(input, "products");
  if (!Array.isArray(productsIn)) err("products", "invalid");
  else if (productsIn.length > MAX_LEARNED_PRODUCTS) err("products", "too_many");
  else {
    const ids = new Set<string>();
    productsIn.forEach((raw, i) => {
      const path = `products.${i}`;
      if (!isObj(raw)) return err(path, "invalid");
      const id = own(raw, "id");
      if (typeof id !== "string" || !ID.test(id)) return err(`${path}.id`, "invalid");
      if (ids.has(id)) return err(path, "duplicate");
      ids.add(id);
      const name = own(raw, "name");
      if (typeof name !== "string" || name.length > 200) return err(`${path}.name`, "invalid");
      const weekdays = own(raw, "productionWeekdays");
      const days = Array.isArray(weekdays) && weekdays.length <= 7 && weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? (weekdays as number[]) : (err(`${path}.productionWeekdays`, "invalid"), []);
      const spec = own(raw, "spec");
      if (spec !== undefined && (typeof spec !== "string" || spec.length > 60)) err(`${path}.spec`, "invalid");
      const kg = optNum(raw, "kgPerCarton", path);
      const p: LearnedProduct = {
        id,
        name,
        line: learned(own(raw, "line"), `${path}.line`, LINE_IDS) as Learned<LineId>,
        ...(typeof spec === "string" && spec.length <= 60 ? { spec } : {}),
        ...(kg !== undefined ? { kgPerCarton: kg } : {}),
        firstSeenWeek: week(own(raw, "firstSeenWeek"), `${path}.firstSeenWeek`),
        lastSeenWeek: week(own(raw, "lastSeenWeek"), `${path}.lastSeenWeek`),
        active: own(raw, "active") === true,
        isNew: own(raw, "isNew") === true,
        palletSize: learned(own(raw, "palletSize"), `${path}.palletSize`),
        reserve: learned(own(raw, "reserve"), `${path}.reserve`),
        safety: learned(own(raw, "safety"), `${path}.safety`),
        maxLevel: learned(own(raw, "maxLevel"), `${path}.maxLevel`),
        productionWeekdays: days,
        weeksWithProduction: num(own(raw, "weeksWithProduction"), `${path}.weeksWithProduction`, 1000) ?? 0,
      };
      if (typeof own(raw, "active") !== "boolean") err(`${path}.active`, "invalid");
      // stock building (optional: stores made before it load)
      const typeIn = own(raw, "productionType");
      if (typeIn !== undefined) {
        const base = learnedType(typeIn, `${path}.productionType`);
        if (base) p.productionType = base;
      }
      if (own(raw, "buildDays") !== undefined) p.buildDays = learned(own(raw, "buildDays"), `${path}.buildDays`, undefined, 10);
      if (own(raw, "fridayTarget") !== undefined) p.fridayTarget = learned(own(raw, "fridayTarget"), `${path}.fridayTarget`, undefined, 1.5);
      if (own(raw, "triggerDays") !== undefined) p.triggerDays = learned(own(raw, "triggerDays"), `${path}.triggerDays`, undefined, 5);
      products.push(p);
    });
  }

  const lines: LearnedLine[] = [];
  const linesIn = own(input, "lines");
  if (!Array.isArray(linesIn)) err("lines", "invalid");
  else if (linesIn.length > LINE_IDS.length) err("lines", "too_many");
  else {
    const seen = new Set<number>();
    linesIn.forEach((raw, i) => {
      const path = `lines.${i}`;
      if (!isObj(raw)) return err(path, "invalid");
      const line = own(raw, "line");
      if (typeof line !== "number" || !LINE_IDS.includes(line as LineId)) return err(`${path}.line`, "invalid");
      if (seen.has(line)) return err(path, "duplicate");
      seen.add(line);
      const shift = own(raw, "perShift");
      let perShift: LearnedLine["perShift"];
      if (shift !== undefined) {
        if (!isObj(shift)) err(`${path}.perShift`, "invalid");
        else perShift = { typical: num(own(shift, "typical"), `${path}.perShift.typical`) ?? 0, max: num(own(shift, "max"), `${path}.perShift.max`) ?? 0 };
      }
      const groupsIn = own(raw, "groupByWeekday");
      const groups: LearnedLine["groupByWeekday"] = [];
      if (!Array.isArray(groupsIn) || groupsIn.length > 7) err(`${path}.groupByWeekday`, "invalid");
      else
        groupsIn.forEach((g, k) => {
          const gp = `${path}.groupByWeekday.${k}`;
          if (!isObj(g) || !Number.isInteger(own(g, "weekday")) || (own(g, "weekday") as number) < 0 || (own(g, "weekday") as number) > 6 || typeof own(g, "group") !== "string" || (own(g, "group") as string).length > 60) return err(gp, "invalid");
          const share = num(own(g, "share"), `${gp}.share`, 1);
          if (share !== undefined) groups.push({ weekday: own(g, "weekday") as number, group: own(g, "group") as string, share });
        });
      const typicalPallets = optNum(raw, "typicalPalletsPerShift", path);
      const maxPallets = optNum(raw, "maxPalletsPerShift", path);
      lines.push({
        line: line as LineId,
        typicalCartonsPerDay: num(own(raw, "typicalCartonsPerDay"), `${path}.typicalCartonsPerDay`) ?? 0,
        maxCartonsPerDay: num(own(raw, "maxCartonsPerDay"), `${path}.maxCartonsPerDay`) ?? 0,
        ...(perShift ? { perShift } : {}),
        ...(typicalPallets !== undefined ? { typicalPalletsPerShift: typicalPallets } : {}),
        ...(maxPallets !== undefined ? { maxPalletsPerShift: maxPallets } : {}),
        palletsPerShift: learned(own(raw, "palletsPerShift"), `${path}.palletsPerShift`),
        shiftsDefault: learned(own(raw, "shiftsDefault"), `${path}.shiftsDefault`, [1, 2]) as Learned<1 | 2>,
        shareTwoShiftDays: num(own(raw, "shareTwoShiftDays"), `${path}.shareTwoShiftDays`, 1) ?? 0,
        groupByWeekday: groups,
      });
    });
  }

  const seasonIn = own(input, "seasonality");
  const byWeek: { isoWeek: number; avgCartons: number }[] = [];
  const seasonWeeks = isObj(seasonIn) ? own(seasonIn, "byWeek") : undefined;
  if (!Array.isArray(seasonWeeks) || seasonWeeks.length > 53) err("seasonality", "invalid");
  else
    seasonWeeks.forEach((w, i) => {
      if (!isObj(w) || !Number.isInteger(own(w, "isoWeek")) || (own(w, "isoWeek") as number) < 1 || (own(w, "isoWeek") as number) > 53) return err(`seasonality.byWeek.${i}`, "invalid");
      const avg = num(own(w, "avgCartons"), `seasonality.byWeek.${i}.avgCartons`);
      if (avg !== undefined) byWeek.push({ isoWeek: own(w, "isoWeek") as number, avgCartons: avg });
    });

  const learnedAt = own(input, "learnedAt");
  if (typeof learnedAt !== "string" || Number.isNaN(Date.parse(learnedAt))) err("learnedAt", "invalid");
  if (own(input, "version") !== 1) err("version", "invalid");
  // the last backtest (optional)
  let backtest: LearnedStore["backtest"];
  const btIn = own(input, "backtest");
  if (btIn !== undefined && btIn !== null) {
    if (!isObj(btIn)) err("backtest", "invalid");
    else {
      const metrics = (raw: unknown, path: string): Metrics => {
        const m: Record<string, number | null> = {};
        if (!isObj(raw)) return err(path, "invalid"), emptyMetrics();
        for (const k of ["produceAgreement", "withinOnePallet", "within20pct", "shortageRate", "excessRate", "plannerShortageRate", "plannerExcessRate"]) {
          const v = own(raw, k);
          m[k] = v === null || v === undefined ? null : (num(v, `${path}.${k}`, 1) ?? null);
        }
        return { ...(m as unknown as Metrics), cartonsEngine: num(own(raw, "cartonsEngine"), `${path}.cartonsEngine`) ?? 0, cartonsPlanner: num(own(raw, "cartonsPlanner"), `${path}.cartonsPlanner`) ?? 0, n: num(own(raw, "n"), `${path}.n`) ?? 0 };
      };
      const range = (raw: unknown, path: string) => (isObj(raw) ? { fromWeek: week(own(raw, "fromWeek"), `${path}.fromWeek`), toWeek: week(own(raw, "toWeek"), `${path}.toWeek`) } : (err(path, "invalid"), { fromWeek: "", toWeek: "" }));
      const byType = own(btIn, "byType");
      const byLineIn = own(btIn, "byLine");
      const byLine: Partial<Record<LineId, Metrics>> = {};
      if (isObj(byLineIn)) for (const k of Object.keys(byLineIn)) (LINE_IDS.includes(Number(k) as LineId) ? (byLine[Number(k) as LineId] = metrics(byLineIn[k], `backtest.byLine.${k}`)) : err(`backtest.byLine.${k}`, "invalid"));
      else if (byLineIn !== undefined) err("backtest.byLine", "invalid");
      const ranAt = own(btIn, "ranAt");
      if (typeof ranAt !== "string" || Number.isNaN(Date.parse(ranAt))) err("backtest.ranAt", "invalid");
      backtest = {
        train: range(own(btIn, "train"), "backtest.train"),
        holdout: range(own(btIn, "holdout"), "backtest.holdout"),
        before: metrics(own(btIn, "before"), "backtest.before"),
        after: metrics(own(btIn, "after"), "backtest.after"),
        trainBefore: metrics(own(btIn, "trainBefore"), "backtest.trainBefore"),
        trainAfter: metrics(own(btIn, "trainAfter"), "backtest.trainAfter"),
        defaults: metrics(own(btIn, "defaults"), "backtest.defaults"),
        trainDefaults: metrics(own(btIn, "trainDefaults"), "backtest.trainDefaults"),
        byType: isObj(byType) ? { stock: metrics(own(byType, "stock"), "backtest.byType.stock"), order: metrics(own(byType, "order"), "backtest.byType.order"), coverage: own(byType, "coverage") === undefined ? emptyMetrics() : metrics(own(byType, "coverage"), "backtest.byType.coverage") } : (err("backtest.byType", "invalid"), { stock: emptyMetrics(), order: emptyMetrics(), coverage: emptyMetrics() }),
        byLine,
        recommendation: own(btIn, "recommendation") === "calibrated" || own(btIn, "recommendation") === "defaults" ? (own(btIn, "recommendation") as "calibrated" | "defaults") : "coverage",
        ranAt: typeof ranAt === "string" ? ranAt : "",
        ...(own(btIn, "productsWithoutLine") !== undefined ? { productsWithoutLine: num(own(btIn, "productsWithoutLine"), "backtest.productsWithoutLine", 100_000) ?? 0 } : {}),
        ...(own(btIn, "productsWithoutLineCartonShare") !== undefined ? { productsWithoutLineCartonShare: num(own(btIn, "productsWithoutLineCartonShare"), "backtest.productsWithoutLineCartonShare", 1) ?? 0 } : {}),
        ...(own(btIn, "edgeDemoted") !== undefined ? { edgeDemoted: num(own(btIn, "edgeDemoted"), "backtest.edgeDemoted", 100_000) ?? 0 } : {}),
        ...(Array.isArray(own(btIn, "excludedWeeks")) ? { excludedWeeks: (own(btIn, "excludedWeeks") as unknown[]).filter((w): w is string => typeof w === "string" && WEEK_KEY.test(w)).slice(0, 20) } : {}),
      };
    }
  }
  const result: LearnedStore = {
    version: 1,
    learnedAt: typeof learnedAt === "string" ? learnedAt : "",
    settings,
    products,
    lines,
    seasonality: { byWeek },
    weeksRead: num(own(input, "weeksRead"), "weeksRead", 1000) ?? 0,
    firstWeek: week(own(input, "firstWeek"), "firstWeek"),
    lastWeek: week(own(input, "lastWeek"), "lastWeek"),
    ...(backtest ? { backtest } : {}),
  };
  return { learned: errors.length === 0 ? result : undefined, errors };
}
