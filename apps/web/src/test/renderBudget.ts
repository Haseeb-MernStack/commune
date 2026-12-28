import { memo, type FunctionComponent, type MemoExoticComponent } from "react";
import { expect } from "vitest";

/**
 * Render budgets: tests that fail when a component renders more often than it should.
 * How to read a failing budget, and how to add one, is in docs/TESTING.md ("Render budgets").
 */

const renders = new Map<string, number>();

/** What `memo` returns: the component it wraps and the compare function it was given, if any. */
type Memoised<P> = {
  type: FunctionComponent<P>;
  compare: ((prev: Readonly<P>, next: Readonly<P>) => boolean) | null;
};

/**
 * Returns a copy of `Component` that counts every time its body runs. Use it in a `vi.mock`
 * factory, so the page under test picks up the counted copy.
 *
 * A component wrapped in `memo` stays wrapped in `memo` (with the same compare function) and one
 * that is not stays bare, so the count is what the app itself would do.
 *
 * `label` names the component in the budget. For a component shown many times, pass a function
 * that builds the label from the props, to tell the copies apart.
 */
export function countRenders<P extends object>(
  Component: FunctionComponent<P> | MemoExoticComponent<FunctionComponent<P>>,
  label: string | ((props: P) => string),
): FunctionComponent<P> {
  const memoised = "type" in Component ? (Component as unknown as Memoised<P>) : null;
  const renderBody = memoised ? memoised.type : (Component as FunctionComponent<P>);
  const Counted: FunctionComponent<P> = (props) => {
    const name = typeof label === "string" ? label : label(props);
    renders.set(name, (renders.get(name) ?? 0) + 1);
    return renderBody(props);
  };
  if (!memoised) return Counted;
  return memo(Counted, memoised.compare ?? undefined) as unknown as FunctionComponent<P>;
}

/** Forgets the renders so far. Call it when the page is ready, just before the step to measure. */
export function resetRenderCounts() {
  renders.clear();
}

/**
 * Checks the renders since the last reset against `budget` (label to number of renders). There is
 * no margin: more renders fail, and so do fewer, so the budget always says what really happens.
 * A counted component that is not in the budget must not have rendered at all.
 */
export function expectRenderBudget(step: string, budget: Record<string, number>) {
  const labels = new Set([...Object.keys(budget), ...renders.keys()]);
  const problems = [...labels].flatMap((label) => {
    const allowed = budget[label] ?? 0;
    const actual = renders.get(label) ?? 0;
    if (actual === allowed) return [];
    return `  ${label}: rendered ${actual}x, budget ${allowed}`;
  });
  if (problems.length === 0) return;
  expect.fail(
    `Render budget missed when ${step}:\n${problems.join("\n")}\n` +
      'See "Render budgets" in docs/TESTING.md.',
  );
}
