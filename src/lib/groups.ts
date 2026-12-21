// Production groups (pure). Lines 1 (hummus: Small / Medium-Large) and 2 (falafel and garlic: Large / Small)
// run one group per day: the group with the largest summed net requirement. Lines 3 and 4 have no groups.
import type { PlanItem } from "./planning";
import type { Register } from "./products";
import { own } from "./products";
import type { GroupCandidate, GroupList, GroupOverrides, GroupsResult, LineGroupChoice } from "./register-types";
import { GROUP_LINES } from "./register-types";

/** Ids in `rowOrder` first (row order on the page or the sheet), then any other register ids. A plain object would
 *  iterate integer-like article numbers in ascending numeric order, so the row order must be passed in explicitly. */
function orderedInfos(register: Register, rowOrder: string[] = []) {
  const ids = [...new Set([...rowOrder.filter((id) => id in register), ...Object.keys(register)])];
  return ids.map((id) => register[id]);
}

/** Group names per line in first-named order: the order of the rows (`rowOrder`, default ascending article number). */
export function groupNamesByLine(register: Register, rowOrder: string[] = []): GroupList[] {
  const lists: GroupList[] = GROUP_LINES.map((line) => ({ line, names: [] }));
  for (const info of orderedInfos(register, rowOrder)) {
    const list = lists.find((l) => l.line === info.line);
    if (list && info.group && !list.names.includes(info.group)) list.names.push(info.group);
  }
  return lists.filter((l) => l.names.length > 0);
}

/**
 * Decide which group runs on lines 1 and 2, and which items go on the plan.
 *  - chosen = largest summed requirement (cartons) among the line's grouped, non-flexible items; ties keep the first named
 *  - flexible items are always on the plan and never decide the group
 *  - items without a group, and lines 3 and 4, are always on the plan
 *  - an item of another group with a requirement goes to needsManualAdd: never added silently
 * `overrides` is the planner's manual pick; a name that is not a known group of that line is ignored.
 * `rowOrder` = article numbers in row order (the sheet's order): "first named" for ties follows it.
 */
export function chooseGroups(items: PlanItem[], register: Register, overrides: GroupOverrides = {}, rowOrder: string[] = []): GroupsResult {
  const info = (i: PlanItem) => ({ ...i.info, ...(own(register, i.id) ?? {}) });
  const names = groupNamesByLine(register, rowOrder);
  const known = (line: 1 | 2): string[] => {
    const fromRegister = names.find((n) => n.line === line)?.names ?? [];
    // groups that only exist on the items' own info (e.g. defaults) are named after the register's, in item order
    const extra: string[] = [];
    for (const i of items) {
      const f = info(i);
      if (f.line === line && f.group && !fromRegister.includes(f.group) && !extra.includes(f.group)) extra.push(f.group);
    }
    return [...fromRegister, ...extra];
  };

  const perLine: LineGroupChoice[] = [];
  const chosenByLine = new Map<number, string | null>();
  for (const line of GROUP_LINES) {
    const order = known(line);
    const sums = new Map<string, number>();
    for (const i of items) {
      const f = info(i);
      if (f.line !== line || !f.group || f.flexible) continue;
      sums.set(f.group, (sums.get(f.group) ?? 0) + i.quantity);
    }
    const candidates: GroupCandidate[] = [...sums].map(([group, requirement]) => ({ group, requirement }));
    candidates.sort((a, b) => b.requirement - a.requirement || order.indexOf(a.group) - order.indexOf(b.group));
    const override = overrides[line];
    const overridden = override !== undefined && order.includes(override);
    const chosen = overridden ? override! : (candidates[0]?.group ?? null);
    chosenByLine.set(line, chosen);
    perLine.push({ line, chosen, candidates, overridden });
  }

  const planItems: PlanItem[] = [];
  const needsManualAdd: PlanItem[] = [];
  for (const i of items) {
    const f = info(i);
    const grouped = (f.line === 1 || f.line === 2) && !!f.group && !f.flexible;
    if (!grouped || f.group === chosenByLine.get(f.line!)) planItems.push(i);
    else if (i.quantity > 0) needsManualAdd.push(i);
  }
  return { perLine, planItems, needsManualAdd };
}
