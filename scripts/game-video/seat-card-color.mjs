/**
 * Which seat colour a replay-page player card shows, read from the css filter
 * the page put on its pawn. Added in batch 202: in lab-2026-12-06-15 both
 * cards had one name and one skin, and only the colour told them apart.
 *
 * The page colours a pawn with colorFilterMap[pawnColor], the site's own map.
 * Chrome's computed style writes that filter in another form ("27%" becomes
 * "0.27"), so both sides are put in one form before they are compared.
 */
import { colorFilterMap } from "../../frontend/src/lib/player-colors.ts";

/**
 * A css filter list in one form: each function with its argument as a plain
 * number, percents as fractions ("invert(27%)" and "invert(0.27)" both give
 * "invert(0.27)"). Units other than % and deg are not in the site's map, so a
 * filter that uses one gives a key that matches no colour.
 */
export const filterKey = (filter) =>
  [
    ...String(filter).matchAll(
      /([a-z-]+)\(\s*(-?[\d.]+(?:e[-+]?\d+)?)(%|deg|[a-z]+)?\s*\)/g,
    ),
  ]
    .map(([, fn, n, unit]) => {
      const value = unit === "%" ? Number(n) / 100 : Number(n);
      const suffix = unit && unit !== "%" && unit !== "deg" ? unit : "";
      return `${fn}(${Number(value.toFixed(4))}${suffix})`;
    })
    .join(" ");

const KEYS = Object.entries(colorFilterMap).map(([color, filter]) => [
  color,
  filterKey(filter),
]);

/**
 * The site colour of a card (a list of layers with their computed `filter`),
 * or null when no layer carries a filter from the site's map, or two layers
 * carry different ones.
 */
export const cardColor = (card) => {
  const found = new Set();
  for (const layer of card.layers ?? []) {
    const key = filterKey(layer.filter ?? "");
    const hit = KEYS.find(([, k]) => k === key);
    if (hit) found.add(hit[0]);
  }
  return found.size === 1 ? [...found][0] : null;
};

/**
 * The two cards (top first) matched to seats by the colour each seat was
 * forced to (seatColors: playerId -> colour), or null when the match is not
 * certain: a card with no known colour, a colour no seat has, two seats with
 * one colour, or both cards on one seat.
 */
export const seatsByColor = (cards, seatColors) => {
  const ids = Object.keys(seatColors).map(Number);
  if (new Set(ids.map((id) => seatColors[id])).size !== ids.length) return null;
  const byCard = cards.map((card) => {
    const color = cardColor(card);
    const hits = ids.filter((id) => seatColors[id] === color);
    return hits.length === 1 ? hits[0] : null;
  });
  if (byCard.length !== 2 || !byCard[0] || !byCard[1]) return null;
  if (byCard[0] === byCard[1]) return null;
  return { top: byCard[0], bottom: byCard[1] };
};
