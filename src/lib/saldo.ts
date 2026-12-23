// The day convention of the order workbook, in ONE place (pure, browser-safe).
//
// What the real sheets do (verified on 25,000+ cells): the customers listed beside "Plan <day D>" are what the planner's Saldo formula subtracts one column later
// (the next day's "Ordersum." cell). So the sheet's own Saldo cell of day D+1 is
//     Saldo(D+1) = Saldo(D) + Plan(D) - orders(D)         with orders(D) = the customers listed under Plan D (what we call the day's orders)
// i.e. Plan(D) and orders(D) belong together: the production planned on D covers the orders listed beside it, and what is left (or missing) is the next day's opening.
//   start(D)  = the stock at the start of the day  = the sheet's Saldo cell of day D (carried from the day before)
//   saldo(D)  = start(D) - orders(D)                the stock after the day's orders, before its own production (what stock building starts from)
//   end(D)    = saldo(D) + Plan(D)                  the stock after the day's production = start(D+1) = the sheet's Saldo cell of day D+1
// A negative end(D) is a shortage: the orders beside Plan D were not covered even with D's own Plan.

export interface SaldoDay {
  orders: number;
  plan: number;
  /** The sheet's own Saldo cell of the day = the stock at the START of the day, when the sheet's Saldo column is trusted (planning.ts): it anchors the day. */
  cell?: number;
}
export interface SaldoPoint {
  orders: number;
  plan: number;
  start: number;
  saldo: number;
  end: number;
}

/** The series of consecutive days from an opening stock (the stock at the start of the first day). */
export function saldoSeries(days: SaldoDay[], opening: number): SaldoPoint[] {
  const out: SaldoPoint[] = [];
  let start = opening;
  for (const d of days) {
    if (d.cell !== undefined) start = d.cell; // the planner's own cell wins where the sheet has a trusted one
    const saldo = start - d.orders;
    const end = saldo + d.plan;
    out.push({ orders: d.orders, plan: d.plan, start, saldo, end });
    start = end;
  }
  return out;
}

/** Cartons of a day's orders that could not be served: how much the deficit GREW that day (a standing backlog is not counted again), capped at the day's orders. */
export function unmetOrders(p: Pick<SaldoPoint, "start" | "end" | "orders">): number {
  return Math.min(p.orders, Math.max(0, -p.end) - Math.max(0, -p.start));
}
