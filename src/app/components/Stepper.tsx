/** A numbered step list; `current` is 1-based, steps before it are done. Plain list: the state is also written in text. */
export function Stepper({ steps, current, stepWord, doneWord }: { steps: string[]; current: number; stepWord: string; doneWord: string }) {
  return (
    <ol className="stepper">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < current ? "done" : n === current ? "current" : "todo";
        return (
          <li key={label} className={`step step-${state}`} aria-current={state === "current" ? "step" : undefined}>
            <span className="step-num" aria-hidden="true">{n}</span>
            <span className="step-label">
              <span className="sr-only">{stepWord} {n}{state === "done" ? ` (${doneWord})` : ""}: </span>{label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
