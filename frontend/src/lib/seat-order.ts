/**
 * Who sits where in a match on one device. The two people of a match keep their
 * number (0 is "You", 1 is "Also You") through all its games, and with it their
 * name, colour and points. Only their seats change: seat 1 starts, "You" have it
 * in the first game, and each rematch swaps them.
 */
import { resolvePlayerColorPair, type PlayerColor } from "@/lib/player-colors";
import type { PlayerId } from "../../../shared/domain/game-types";

/** The person on seat 1, then the person on seat 2. */
export type SeatOrder = [number, number];

export const FIRST_SEAT_ORDER: SeatOrder = [0, 1];

export const nextSeatOrder = ([first, second]: SeatOrder): SeatOrder => [
  second,
  first,
];

export const seatOfPerson = (order: SeatOrder, person: number): PlayerId =>
  order[0] === person ? 1 : 2;

/** When both have the same colour, the second person gets another one, on
 * whichever seat. */
export const resolveSeatColors = (
  colors: Record<PlayerId, PlayerColor>,
  order: SeatOrder,
): Record<PlayerId, PlayerColor> => {
  const ofPerson = resolvePlayerColorPair(
    colors[seatOfPerson(order, 0)],
    colors[seatOfPerson(order, 1)],
  );
  return seatOfPerson(order, 0) === 1
    ? ofPerson
    : { 1: ofPerson[2], 2: ofPerson[1] };
};
