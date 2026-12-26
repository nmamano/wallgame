/** @jsxImportSource react */
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EndTurnButton } from "./end-turn-button";

const button = (hasActions: boolean, oneOfTwoUsed: boolean) =>
  renderToStaticMarkup(
    <EndTurnButton hasActions={hasActions} oneOfTwoUsed={oneOfTwoUsed} />,
  );

test("the button shows after an action, and before it keeps its place", () => {
  expect(button(true, true)).toContain("End turn with 1 action");
  expect(button(true, true)).not.toContain("invisible");
  expect(button(false, false)).toContain("End turn with 1 action");
  expect(button(false, false)).toContain("invisible");
});

test("it does not count when the turn has one action, or both are made", () => {
  expect(button(true, false)).toContain("End turn</span>");
});
