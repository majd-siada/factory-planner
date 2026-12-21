// The ONE place the backtest touches the engine. Point `engine` at the Back end's function when it lands.
// Until then it uses the rule in docs/business-rules.md (coverage C days, round up to batch) as a stand-in.
import { addDays } from "@/lib/dates";
import type { EngineFn } from "./metrics";

export function referenceEngine(coverageDays = 2, safety = 0): EngineFn {
  return ({ date, stock, ordersByDate, batch }) => {
    let need = safety;
    for (let k = 0; k < coverageDays; k++) need += ordersByDate[addDays(date, k)] ?? 0;
    const net = Math.max(0, need - stock);
    return net === 0 ? 0 : Math.ceil(net / batch) * batch;
  };
}

export const engine: EngineFn = referenceEngine();
