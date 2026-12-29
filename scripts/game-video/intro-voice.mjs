/**
 * The opening's walks go with the voice (Nil, 2026-12-29, on
 * v-2026-12-26-2: "'bro plays blue' while drawing the bot's path, and 'bot
 * plays red' while drawing the bros path. going forward, always align those
 * animations and voice"). Bro's walk is the first one, whoever moves first,
 * and where the narrator's "vs" line names both sides, each walk and its
 * name start with the words of their side and are whole as those words end.
 *
 * The times come from the speech file of the line, so a new take brings its
 * own and no list carries a number for them.
 */
import {
  walkDrawSeconds,
  WALK_FADE_SECONDS,
  WALK_INTRO_HOLD_SECONDS,
} from "../../shared/domain/walk-animation.ts";
import { pauseSpans, speechSeconds } from "./narration.mjs";

/**
 * The players in the order of their walks: bro first, or else the first mover.
 * @param {number} first the first mover
 * @param {number} second
 * @param {(player: number) => string} nameOf
 */
export const introOrder = (first, second, nameOf) =>
  nameOf(second) === "Bro" ? [second, first] : [first, second];

const mention = (text, name, tail = "") =>
  text.search(new RegExp(`\\b(the )?${name}\\b${tail}`, "i"));

/**
 * The side that a line names first, as an index into `names`, or null when
 * it names none.
 * @param {string} text
 * @param {string[]} names
 */
export const firstNamed = (text, names) => {
  const at = names.map((n) => mention(text, n));
  const found = at.filter((i) => i >= 0);
  return found.length === 0 ? null : at.indexOf(Math.min(...found));
};

/**
 * Where the words of each side end and start in a line whose first sentence
 * says something of the one and then of the other ("bro plays blue, the bot
 * plays red."), in letters. Null for any other line ("bro's cat hunts the
 * bot's mouse" has no part for each).
 */
const parts = (text, names) => {
  const sentence = text.match(/^[^.!?]*/)[0];
  const [a, b] = names.map((n) => mention(sentence, n, "(?!'s)"));
  if (a < 0 || b <= a) return null;
  // The words of the second side can start before its name ("red is bro,
  // blue is the bot"): they start after the comma between the two.
  const comma = sentence.lastIndexOf(",", b);
  const second =
    comma > a ? comma + 1 + sentence.slice(comma + 1).search(/\S/) : b;
  return {
    firstEnd: sentence.slice(0, second).trimEnd().length,
    second,
    secondEnd: sentence.length,
  };
};

/** How far the letters put a word from its place, in seconds, about. */
const LETTERS_ERR = 0.1;
/**
 * The pause where words end, when the letters put that end at second `at`:
 * the one that is longest for its distance from there. A distance of more
 * than its own length and LETTERS_ERR is too far. Not the longest pause of
 * the line: in one take of "bro plays blue, the bot plays red" the closed
 * "t" of "bot" is 0.1 s and the comma 0.04 s.
 */
const pauseNear = (pauses, at) => {
  const worth = (p) => p.end - p.start - Math.max(0, p.start - at, at - p.end);
  const best = pauses.reduce(
    (a, b) => (a === null || worth(b) > worth(a) ? b : a),
    null,
  );
  return best && worth(best) > -LETTERS_ERR ? best : null;
};

/**
 * When the words of each side play in a "vs" line's speech file, in seconds
 * from its start; null for a line that does not name `names` one after the
 * other. `guessed`: a pause was not found, so its time is the letters'.
 * @param {string} text
 * @param {string[]} names the sides in the order of their walks
 * @param {Buffer} wav
 * @returns {{ firstEnd: number, second: number, secondEnd: number, guessed: boolean } | null}
 */
export const sideWords = (text, names, wav) => {
  const p = parts(text, names);
  if (!p) return null;
  const pauses = pauseSpans(wav);
  const total = speechSeconds(wav);
  const stopAt = (p.secondEnd / text.length) * total;
  const stop =
    p.secondEnd >= text.trimEnd().length - 1
      ? { start: total, end: total }
      : pauseNear(pauses, stopAt);
  const secondEnd = stop?.start ?? stopAt;
  // The comma, from the end of the sentence: the letters of one sentence
  // give its time closer than those of the whole line.
  const inSentence = (letter) => (letter / p.secondEnd) * secondEnd;
  // Inside the sentence only, so the second side's words never end before
  // they start.
  const comma = pauseNear(
    pauses.filter((q) => q.end < secondEnd),
    inSentence(p.firstEnd),
  );
  return {
    firstEnd: comma?.start ?? inSentence(p.firstEnd),
    second: comma?.end ?? inSentence(p.second),
    secondEnd,
    guessed: !stop || !comma,
  };
};

/**
 * introWalkPlan for walks that go with the voice: each starts with its
 * side's words and is drawn by their end. The first fades as the second has
 * drawn; the second stays for its hold, and for `nameSeconds`, the time its
 * side's name needs from its first frame.
 * @param {{ points: readonly unknown[] }[]} walks two
 * @param {{ firstEnd: number, second: number, secondEnd: number }} words
 * @param {{ from: number, nameSeconds: number }} o `from`: the second of the
 *   opening the line starts at
 * @returns {import("../../shared/domain/walk-animation.ts").WalkTiming[]}
 */
export const voicedWalkPlan = (walks, words, { from, nameSeconds }) => {
  const at = (s) => Math.max(0, from + s);
  const timing = (walk, start, end) => ({
    start,
    draw: Math.min(walkDrawSeconds(walk.points), end - start),
  });
  const first = timing(walks[0], at(0), at(words.firstEnd));
  const second = timing(walks[1], at(words.second), at(words.secondEnd));
  const drawn = second.start + second.draw;
  return [
    { ...first, fadeAt: drawn },
    {
      ...second,
      fadeAt:
        Math.max(drawn + WALK_INTRO_HOLD_SECONDS, second.start + nameSeconds) -
        WALK_FADE_SECONDS,
    },
  ];
};
