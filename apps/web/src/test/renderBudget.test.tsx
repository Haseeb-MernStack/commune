import { memo, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { countRenders, expectRenderBudget, resetRenderCounts } from "./renderBudget";

type RowProps = { item: { id: string } };
const Row = ({ item }: RowProps) => <p>{item.id}</p>;
const label = ({ item }: RowProps) => `Row ${item.id}`;

const BareRow = countRenders(Row, label);
const MemoRow = countRenders(memo(Row), label);
const SameIdRow = countRenders(
  memo(Row, (a, b) => a.item.id === b.item.id),
  label,
);

const item = { id: "a" };

/** Re-renders its row on every click, with the same `item` or a fresh copy of it. */
function Parent({ row: Component, fresh = false }: { row: typeof BareRow; fresh?: boolean }) {
  const [, setCount] = useState(0);
  return (
    <>
      <button onClick={() => setCount((n) => n + 1)}>Again</button>
      <Component item={fresh ? { ...item } : item} />
    </>
  );
}

const rerender = () => {
  resetRenderCounts();
  fireEvent.click(screen.getByRole("button"));
};

describe("render budgets", () => {
  beforeEach(resetRenderCounts);

  it("counts the first render", () => {
    render(<Parent row={MemoRow} />);
    expectRenderBudget("mounting", { "Row a": 1 });
  });

  it("keeps memo, so a memoised component with the same props does not render", () => {
    render(<Parent row={MemoRow} />);
    rerender();
    expectRenderBudget("the parent renders", {});
  });

  it("keeps the compare function given to memo", () => {
    render(<Parent row={SameIdRow} fresh />);
    rerender();
    expectRenderBudget("the parent renders", {});
  });

  it.each([
    { problem: "memo is missing", row: BareRow, fresh: false },
    { problem: "a fresh object prop defeats memo", row: MemoRow, fresh: true },
  ])("fails with a readable message when $problem", ({ row, fresh }) => {
    render(<Parent row={row} fresh={fresh} />);
    rerender();
    expect(() => expectRenderBudget("the parent renders", {})).toThrow(
      "Render budget missed when the parent renders:\n  Row a: rendered 1x, budget 0\n",
    );
  });

  it("fails when a component renders less than its budget", () => {
    expect(() => expectRenderBudget("nothing happens", { "Row a": 1 })).toThrow(
      "Row a: rendered 0x, budget 1",
    );
  });
});
