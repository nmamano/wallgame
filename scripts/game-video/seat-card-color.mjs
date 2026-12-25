/**
 * Which seat colour a replay-page player card shows, read from the pawn file
 * that the page drew on it. Added in batch 202: in lab-2026-12-06-15 both
 * cards had one name and one look, and only the colour told them apart.
 */
/**
 * The two cards (top first, each with its pawn's `color`) matched to seats by the colour each seat was
 * forced to (seatColors: playerId -> colour), or null when the match is not
 * certain: a card with no known colour, a colour no seat has, two seats with
 * one colour, or both cards on one seat.
 */
export const seatsByColor = (cards, seatColors) => {
  const ids = Object.keys(seatColors).map(Number);
  if (new Set(ids.map((id) => seatColors[id])).size !== ids.length) return null;
  const byCard = cards.map((card) => {
    const hits = ids.filter((id) => seatColors[id] === card.color);
    return hits.length === 1 ? hits[0] : null;
  });
  if (byCard.length !== 2 || !byCard[0] || !byCard[1]) return null;
  if (byCard[0] === byCard[1]) return null;
  return { top: byCard[0], bottom: byCard[1] };
};
