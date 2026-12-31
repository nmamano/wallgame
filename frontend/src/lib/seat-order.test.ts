import { describe, expect, it } from "bun:test";
import {
  FIRST_SEAT_ORDER,
  nextSeatOrder,
  resolveSeatColors,
  seatOfPerson,
} from "./seat-order";

describe("a match of two people on one device", () => {
  const second = nextSeatOrder(FIRST_SEAT_ORDER);
  const third = nextSeatOrder(second);

  it("gives the start to You, then to the other person in turns", () => {
    const youSitOn = [FIRST_SEAT_ORDER, second, third].map((order) =>
      seatOfPerson(order, 0),
    );
    expect(youSitOn).toEqual([1, 2, 1]);
    expect(seatOfPerson(second, 1)).toBe(1);
  });

  it("changes the colour of the same person when both have one colour", () => {
    // You are red, and so is the other seat's colour.
    const both = { 1: "red", 2: "red" } as const;
    expect(resolveSeatColors(both, FIRST_SEAT_ORDER)).toEqual({
      1: "red",
      2: "blue",
    });
    expect(resolveSeatColors(both, second)).toEqual({ 1: "blue", 2: "red" });
  });

  it("leaves two different colours on their seats", () => {
    const colors = { 1: "green", 2: "blue" } as const;
    expect(resolveSeatColors(colors, second)).toEqual({
      1: "green",
      2: "blue",
    });
  });
});
