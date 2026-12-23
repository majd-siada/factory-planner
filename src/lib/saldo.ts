// The day convention of the order workbook, in ONE place (pure, browser-safe).
//   Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D)
// Saldo(D) is the stock AFTER day D's orders and BEFORE day D's own production: production of day D is available from the next day
// (Plan 500 on Monday reaches Tuesday's saldo, not Monday's). The real file obeys this on 97.3 % of 25,319 transitions.
//   startOfDay(D) = Saldo(D-1) + Plan(D-1)   the physical stock the day starts with (what orders(D) are shipped from)
//   saldo(D)      = startOfDay(D) - orders(D)  negative = orders that could not be served from stock (a shortage)
//   endOfDay(D)   = saldo(D) + plan(D)         the stock at the end of the day, after its own production

export interface SaldoDay {
  orders: number;
  plan: number;
  /** The sheet's own Saldo cell of the day, when it is trusted (planning.ts): it anchors the day instead of the running calculation. */
  saldo?: number;
}
export interface SaldoPoint extends SaldoDay {
  /** Stock at the start of the day (before the day's orders). */
  start: number;
  /** Stock after the day's orders, before the day's own production: Saldo(D). */
  saldo: number;
  /** Stock after the day's own production (it is the next day's start). */
  end: number;
}

/** The saldo series of consecutive days from an opening stock (the stock at the start of the first day). */
export function saldoSeries(days: SaldoDay[], opening: number): SaldoPoint[] {
  const out: SaldoPoint[] = [];
  let start = opening;
  for (const d of days) {
    const saldo = d.saldo ?? start - d.orders; // the planner's own cell wins where the sheet has a trusted one
    start = saldo + d.orders;
    const end = saldo + d.plan;
    out.push({ orders: d.orders, plan: d.plan, start, saldo, end });
    start = end;
  }
  return out;
}

/** Cartons of a day's orders that could not be served: how much the deficit GREW that day (a standing backlog is not counted again), capped at the day's orders. */
export function unmetOrders(p: Pick<SaldoPoint, "start" | "saldo" | "orders">): number {
  return Math.min(p.orders, Math.max(0, -p.saldo) - Math.max(0, -p.start));
}
