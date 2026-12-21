// Production groups (pure). Lines 1 (hummus: Small / Medium-Large) and 2 (falafel and garlic: Large / Small)
// run one group per day: the group with the largest summed net requirement. Lines 3 and 4 have no groups.
import type { PlanItem } from "./planning";
import type { Register } from "./products";
import type { GroupCandidate, GroupList, GroupOverrides, GroupsResult, LineGroupChoice } from "./register-types";
import { GROUP_LINES } from "./register-types";

/** Group names per line in first-named order (the order the register names them). */
export function groupNamesByLine(register: Register): GroupList[] {
  const lists: GroupList[] = GROUP_LINES.map((line) => ({ line, names: [] }));
  for (const info of Object.values(register)) {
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
 */
export function chooseGroups(items: PlanItem[], register: Register, overrides: GroupOverrides = {}): GroupsResult {
  const info = (i: PlanItem) => ({ ...i.info, ...(register[i.id] ?? {}) });
  const names = groupNamesByLine(register);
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
