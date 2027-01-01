/**
 * One sentence per move, written by a model from that move's facts only, and
 * checked against them by code.
 *
 * THE FACTS. Each move gets a short list of facts, each with an id, written
 * here from facts.ts and labels.ts: who moved, what the move did, every
 * hunt's walk before and after, the engine's win chance and best move, the
 * label and the links. The model sees only these.
 *
 * THE MODEL writes the sentence and names the ids of the facts it used. It
 * does not choose the label or the strength (labels.ts does). One headless
 * `claude -p` call per game, Opus 5.5 (Nil: Opus 5.5 only for Wall Game work), with --strict-mcp-config and
 * --setting-sources project (office note of 2026-10-21: without them each run
 * loads 200+ connector tools) and no tools.
 *
 * THE CHECK (checkSentence) is code, not a second model. Every number, cell,
 * wall, player, pawn word and judgment word ("blunder", "save", "wins")
 * in the sentence must appear in the facts it cites; it cites only facts of
 * its own move and of linked moves; it says nothing about intent ("tries",
 * "panics"). A sentence that fails gets one retry with the reasons; if it
 * fails again, the move's own play fact stands in and is marked `fallback`.
 * A "from N to M" must be a before/after pair of a cited fact, in order,
 * and of the walk's owner when the clause names one ("Red's walk").
 * Label and tag words count only as whole words ("missed-punish" does not
 * say "punish").
 *
 * KNOWN GAPS of a word check (VR1, 2026-10-29). Apart from "from N to M",
 * numbers, cells and names are checked as a bag over the cited facts, not
 * bound to each other: a lone number under the wrong owner ("Blue's
 * walk is 4"), or a cell given to the wrong pawn, can pass. A "from N to
 * M" is bound to an owner only when "Red's walk" comes before it in
 * the same clause (cut at , ; :), so an owner named after the numbers, or
 * two owners joined by "and", leaves it unbound: there the other player's
 * pair can pass. The word lists (intent, colour,
 * judgment) are open: a new word for intent passes until it is listed. The
 * players are Red and Blue (seatColorsOf); a seat's own name is caught only
 * in the "Guest X" and "X Bot" forms. "walk" as a verb also needs its owner
 * ("Blue's cat walks").
 */
import { THREAT_WALK } from "../race-replay";
import type { PlayerId } from "../../../shared/domain/game-types";
import {
  boxedRoom,
  type Defence,
  type EngineFacts,
  type GameFacts,
  type HuntChange,
  type PlyFacts,
  seatColorsOf,
  type SeatColor,
} from "./facts";
import {
  isAnimal,
  isMoment,
  raceWords,
  type GameLabels,
  DEEP_WIN_TURNS,
  type Link,
  type MissedWin,
  type Pace,
} from "./labels";
import type { PlySeen } from "./vision";
import { COVERED_VARIANTS, TRIVIAL_SHARE, type ForcedWin } from "./forced-win";
import { siteMove, siteMoveNumber } from "../site-move.mjs";
import { dailySeatNames } from "../edl.mjs";

export const MODEL = "claude-opus-5-5";
export const MAX_WORDS = 35;

export interface Fact {
  id: string;
  text: string;
}

export interface PlySentence {
  ply: number;
  sentence: string;
  factIds: string[];
  /** The model's sentence failed the check twice; a fact stands in. */
  fallback: boolean;
  /** Why the last model sentence failed, if it did. */
  rejected: string[];
}

export interface GameSemantics {
  facts: GameFacts;
  labels: GameLabels;
  sentences: PlySentence[] | null;
  /** The image check (vision.ts) of each labelled ply; null without it. */
  seen: PlySeen[] | null;
}

/* ----------------------------------------------------------- the facts -- */

const pct = (x: number) => `${Math.round(x * 100)}%`;
const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;

const huntText = (h: HuntChange, names: Record<PlayerId, SeatColor>) => {
  const target =
    h.target.type === "home"
      ? `${names[h.hunter.player]}'s home`
      : `${names[h.target.player]}'s ${h.target.type}`;
  const who = `${names[h.hunter.player]}'s ${h.hunter.type} (on ${h.hunterTo})`;
  return h.before === h.after
    ? `${who} needs ${steps(h.after)} to reach ${target}, the same as before the move.`
    : `${who} needs ${steps(h.after)} to reach ${target}; before the move it needed ${h.before}.`;
};

const playText = (f: PlyFacts, names: Record<PlayerId, SeatColor>) => {
  const parts = [
    ...f.steps.map((s) => `moves the ${s.type} from ${s.from} to ${s.to}`),
    ...(f.walls.length === 0
      ? []
      : [
          `places ${f.walls.length === 1 ? "a wall" : "walls"} ${f.walls.join(" and ")}`,
        ]),
  ];
  return `Move ${f.moveNumber}: ${names[f.mover]} ${parts.join(" and ") || "plays " + f.notation}.`;
};

const linkText = (
  link: Link,
  ply: number,
  facts: GameFacts,
  names: Record<PlayerId, SeatColor>,
): string => {
  const at = (k: number) => facts.plies[k];
  const n = (k: number) => at(k).moveNumber;
  const chance = (k: number) => {
    const e = at(k).engine;
    return e
      ? ` (${names[at(k).mover]}'s win chance fell from ${pct(e.before)} to ${pct(e.after)})`
      : "";
  };
  const self = link.from === ply;
  switch (link.kind) {
    case "blunder-punish":
      return self
        ? `Move ${n(link.to)} by ${names[at(link.to).mover]} punishes this blunder.`
        : `This move punishes the blunder of move ${n(link.from)} by ${names[at(link.from).mover]}${chance(link.from)}.`;
    case "threat-save":
      return self
        ? `Move ${n(link.to)} by ${names[at(link.to).mover]} saves the mouse from this threat.`
        : `This move answers the threat of move ${n(link.from)}: a save.`;
    case "threat-escape":
      return self
        ? `On move ${n(link.to)} the mouse escapes this threat.`
        : `This move answers the threat of move ${n(link.from)}: an escape.`;
    case "sealed-capture":
      return self
        ? `From this move on the engine keeps ${names[at(ply).mover]} at 90% or more until the capture on move ${n(link.to)}.`
        : `The game was sealed on move ${n(link.from)}.`;
  }
};

/** The facts of one move, with ids "<ply>.<name>". */
export const factsOf = (
  facts: GameFacts,
  labels: GameLabels,
  ply: number,
): Fact[] => {
  const f = facts.plies[ply];
  const l = labels.plies[ply];
  const names = seatColorsOf(facts.game);
  const kind = (p: PlayerId) =>
    facts.game.seats.find((s) => s.playerOrder === p)?.kind ?? "player";
  const out: Fact[] = [];
  const add = (name: string, text: string) =>
    out.push({ id: `${ply}.${name}`, text });
  add("play", playText(f, names));
  add(
    "who",
    `${names[f.mover]} is ${kind(f.mover) === "official bot" ? "a bot" : kind(f.mover) === "guest" ? "a guest player" : "a player"}.`,
  );
  f.hunts.forEach((h, i) => add(`walk${i + 1}`, huntText(h, names)));
  const e = f.engine;
  if (e) {
    add(
      "engine",
      e.afterFromResult
        ? `The engine gave ${names[f.mover]} a ${pct(e.before)} win chance before this move; the move ends the game.`
        : `The engine gives ${names[f.mover]} a ${pct(e.before)} win chance before this move and ${pct(e.after)} after it.`,
    );
    if (e.playedBest) {
      add("best", "This move is the engine's top choice.");
    } else if (e.bestMove) {
      let what = `Instead of this move, the engine preferred ${bestInWords(e)}.`;
      if (e.bestWalks) {
        // Only a walk the best move makes better FOR THE MOVER says why it
        // is best: the other side's walk longer, or the mover's own shorter.
        // (A best move can also lengthen the mover's own walk, as a wall
        // that guards its mouse does; that alone would mislead.)
        const gains = f.hunts.flatMap((h, i) => {
          const best = e.bestWalks![i];
          const gain =
            h.hunter.player === f.mover ? h.after - best : best - h.after;
          return gain > 0 ? [{ h, best, gain }] : [];
        });
        const most = gains.sort((a, b) => b.gain - a.gain)[0];
        if (most) {
          const target =
            most.h.target.type === "home"
              ? "its home"
              : `${names[most.h.target.player]}'s ${most.h.target.type}`;
          what += ` With it, ${names[most.h.hunter.player]}'s ${most.h.hunter.type} would need ${steps(most.best)} to reach ${target}, not ${most.h.after}.`;
        }
      }
      add("best", what);
    }
  }
  if (l.tags.includes("box-in")) {
    const room = boxedRoom(f);
    const cats = room.hunters
      .map((h) => `${names[h.player]}'s ${h.type}`)
      .join(" or ");
    add(
      "box",
      `The ${f.walls.length === 1 ? "wall" : "walls"} ${f.walls.join(" and ")} box in ${names[room.target.player]}'s ${room.target.type}: the cells it reaches before ${cats} fall from ${room.before} to ${room.after}.`,
    );
  }
  add(
    "race",
    `The race before this move: ${raceWords(l.race.before, names)}; after it: ${raceWords(l.race.after, names)}.`,
  );
  if (l.ownWall) {
    add(
      "ownwall",
      `The wall ${l.ownWall.wall} between ${names[f.mover]}'s cat and the mouse is ${names[f.mover]}'s own, placed on move ${siteMoveNumber(l.ownWall.ply)}.`,
    );
  }
  if (f.defence === "wins-first" || f.defence === "two-actions") {
    const other: PlayerId = f.mover === 1 ? 2 : 1;
    add(
      "defence",
      f.defence === "wins-first"
        ? `${names[other]}'s own cat can reach ${names[f.mover]}'s mouse first, on ${names[other]}'s next move.`
        : `Only a full turn (two walls, or a wall and a step) keeps ${names[other]}'s mouse out of the cat's reach.`,
    );
  }
  if (f.defence === "no-answer") {
    const other: PlayerId = f.mover === 1 ? 2 : 1;
    add(
      "noescape",
      `After this move ${names[other]} has no move that keeps the mouse out of the cat's reach: ${names[f.mover]} can capture on the next move (a trap).`,
    );
  }
  if (l.huh) {
    const who = names[f.mover];
    add(
      "huh",
      l.huh.kind === "missed-capture"
        ? `${who}'s cat is ${steps(l.huh.walk)} from the mouse and can take it on this move, but ${who} does not take it.`
        : l.huh.kind === "ignored-threat"
          ? `The cat is ${steps(l.huh.walk)} from ${who}'s mouse, and the mouse can step out of its reach, but ${who} leaves the mouse where it is.`
          : l.huh.kind === "mouse-into-reach"
            ? `${who}'s mouse steps to ${steps(l.huh.walk)} from the cat, into its reach.`
            : l.huh.kind === "walk-away"
              ? `${who}'s cat was ${steps(l.huh.walk)} from the mouse and steps away from it, with no threat to answer.`
              : `${who}'s cat and ${who}'s mouse stand on the same cell.`,
    );
  }
  if (l.left) {
    const { hunter, target, before, after, answer } = l.left;
    const hunted = `${names[target.player]}'s ${target.type}`;
    add(
      "left",
      `Before this move ${names[hunter.player]}'s ${hunter.type} was ${steps(before)} from ${hunted}, close enough to take it on the next turn, and ${answer === "one-action" ? "a step or a wall" : "a full turn"} could keep it out of reach. After this move it is still ${steps(after)} away: the move leaves ${hunted} in reach.`,
    );
  }
  const tagText = l.tags.filter((t) => t !== l.label);
  add(
    "label",
    `Label: ${l.label}${tagText.length ? ` (also: ${tagText.join(", ")})` : ""}.`,
  );
  labels.links
    .filter((k) => k.from === ply || k.to === ply)
    .forEach((k, i) => add(`link${i + 1}`, linkText(k, ply, facts, names)));
  if (f.end) {
    const caught =
      f.hunts.find((h) => h.after === 0 && h.hunter.player === f.mover) ??
      f.hunts.find((h) => h.after === 0);
    const wins = f.end.winner
      ? `: ${names[f.end.winner]} wins`
      : f.end.reason === "one-move-rule"
        ? ", but the other cat could catch on its next move, so the one-move rule of that time makes the game a draw"
        : ": the game ends with no winner";
    add(
      "end",
      !caught
        ? `The game ends: ${f.end.winner ? `${names[f.end.winner]} wins` : "no winner"}.`
        : caught.hunter.player === f.mover
          ? `${names[f.mover]}'s ${caught.hunter.type} reaches ${caught.target.type === "home" ? "its home" : `${names[caught.target.player]}'s ${caught.target.type}`} (a capture)${wins}.`
          : `${names[f.mover]}'s ${caught.target.type} steps onto ${names[caught.hunter.player]}'s ${caught.hunter.type} (a capture)${wins}.`,
    );
  }
  return out;
};

/* ------------------------------------------------------------ the check -- */

const UNITS = (
  "zero one two three four five six seven eight nine ten eleven twelve " +
  "thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
).split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER_WORDS: Record<string, string> = { hundred: "100" };
UNITS.forEach((w, i) => (NUMBER_WORDS[w] = String(i)));
TENS.forEach((w, i) => (NUMBER_WORDS[w] = String(20 + 10 * i)));

/**
 * "one" is a count only before a unit ("one step", "one wall"); elsewhere
 * ("one of the walls") it is not checked.
 */
const ONE_COUNT =
  /\bone\s+(?:more\s+|extra\s+)?(?:step|move|wall|square|cell|turn|ply)s?\b/gi;

/**
 * The engine's best move in words, never its notation (Director, 2026-10-31:
 * "Cg5.>e7" reached a script): "a cat step to g5 and the wall >e7".
 */
const bestInWords = (e: EngineFacts): string => {
  const parts: string[] = [];
  const pawns = [...new Set(e.bestSteps.map((s) => s.pawn))];
  for (const pawn of pawns) {
    const cells = e.bestSteps.filter((s) => s.pawn === pawn).map((s) => s.to);
    parts.push(
      cells.length === 1
        ? `a ${pawn} step to ${cells[0]}`
        : `${pawn} steps to ${cells.join(" and ")}`,
    );
  }
  if (e.bestWalls.length > 0) {
    parts.push(
      `${e.bestWalls.length === 1 ? "the wall" : "the walls"} ${e.bestWalls.join(" and ")}`,
    );
  }
  return `${parts.join(" and ")}${e.bestWalls.length === 0 ? ", with no wall" : ""}`;
};

/** A pawn step in engine notation ("Cg5", "Md4"); a sentence says it in words. */
const PAWN_NOTATION = /\b[CMDE][a-l](?:1[0-2]|[1-9])\b/g;

/** A judgment word, and the stem a cited fact must hold for it. */
const JUDGMENTS: [RegExp, string][] = [
  [/\b(blunder\w*|mistake\w*|error\w*)\b/i, "blunder"],
  [/\bpunish\w*\b/i, "punish"],
  [/\b(sav(e|es|ed|ing)|rescu\w*)\b/i, "save"],
  [/\b(escap\w*|flee\w*|flees|fled)\b/i, "escape"],
  [/\b(threat\w*|danger\w*)\b/i, "threat"],
  [/\b(box(es|ed|ing)? in|boxed)\b/i, "box in"],
  [/\b(trap\w*|cage\w*|seal\w*|lock\w*)\b/i, "trap-closes|seal|box in"],
  [/\b(win|wins|won|winner|victory)\b/i, "wins"],
  [/\b(catch\w*|caught|captur\w*)\b/i, "capture"],
  // The two engine facts use distinct words (VR1 B2): "top choice" only on
  // the engine's own move, "preferred" only on another.
  [/\b(best|top choice|optimal|perfect|correct)\b/i, "top choice"],
  [
    /\b(miss\w*|skip\w*|ignor\w*|overlook\w*|instead of the engine)\b/i,
    "preferred",
  ],
  [/\b(turn(s|ed)? the game|turning point|flip\w*)\b/i, "turn"],
  [/\bstandoff\b/i, "standoff"],
];

/** Words about intent or feeling: the facts cannot show them. */
const INTENT =
  /\b(tr(y|ies|ied)|want\w*|hop(e|es|ed)|panic\w*|think\w*|thought|plan\w*|decid\w*|desperate\w*|smart\w*|genius|brilliant\w*|clever\w*|lucky|luck|finally|sneak\w*|confus\w*|scared|afraid|nervous|realiz\w*|forgot\w*|expect\w*|surpris\w*|intend\w*|aim\w*|sees?|saw|seen|know\w*|rush\w*|gives? up|gave up|notic\w*)\b/i;

const CELL = /(?<![\w>^])[>^]?[a-l](?:1[0-2]|[1-9])\b/gi;
/**
 * Red and Blue are the players, so this is also the check of a player's
 * name. Whole words only: "preferred" and "reduces" hold "red" (VR1,
 * 2026-12-28).
 */
const COLOURS =
  /\b(red|blue|green|yellow|orange|purple|pink|white|black|grey|gray|brown)\b/gi;
const wordsIn = (text: string, words: RegExp) =>
  new Set((text.match(words) ?? []).map((w) => w.toLowerCase()));

/** "Red's walk", "Blue's cat walk": the walk's owner is the first group. */
const WALK_OWNER = /\b(Red|Blue)'s (?:(?:cat|mouse|dog|elephant) )?walk/g;
/** The text before a "walk" that ends with its owner. */
const ENDS_WITH_OWNER =
  /\b(?:Red|Blue)'s (?:own )?(?:(?:cat|mouse|dog|elephant)(?:'s)? )?$/;

/**
 * Every "from N to M" a cited fact holds, as "N>M": a walk's before and
 * after, a win chance's before and after, and a best move's "would need X,
 * not Y" (from Y to X).
 */
const citedPairs = (texts: string[]): Map<string, Set<string>> => {
  const pairs = new Map<string, Set<string>>();
  for (const text of texts) {
    // A walk fact starts with its hunter's owner; a best-move fact names
    // the owner after "With it, ". A win-chance pair has no walk owner ("").
    const owner =
      /^(.+?)'s \w+ \(on /.exec(text)?.[1] ??
      /With it, (.+?)'s \w+ would need/.exec(text)?.[1] ??
      "";
    const add = (re: RegExp, from: number, to: number) => {
      for (const m of text.matchAll(re)) {
        const key = `${m[from]}>${m[to]}`;
        const owners = pairs.get(key) ?? new Set<string>();
        owners.add(owner);
        pairs.set(key, owners);
      }
    };
    add(
      /needs (\d+) steps? to reach [^;.]*; before the move it needed (\d+)/g,
      2,
      1,
    );
    add(/(\d+)% win chance before this move and (\d+)% after/g, 1, 2);
    add(/from (\d+)% to (\d+)%/g, 1, 2);
    add(/ fall from (\d+) to (\d+)\./g, 1, 2);
    add(/would need (\d+) steps? to reach [^,.]*, not (\d+)/g, 2, 1);
  }
  return pairs;
};

/**
 * The player a sentence gives a percent to, in the clause before it: "Red's
 * win chance falls from", "drops Red from 77% to", "gives Red only". A bare
 * name after "against", "to" or "by" is the other side, not the owner.
 */
const CHANCE_OWNER =
  /\b(Red|Blue)(?:'s (?:win )?chance\b|(?<!\b(?:[Aa]gainst|to|by) (?:Red|Blue))(?= (?:(?:a|at|only|from|to|\d+%) )*$))/g;

/**
 * The win chances of the cited facts, as "<player> <percent>". The facts name
 * the player before its percents ("gives Red a 77% ... and 21% after it").
 */
const citedChances = (texts: string[]): Set<string> =>
  new Set(
    texts.flatMap((text) =>
      [...text.matchAll(/\d+%/g)].map((m) => {
        const named = text.slice(0, m.index).match(/\b(?:Red|Blue)\b/g);
        return `${named?.at(-1)} ${m[0]}`;
      }),
    ),
  );

const PAWN = /\b(cat|cats|mouse|mice|home|dog|elephant)\b/gi;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A cited fact holds `stem` as a word of its own: "punish" in "punishes the
 * blunder", not in the tag "missed-punish" (VR1, 2026-10-29).
 */
const saysWord = (citedLower: string, stem: string) =>
  new RegExp(`(?<![a-z-])${escapeRegExp(stem)}`).test(citedLower);

/** Reasons the sentence breaks the rules; [] when it passes. */
export const checkSentence = (
  sentence: string,
  factIds: string[],
  allowed: Fact[],
): string[] => {
  const reasons: string[] = [];
  const byId = new Map(allowed.map((f) => [f.id, f.text]));
  for (const id of factIds) {
    if (!byId.has(id))
      reasons.push(
        `cites ${id}, which is not a fact of this move or a linked move`,
      );
  }
  const cited = factIds.flatMap((id) => byId.get(id) ?? []).join(" ");
  const citedLower = cited.toLowerCase();
  const words = sentence.trim().split(/\s+/);
  if (words.length > MAX_WORDS)
    reasons.push(`has ${words.length} words; at most ${MAX_WORDS}`);
  if (/[.!?]\s+\S/.test(sentence.trim()))
    reasons.push("is more than one sentence");
  for (const m of sentence.matchAll(PAWN_NOTATION))
    reasons.push(`uses engine notation ${m[0]}; say the pawn step in words`);
  // Numbers: digits, percents and number words.
  // A cell's digits ("a1") are no number.
  const citedNumbers = new Set(cited.replace(CELL, " ").match(/\d+/g) ?? []);
  const textNoCells = sentence.replace(CELL, " ");
  for (const n of textNoCells.match(/\d+/g) ?? []) {
    if (!citedNumbers.has(n))
      reasons.push(`the number ${n} is not in the cited facts`);
  }
  for (const w of sentence.toLowerCase().match(/\b[a-z]+\b/g) ?? []) {
    const n = NUMBER_WORDS[w];
    if (n !== undefined && w !== "one" && !citedNumbers.has(n)) {
      reasons.push(`"${w}" (${n}) is not in the cited facts`);
    }
  }
  for (const one of sentence.matchAll(ONE_COUNT)) {
    if (!citedNumbers.has("1"))
      reasons.push(`"${one[0]}" (1) is not in the cited facts`);
  }
  // A "from N to M" must be one of the cited before/after pairs, in that
  // direction (VR1, 2026-10-29: a bag of numbers lets "3 to 8" pass for 8
  // to 3).
  // And the pair is that walk's: "Red's walk from 6 to 4" needs a
  // 6 -> 4 of Red's own walk fact (VR1, 2026-10-29: owner swaps).
  const citedTexts = factIds.flatMap((id) => byId.get(id) ?? []);
  const pairs = citedPairs(citedTexts);
  for (const m of sentence.matchAll(/\bfrom (\d+)%?(?: steps?)? to (\d+)/gi)) {
    const owners = pairs.get(`${m[1]}>${m[2]}`);
    if (!owners) {
      reasons.push(`"${m[0]}" is not a before/after pair of the cited facts`);
      continue;
    }
    const clause = sentence.slice(0, m.index).split(/[,;:]/).at(-1) ?? "";
    const named = [...clause.matchAll(WALK_OWNER)].at(-1)?.[1];
    if (named !== undefined && !owners.has(named))
      reasons.push(`"${m[0]}" is not ${named}'s walk in the cited facts`);
  }
  // A win chance belongs to the player it stands under (VR1, 2026-12-28).
  const chances = citedChances(citedTexts);
  for (const m of sentence.matchAll(/\d+%/g)) {
    const clause = sentence.slice(0, m.index).split(/[,;:]/).at(-1) ?? "";
    const named = [...clause.matchAll(CHANCE_OWNER)].at(-1)?.[1];
    if (named !== undefined && !chances.has(`${named} ${m[0]}`))
      reasons.push(`${m[0]} is not ${named}'s win chance in the cited facts`);
  }
  // Cells and walls.
  const citedCells = new Set(
    (cited.match(CELL) ?? []).map((c) => c.toLowerCase()),
  );
  for (const c of sentence.match(CELL) ?? []) {
    if (!citedCells.has(c.toLowerCase()))
      reasons.push(`${c} is not in the cited facts`);
  }
  // Pawn words.
  for (const p of sentence.match(PAWN) ?? []) {
    const base = p
      .toLowerCase()
      .replace(/^cats$/, "cat")
      .replace(/^mice$/, "mouse");
    if (!citedLower.includes(base))
      reasons.push(`"${p}" is not in the cited facts`);
  }
  // A colour, so a player too, must be in the cited facts.
  const citedColours = wordsIn(cited, COLOURS);
  for (const colour of new Set(sentence.match(COLOURS) ?? [])) {
    if (!citedColours.has(colour.toLowerCase()))
      reasons.push(`"${colour}" is not in the cited facts`);
  }
  // A seat's own name ("Guest Ferret", "Normal Bot"), or "Red Bot".
  for (const name of sentence.match(
    /\bGuest [A-Z][a-z]+\b|\b[A-Z][a-z]+ Bot\b/g,
  ) ?? []) {
    reasons.push(`"${name}" is not a player: the players are Red and Blue`);
  }
  // A walk names its owner (Wall Game PM, 2026-10-29: "the walk at 4
  // steps" left the reader to guess whose): "Red's walk" or "Red's cat
  // walk", never "the walk" or "its walk".
  for (const walk of sentence.matchAll(/\bwalks?\b/gi)) {
    if (!ENDS_WITH_OWNER.test(sentence.slice(0, walk.index))) {
      reasons.push(
        `"${walk[0]}" must follow its owner ("Red's walk" or "Blue's walk")`,
      );
    }
  }
  // Judgment words.
  const plain = sentence.replace(/\bwin chance\b/gi, "chance");
  for (const [word, stems] of JUDGMENTS) {
    const hit = word.exec(plain);
    if (!hit) continue;
    // A self-trap lets the sentence say the mover trapped its own cat, not
    // that it trapped the other side (VR1, 2026-10-29).
    // The own cat must be the trap's object, right after the verb.
    if (
      stems.startsWith("trap") &&
      saysWord(citedLower, "self-trap") &&
      /\b(?:trap\w*|cage\w*|box(?:es|ed)? in|lock\w*)\s+(?:(?:its|their) own\b|itself\b|themselves\b)/i.test(
        sentence,
      )
    )
      continue;
    if (!stems.split("|").some((s) => saysWord(citedLower, s))) {
      reasons.push(
        `"${hit[0]}" needs a cited fact that says ${stems.replaceAll("|", " or ")}`,
      );
    }
  }
  const intent = INTENT.exec(sentence);
  if (intent)
    reasons.push(
      `"${intent[0]}" is about intent or feeling, which the facts cannot show`,
    );
  return reasons;
};

/* ------------------------------------------------------------ the model -- */

const PROMPT = `You write ONE sentence per move of a Wall Game match, for the people who edit short videos of it.
Wall Game: each player has a cat and a mouse. A cat wins by reaching the other player's mouse. On a turn a player does two actions: pawn steps and/or walls. Walls make paths longer. "Steps" is the shortest walk around the walls.

Rules:
- Use ONLY the facts given for that move. No fact, no claim. Never guess intent or feelings.
- The sentence says what the move MEANS for the game, in the spirit of its "Label" fact. Do not just list the steps.
  - blunder/turn: say what went wrong, from the engine's best move (e.g. the wall it skipped) or from the linked move that punishes it (what that move then did). With a "left" fact, say first whose pawn stays in reach of whose, in how many steps: that is what a viewer sees.
  - punish/save/escape/threat/detour: say what the move does to the walk (from N to M steps), and to whom.
  - quiet: plain and short.
- Simple English, present tense, at most 30 words, one sentence. Name who acts. Use digits for numbers.
- Write cells and walls exactly as in the facts (c5, ^a1, >e4). The players are Red and Blue: use these names with a capital letter, and no other name.
- Name the owner of every walk: "Red's walk" or "Blue's cat walk", never "the walk" or "its walk".
- Words like blunder, punish, save, escape, threat, trap, wins, capture: use them only when a fact you cite says so. Say "best" only when a cited fact says "top choice"; say "skips" or "misses" only when a cited fact says the engine "preferred" another move.
- "from N to M" must be a before/after pair of a cited fact, in that order.
- If the move has a "box" fact (its label or tags say box-in), the sentence names the box: the walls and whose mouse they box in.
- factIds: the ids of every fact your sentence uses (numbers, cells, names, words). Cite enough.

Return JSON: {"sentences": [{"ply": <ply>, "sentence": "...", "factIds": ["..."]}]}, one entry per move given.`;

const SCHEMA = {
  type: "object",
  properties: {
    sentences: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ply: { type: "integer" },
          sentence: { type: "string" },
          factIds: { type: "array", items: { type: "string" } },
        },
        required: ["ply", "sentence", "factIds"],
      },
    },
  },
  required: ["sentences"],
};

interface ModelSentence {
  ply: number;
  sentence: string;
  factIds: string[];
}

/** One headless model call; returns its structured output. */
export const askModel = (input: string): ModelSentence[] => {
  const proc = Bun.spawnSync({
    cmd: [
      "claude",
      "-p",
      "--model",
      MODEL,
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--tools",
      "",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(SCHEMA),
    ],
    stdin: Buffer.from(input),
    cwd: "/tmp",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `claude -p failed: ${proc.stderr.toString().slice(0, 500)}`,
    );
  }
  const reply = JSON.parse(proc.stdout.toString()) as {
    is_error?: boolean;
    structured_output?: { sentences: ModelSentence[] };
    total_cost_usd?: number;
  };
  if (reply.is_error || !reply.structured_output) {
    throw new Error(`claude -p gave no structured output`);
  }
  console.error(`model call: $${(reply.total_cost_usd ?? 0).toFixed(2)}`);
  return reply.structured_output.sentences;
};

/** The facts a move's sentence may cite: its own and its linked moves'. */
const allowedFacts = (
  all: Fact[][],
  labels: GameLabels,
  ply: number,
): Fact[] => {
  const linked = labels.links.flatMap((k) =>
    k.from === ply ? [k.to] : k.to === ply ? [k.from] : [],
  );
  return [ply, ...linked].flatMap((k) => all[k]);
};

export const writeSentences = (
  facts: GameFacts,
  labels: GameLabels,
  ask: (input: string) => ModelSentence[] = askModel,
): GameSemantics => {
  const all = facts.plies.map((_, ply) => factsOf(facts, labels, ply));
  const names = seatColorsOf(facts.game);
  const request = (plies: number[], notes: Map<number, string[]>) =>
    `${PROMPT}\n\nMOVES:\n${JSON.stringify(
      plies.map((ply) => ({
        ply,
        facts: allowedFacts(all, labels, ply),
        ...(notes.has(ply) ? { yourLastSentenceFailed: notes.get(ply) } : {}),
      })),
      null,
      1,
    )}`;
  const result = new Map<number, PlySentence>();
  let todo = facts.plies.map((f) => f.ply);
  let notes = new Map<number, string[]>();
  for (let attempt = 0; attempt < 2 && todo.length > 0; attempt++) {
    const answers = new Map(ask(request(todo, notes)).map((a) => [a.ply, a]));
    const failed = new Map<number, string[]>();
    for (const ply of todo) {
      const a = answers.get(ply);
      const reasons = a
        ? checkSentence(a.sentence, a.factIds, allowedFacts(all, labels, ply))
        : ["no sentence returned"];
      // A box-in must be told (Nil, 2026-10-29: the boxed mouse drew no
      // attention): the sentence cites the move's box fact, and SAYS it
      // (VR1, 2026-10-29): a box word or a wall of the box in its text.
      const box = `${ply}.box`;
      if (a && all[ply].some((f) => f.id === box)) {
        if (!a.factIds.includes(box))
          reasons.push(`does not tell the box-in (cite ${box})`);
        // A box word, or a wall of the box with the boxed mouse's owner
        // (VR1, 2026-10-30: a wall alone does not tell a box-in).
        const room = boxedRoom(facts.plies[ply]);
        const owner = names[room.target.player];
        const says =
          /\b(box(es|ed|ing)? in|boxed)\b/i.test(a.sentence) ||
          (facts.plies[ply].walls.some((w) => a.sentence.includes(w)) &&
            a.sentence.includes(`${owner}'s mouse`));
        if (!says)
          reasons.push(
            `does not say the box-in ("box in" or its walls ${facts.plies[ply].walls.join(", ")})`,
          );
      }
      if (a && reasons.length === 0) {
        result.set(ply, {
          ply,
          sentence: a.sentence,
          factIds: a.factIds,
          fallback: false,
          rejected: [],
        });
      } else {
        failed.set(
          ply,
          reasons.map((r) => (a ? `"${a.sentence}": ${r}` : r)),
        );
      }
    }
    todo = [...failed.keys()];
    notes = failed;
  }
  for (const ply of todo) {
    const play = all[ply][0];
    result.set(ply, {
      ply,
      sentence: play.text,
      factIds: [play.id],
      fallback: true,
      rejected: notes.get(ply) ?? [],
    });
  }
  return {
    facts,
    labels,
    sentences: facts.plies.map((f) => result.get(f.ply)!),
    seen: null,
  };
};

/* ------------------------------------------------------------- the table -- */

/**
 * The pace in one line (C46, C56, C69, C73): the board moments, the first
 * one, the race lead changes, the biggest walk jump, the longest quiet
 * run; with a vision check, the seen moves too.
 */
export const paceLine = (
  pace: Pace,
  seen: PlySeen[] | null,
  colors: Record<PlayerId, SeatColor>,
): string => {
  const jump = pace.biggestJump;
  const first = pace.moments[0];
  const q = pace.longestQuiet;
  const parts = [
    first === undefined
      ? "no board moment"
      : `${pace.moments.length} board ${pace.moments.length === 1 ? "moment" : "moments"}; the first at ${siteMove(first)} (ply ${first})`,
    pace.leadChanges.length === 0
      ? "the race lead never changes"
      : pace.leadChanges.length === 1
        ? `the race lead changes once (ply ${pace.leadChanges[0]})`
        : `the race lead changes ${pace.leadChanges.length} times (plies ${pace.leadChanges.join(", ")})`,
    jump === null
      ? "biggest walk jump: none"
      : `biggest walk jump: ${colors[jump.mover === 1 ? 2 : 1]} ${jump.before} -> ${jump.after} at ply ${jump.ply} (move ${siteMove(jump.ply)}, by ${colors[jump.mover]})`,
    q === null
      ? "no quiet run"
      : `the longest quiet run plies ${q.from}-${q.to} (${q.to - q.from + 1} plies)`,
  ];
  if (seen) {
    const yes = seen.filter((x) => x.seen).map((x) => x.ply);
    parts.push(
      `seen ${yes.length} of ${seen.length} checked${yes.length ? `, the first seen at ply ${Math.min(...yes)}` : ""}`,
    );
  }
  return `Pace: ${parts.join("; ")}`;
};

/**
 * The missed wins of a game in one line (C78, the puzzle ending), with the
 * deep check's verdict: "Missed wins: ply 38 (move 20., Red)
 * 98% -> 0%, confirmed: a 3-turn win" or "Missed wins: none".
 */
export const missedWinLine = (
  missed: MissedWin[],
  colors: Record<PlayerId, SeatColor>,
): string => {
  if (missed.length === 0) return "Missed wins: none";
  const one = (m: MissedWin) => {
    const head = `ply ${m.ply} (move ${siteMove(m.ply)}, ${colors[m.mover]}) ${pct(m.before)} -> ${pct(m.after)}`;
    if (m.deep === null) return `${head}, not checked (--deep)`;
    if (m.confirmed) return `${head}, confirmed: a ${m.winTurn}-turn win`;
    const d = m.deep;
    const deep = `deep ${d.before === null ? "?" : pct(d.before)} -> ${d.after === null ? "?" : pct(d.after)}`;
    const play =
      m.winTurn === null
        ? `no win for ${colors[m.mover]} in ${DEEP_WIN_TURNS.max} turns`
        : `a ${m.winTurn}-turn win`;
    return `${head}, not confirmed (${deep}, ${play})`;
  };
  return `Missed wins: ${missed.map(one).join("; ")}`;
};

/**
 * C87 (Nil, 2026-11-27, on Kqbe ply 14: "red is clearly winning, there's no
 * risk of losing"): a missed forced win is a puzzle only when the played
 * move put the game at risk: after it the mover's engine win chance is this
 * or less. The played move only (the Director, 2026-11-27): a game the
 * mover lost later by another move does not count (KL-hqILb 12: 97% -> 93%).
 */
export const PUZZLE_RISK_AFTER = 0.5;

export type PuzzleGate =
  | { known: false }
  | {
      known: true;
      /** The mover's engine win chance before and after the played move. */
      before: number;
      after: number;
      pass: boolean;
      why: "drop" | "still winning";
    };

/** The C87 puzzle gate of a missed forced win (engine scores needed). */
export const puzzleGate = (facts: GameFacts, f: ForcedWin): PuzzleGate => {
  const engine = facts.plies[f.ply]?.engine ?? null;
  if (engine === null) return { known: false };
  const { before, after } = engine;
  const pass = after <= PUZZLE_RISK_AFTER;
  return {
    known: true,
    before,
    after,
    pass,
    why: pass ? "drop" : "still winning",
  };
};

/**
 * The plies whose forced-win search can give a puzzle: the gate reads only
 * the engine's chance after the played move, so a ply above the line fails
 * whatever the search finds (cycle 9: measured 2026-11-29 on the PASS games
 * of 11-26..11-28, 684 plies, it skips 97.5% of the search's CPU and no
 * PASS). With no engine scores every ply can.
 */
export const puzzlePlies = (facts: GameFacts): number[] =>
  facts.plies
    .map((p, ply) => ({ e: p.engine, ply }))
    .filter(({ e }) => e === null || e.after <= PUZZLE_RISK_AFTER)
    .map(({ ply }) => ply);

const gateWords = (g: PuzzleGate): string => {
  if (!g.known) return "puzzle not known (no engine scores)";
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const verdict = {
    drop: "PASS (the move cost the win)",
    "still winning": "FAIL (no risk: still winning after the move)",
  }[g.why];
  return `win chance ${pct(g.before)} -> ${pct(g.after)}, puzzle ${verdict}`;
};

/**
 * The forced wins of a game in one line (forced-win.ts): each ply where the
 * side to move had a forced capture in 2-3 turns and did not play a winning
 * move, with the count of winning first moves (few = a real puzzle) and the
 * C87 puzzle gate (the mover's win chance before and after the move).
 */
export const forcedWinLine = (
  facts: GameFacts,
  colors: Record<PlayerId, SeatColor>,
): string => {
  const forced = facts.forced;
  if (forced === null) return "Forced wins: not searched (--forced)";
  if (
    forced.some((f) => !f.covered) ||
    !COVERED_VARIANTS.includes(facts.game.variant)
  )
    return `Forced wins: not covered for ${facts.game.variant}`;
  const stored = new Set(forced.map((f) => f.ply));
  const can = new Set(puzzlePlies(facts));
  const skipped = facts.plies.filter(
    (_, ply) => !stored.has(ply) && !can.has(ply),
  ).length;
  const searched = `${forced.length} of ${facts.game.moves.length} plies searched${skipped > 0 ? `; ${skipped} skipped: the mover stays above ${Math.round(PUZZLE_RISK_AFTER * 100)}% after the move, no puzzle (C87)` : ""}`;
  const unknown = forced.filter((f) => f.timedOut).map((f) => f.ply);
  const tail = `${unknown.length > 0 ? `; not known (time cap): ${unknown.length === 1 ? "ply" : "plies"} ${unknown.join(", ")}` : ""} (${searched})`;
  const missed = forced.filter(
    (f) => f.turns !== null && f.playedVerdict !== "found",
  );
  if (missed.length === 0) return `Forced wins: none missed${tail}`;
  const verdict = {
    delayed: "delayed it (still wins in 3)",
    lost: "lost it",
    unknown: "lost or delayed it (time cap)",
  } as const;
  const one = (f: ForcedWin) => {
    const share = f.winningCount / f.legalCount;
    const moves =
      f.winning && !f.countCapped ? ` (${f.winning.join(", ")})` : "";
    const count = `${f.countCapped ? "at least " : ""}${f.winningCount} of ${f.legalCount}`;
    return `ply ${f.ply} (move ${siteMove(f.ply)}, ${colors[f.mover]} to move) a ${f.turns}-turn win, ${count} first moves win${moves}${share >= TRIVIAL_SHARE ? ", trivial" : ""}; played ${f.played}: ${verdict[f.playedVerdict as keyof typeof verdict]}; ${gateWords(puzzleGate(facts, f))}`;
  };
  return `Forced wins: ${missed.map(one).join("; ")}${tail}`;
};

/** C83 (2): a shown huh of the winner this close to the end is out. */
export const HUH_END_PLIES = 6;

/**
 * How the game ends, as a viewer sees it (Wall Game PM, cycle 13): the
 * Director varies endings across days. The Normal v Normal lab games kept
 * ending as a start-trap at a1, a twin of cvVb5yki (posted 12-04) and of
 * lab-2026-12-06-15 (posted 12-08). Board facts only, no engine.
 * - start-trap: the winner's last board trap (no-escape) holds to the
 *   capture: each winner move from it on leaves the other side no answer
 *   (it may wait, even miss the capture; VR1 N3, 2026-12-08: 38 of 44
 *   stored traps that end 5+ plies later hold). The mouse never left its
 *   start cell;
 * - run-trap: the same, on a mouse that moved during the game;
 * - start-catch, run-catch: the capture with no trap before it;
 * - walk-in: the loser's own last move takes its mouse onto the winner's
 *   cat; OUT when no trap held before it (marksOut, C28). Cycle 15, VR1 N1 of cycle 13: 123 of 1,706
 *   stored scans, 4 of 71 December PASS games, 2 of 33 posted videos);
 * - goal: a cat reaches its home cell (Classic);
 * - resignation, timeout; other: any other end (a draw, the one-move rule).
 */
export type EndingKind =
  | "walk-in"
  | "start-trap"
  | "run-trap"
  | "start-catch"
  | "run-catch"
  | "goal"
  | "resignation"
  | "timeout"
  | "other";

export interface Ending {
  kind: EndingKind;
  /** The caught mouse's cell (a capture), or the cat's home cell (goal). */
  cell: string | null;
  /**
   * A capture or goal: the loser's best walk to a win at the end (its cat
   * to the winner's mouse, or to its home). At THREAT_WALK or less the
   * line says "photo finish": the loser was one turn short.
   */
  loserWalk: number | null;
  /**
   * A walk-in only: the winner's last board trap (no-escape) held to the
   * walk-in, so the board shows why the mouse walks onto the cat (C28: a
   * mouse that "walks into the cat with no reason the board shows" drops;
   * Nil approved FL5LGP6a and 6eLdTxTn, both trapped first).
   */
  heldTrap?: boolean;
}

export const gameEnding = (facts: GameFacts, labels: GameLabels): Ending => {
  const reason = facts.game.result.reason;
  const plies = facts.plies;
  const last = plies[plies.length - 1];
  const winner = facts.winner;
  // A win on the board: a cat on the other side's mouse, or on its own
  // home cell (Classic).
  const wins = (h: HuntChange) =>
    h.target.type === "home" ||
    (h.hunter.type === "cat" &&
      h.target.type === "mouse" &&
      h.target.player !== h.hunter.player);
  const won = last?.hunts.find((h) => wins(h) && h.after === 0);
  if (
    reason !== "capture" ||
    last === undefined ||
    winner === null ||
    won === undefined
  ) {
    const kind: EndingKind =
      reason === "resignation" || reason === "timeout" ? reason : "other";
    return { kind, cell: null, loserWalk: null };
  }
  const loserWalk = Math.min(
    ...last.hunts
      .filter((h) => h.hunter.player !== winner && wins(h))
      .map((h) => h.before),
  );
  const walk = Number.isFinite(loserWalk) ? loserWalk : null;
  if (won.target.type === "home") {
    return { kind: "goal", cell: won.targetTo, loserWalk: walk };
  }
  const caught = won.target;
  const closes = labels.plies
    .filter((l) => l.mover === winner && l.tags.includes("no-escape"))
    .map((l) => l.ply);
  const from = closes.length > 0 ? Math.max(...closes) : null;
  const trap =
    from !== null &&
    plies
      .slice(from, plies.length - 1)
      .every((f) => f.mover !== winner || f.defence === "no-answer");
  // The loser's own last move takes its mouse onto the cat (6eLdTxTn 26).
  if (last.mover !== winner && won.targetFrom !== won.targetTo) {
    return {
      kind: "walk-in",
      cell: won.targetTo,
      loserWalk: walk,
      heldTrap: trap,
    };
  }
  const moved = plies.some((f) =>
    f.hunts.some(
      (h) =>
        h.target.player === caught.player &&
        h.target.type === caught.type &&
        h.targetFrom !== h.targetTo,
    ),
  );
  const kind: EndingKind = trap
    ? moved
      ? "run-trap"
      : "start-trap"
    : moved
      ? "run-catch"
      : "start-catch";
  return { kind, cell: won.targetTo, loserWalk: walk };
};

/** The loser was one turn short at the end (its walk THREAT_WALK or less). */
export const photoFinish = (e: Ending): boolean =>
  e.loserWalk !== null && e.loserWalk <= THREAT_WALK;

/**
 * Cycle 16: the story skeleton of a capture, for the Director's C84 family
 * read (2026-12-15/16). INFO, no rule: the families are the Director's call.
 */
/**
 * Cycle 17: the C84 story families the code can name (the Director,
 * 2026-12-17/18). Measured 2026-12-20 against the Director's by-eye calls
 * on 24 held or picked games of 12-16..12-19: race 11 of 12 called, none
 * extra; save-then-hunt 4 of 4 called, 1 extra (_8bwMUXL, called a
 * fortress).
 * The TIG line ("saves, then the cat gets in anyway") is not named: no
 * count of saves and threats matched the calls (1 of 5).
 * Own-wall ("bro trapped himself") is not named either (cycle 18, Wall Game
 * PM, 2026-12-23): 87% of 587 stored traps open when the loser's walls are
 * taken off, so own walls are part of most traps. On held-out videos the old
 * mark found 7 of 9 own-wall stories and also fired on 24 of 34 other traps;
 * the narrowest rule found 5 and fired on 15. The wall count stays.
 */
export type StoryFamily = "race" | "save-then-hunt" | "walk-back" | "siege";

/** Save-then-hunt: the save starts at this walk or less (kMg: 1 -> 11). */
export const SAVE_HUNT_FROM = 3;
/** Save-then-hunt: the save adds this much walk or more. */
export const SAVE_HUNT_RISE = 6;
/** Walk-back: the walls add this much walk or more to a cat at THREAT_WALK. */
export const WALK_BACK_RISE = 8;
/** Siege: the loser has this many walls or more on one grid line. */
export const SIEGE_WALLS = 5;
/** Siege and wall duel: a wall that adds this much walk is a big wall. */
export const BIG_WALL_RISE = 4;
/** Wall duel: one side answers the other's big wall within this many plies. */
export const DUEL_ANSWER_PLIES = 3;

/** A cat close to the mouse is walled out, and the same cat comes back. */
export interface WalkBack {
  /** The ply of the walls. */
  turn: number;
  before: number;
  after: number;
  /** The ply where that cat is at THREAT_WALK or less again. */
  back: number;
}

/** The loser's long wall line, and the winner's cat that goes round its end. */
export interface Siege {
  /** The grid line: ">c" is the line right of column c, "^4" above row 4. */
  line: string;
  /** The loser's walls on it when the cat goes round. */
  walls: number;
  /** The ply where the cat goes round the end. */
  round: number;
}

export interface StorySkeleton {
  /**
   * The walls on the four sides of the caught mouse's cell, by who built
   * them (lab-2026-12-10-10: the loser's wall and the winner's one wall;
   * lab-2026-12-16-13: the loser's two). A count, no family. For a walk-in
   * after a held trap, the cell where the mouse stood when the trap closed
   * (the Director, 2026-12-17, lab-2026-12-17-31: a3, not the cat's a4).
   */
  sealWalls: { loser: number; winner: number };
  /**
   * A photo finish where the loser's last move places no wall: it races its
   * cat and the winner's cat eats first (lab-2026-12-09-10, Z7LqQ38t,
   * lab-2026-12-16-05). Measured 2026-12-17 on the 55 PASS games of
   * 12-10..12-16: at a photo finish such a move is always the engine's loss.
   */
  loserRaced: boolean;
  /**
   * The C84 families, INFO for the Director's twin check:
   * - race: loserRaced, whatever the capture kind (lab-2026-12-17-09, a
   *   trap, was called race on 2026-12-18);
   * - save-then-hunt: no photo finish, and the winner once saved its own
   *   mouse from SAVE_HUNT_FROM or less by SAVE_HUNT_RISE or more with a
   *   save or a punish (kMgQlvpa 11: 1 -> 11; 6rF9uQVH 12: 2 -> 14);
   * - walk-back and siege: the two fields below (the Director, 2026-12-26).
   * A game can have more than one; the Director says which one its story
   * tells.
   */
  families: StoryFamily[];
  /**
   * A cat at THREAT_WALK or less is walled out by WALK_BACK_RISE or more,
   * walks back, and wins or ends THREAT_WALK short (lab-2026-12-24-44 24:
   * 2 -> 10, back at 37). The last such turn.
   */
  walkBack: WalkBack | null;
  /**
   * The loser's SIEGE_WALLS or more walls on one line push the winner's cat
   * away, and that cat goes round an end of the line (3IDHT0zF: c1-c6, round
   * it at 17).
   */
  siege: Siege | null;
  /**
   * INFO, no family (the Director, 2026-12-26): the plies of the labelled big
   * walls when both sides build them, 3 or more in all, one of them answers
   * the other side's within DUEL_ANSWER_PLIES, and the lead changes in the
   * last third (lab-2026-12-19-41: 12, 15, 26). Null without a duel.
   */
  wallDuel: number[] | null;
}

/** How a player's walls changed the walk of the other player's cat. */
interface WallPush {
  ply: number;
  /** The player whose cat is pushed. */
  cat: 1 | 2;
  before: number;
  after: number;
}

const catHunt = (p: PlyFacts, player: number) =>
  p.hunts.find(
    (h) =>
      h.hunter.type === "cat" &&
      h.hunter.player === player &&
      h.target.type === "mouse",
  );

const wallPushes = (facts: GameFacts): WallPush[] =>
  facts.plies.flatMap((p) => {
    const cat = p.mover === 1 ? 2 : 1;
    const h = catHunt(p, cat);
    return p.walls.length === 0 || h?.before == null || h.after == null
      ? []
      : [{ ply: p.ply, cat, before: h.before, after: h.after }];
  });

const findWalkBack = (
  facts: GameFacts,
  pushes: WallPush[],
): WalkBack | null => {
  const last = facts.plies[facts.plies.length - 1];
  for (const { ply, cat, before, after } of pushes.toReversed()) {
    if (before > THREAT_WALK || after - before < WALK_BACK_RISE) continue;
    const back = facts.plies.find((p) => {
      const walk = p.mover === cat ? catHunt(p, cat)?.after : null;
      return p.ply > ply && walk != null && walk <= THREAT_WALK;
    });
    const end = catHunt(last, cat)?.after;
    const arrives = facts.winner === cat || (end != null && end <= THREAT_WALK);
    if (back !== undefined && arrives)
      return { turn: ply, before, after, back: back.ply };
  }
  return null;
};

const findSiege = (facts: GameFacts, pushes: WallPush[]): Siege | null => {
  const { winner } = facts;
  const pushed = new Set(
    pushes
      .filter((x) => x.cat === winner && x.after - x.before >= BIG_WALL_RISE)
      .map((x) => x.ply),
  );
  const column = (cell: string) => cell.charCodeAt(0) - 96;
  const row = (cell: string) => Number(cell.slice(1));
  // Each line: where its walls stand along it, and if one pushed the cat.
  const lines = new Map<string, { at: number[]; pushes: boolean }>();
  for (const p of facts.plies) {
    if (p.mover !== winner) {
      for (const wall of p.walls) {
        const cell = wall.slice(1);
        const upright = wall.startsWith(">");
        const key = upright ? `>${cell[0]}` : `^${row(cell)}`;
        const line = lines.get(key) ?? { at: [], pushes: false };
        line.at.push(upright ? row(cell) : column(cell));
        line.pushes ||= pushed.has(p.ply);
        lines.set(key, line);
      }
      continue;
    }
    const h = catHunt(p, winner);
    if (h === undefined) continue;
    for (const [key, { at, pushes }] of lines) {
      if (at.length < SIEGE_WALLS || !pushes) continue;
      const upright = key.startsWith(">");
      const across = upright ? column : row;
      const along = upright ? row : column;
      const edge = upright ? column(key.slice(1)) : Number(key.slice(1));
      const ends = [h.hunterFrom, h.hunterTo];
      const crosses = across(ends[0]) <= edge !== across(ends[1]) <= edge;
      const reach = ends.map(along);
      const pastEnd =
        Math.max(...reach) > Math.max(...at) ||
        Math.min(...reach) < Math.min(...at);
      if (crosses && pastEnd)
        return { line: key, walls: at.length, round: p.ply };
    }
  }
  return null;
};

const findWallDuel = (
  facts: GameFacts,
  labels: GameLabels,
  pushes: WallPush[],
): number[] | null => {
  const { moments, leadChanges } = labels.pace;
  const big = pushes.filter(
    (x) => x.after - x.before >= BIG_WALL_RISE && moments.includes(x.ply),
  );
  const answered = big.some(
    (x, i) =>
      i > 0 &&
      big[i - 1].cat !== x.cat &&
      x.ply - big[i - 1].ply <= DUEL_ANSWER_PLIES,
  );
  const late = leadChanges.some((ply) => ply >= (facts.plies.length * 2) / 3);
  return big.length >= 3 && answered && late ? big.map((x) => x.ply) : null;
};

/** The skeleton of a capture; null for any other ending. */
export const storySkeleton = (
  facts: GameFacts,
  labels: GameLabels,
  e: Ending,
): StorySkeleton | null => {
  const winner = facts.winner;
  if (winner === null || e.cell === null || e.kind === "goal") return null;
  const heldWalkIn = e.kind === "walk-in" && e.heldTrap === true;
  // A walk-in after a held trap: the mouse's cell when the trap closed.
  const closes = labels.plies.filter(
    (l) => l.mover === winner && l.tags.includes("no-escape"),
  );
  const close = closes[closes.length - 1];
  const stood =
    heldWalkIn && close !== undefined
      ? facts.plies[close.ply].hunts.find(
          (h) => h.target.type === "mouse" && h.target.player !== winner,
        )?.targetTo
      : undefined;
  const cell = stood ?? e.cell;
  const col = cell[0];
  const row = Number(cell.slice(1));
  const left = String.fromCharCode(col.charCodeAt(0) - 1);
  // ">x" is the wall right of x and "^x" the wall above it.
  const sides = new Set([
    `>${col}${row}`,
    `>${left}${row}`,
    `^${col}${row}`,
    `^${col}${row - 1}`,
  ]);
  const sealWalls = { loser: 0, winner: 0 };
  const moves = facts.game.moves;
  moves.forEach((move, ply) => {
    for (const action of move.split(".")) {
      if (!sides.has(action)) continue;
      if (facts.plies[ply].mover === winner) sealWalls.winner++;
      else sealWalls.loser++;
    }
  });
  const lastLoserMove = moves
    .filter((_, ply) => facts.plies[ply].mover !== winner)
    .at(-1);
  // A walk-in's last loser move is the walk onto the cat, not a race (VR1 N1).
  const loserRaced =
    e.kind !== "walk-in" &&
    photoFinish(e) &&
    lastLoserMove !== undefined &&
    !/[>^]/.test(lastLoserMove);
  const bigSave = labels.plies.some(
    (l) =>
      l.mover === winner &&
      (l.label === "save" || l.label === "punish") &&
      l.focus.target.player === winner &&
      l.focus.before <= SAVE_HUNT_FROM &&
      l.focus.after - l.focus.before >= SAVE_HUNT_RISE,
  );
  const pushes = wallPushes(facts);
  const walkBack = findWalkBack(facts, pushes);
  const siege = findSiege(facts, pushes);
  const families: StoryFamily[] = [
    ...(loserRaced ? (["race"] as const) : []),
    ...(!photoFinish(e) && bigSave ? (["save-then-hunt"] as const) : []),
    ...(walkBack !== null ? (["walk-back"] as const) : []),
    ...(siege !== null ? (["siege"] as const) : []),
  ];
  const wallDuel = findWallDuel(facts, labels, pushes);
  return { sealWalls, loserRaced, families, walkBack, siege, wallDuel };
};

/** The skeleton in words for the pick marks line. */
export const skeletonWords = (s: StorySkeleton): string => {
  const { loser, winner } = s.sealWalls;
  const walls =
    loser + winner > 0
      ? `; walls on the caught mouse's cell: the loser's ${loser}, the winner's ${winner}`
      : "";
  const details: Record<StoryFamily, string> = {
    race: "",
    "save-then-hunt": "",
    "walk-back":
      s.walkBack === null
        ? ""
        : ` (${s.walkBack.before} -> ${s.walkBack.after} at ${s.walkBack.turn}, back at ${s.walkBack.back})`,
    siege:
      s.siege === null
        ? ""
        : ` (${s.siege.walls} walls on ${s.siege.line}, the cat goes round at ${s.siege.round})`,
  };
  const families =
    s.families.length > 0
      ? `; C84 family: ${s.families.map((f) => `${f}${details[f]}`).join(", ")}`
      : "";
  const duel =
    s.wallDuel === null
      ? ""
      : `; wall duel (no family): big walls at ${s.wallDuel.join(", ")}`;
  return `${walls}${s.loserRaced ? "; the loser races at the end (no wall)" : ""}${families}${duel}`;
};

/** The ending in words for the pick marks line. */
export const endingWords = (e: Ending): string => {
  const at = e.cell === null ? "" : ` at ${e.cell}`;
  const photo = photoFinish(e)
    ? `, photo finish (the loser's walk ${e.loserWalk})`
    : "";
  const held =
    e.kind === "walk-in"
      ? e.heldTrap
        ? ", after a held trap"
        : ", with no trap"
      : "";
  return `ending: ${e.kind}${at}${held}${photo}`;
};

/**
 * Cycle 22 (the Director, 2026-12-27, from Nil's discard of 3IDHT0zF: "the
 * bot played too badly"): the caught side had the catch in its hands. A cat
 * was in reach of its mouse, a turn could keep it out, and it did something
 * else. The side can be a bot or a human.
 */
export interface GivenAway {
  ply: number;
  /** The loser's win chance before and after the move. */
  before: number;
  after: number;
  /** The hunt it had to answer: the walk before and after the move. */
  hunter: HuntChange["hunter"];
  target: HuntChange["target"];
  walk: { before: number; after: number };
  answer: Extract<Defence, "one-action" | "two-actions">;
  /** The engine's best move instead, standard notation. */
  best: string | null;
  /**
   * C118: the loser's own catch is in reach too after the move, so it did
   * not leave its mouse, it lost a race. Null: no race.
   */
  race: {
    hunter: HuntChange["hunter"];
    target: HuntChange["target"];
    walk: number;
  } | null;
}

/** A gift costs the caught side this much win chance or more... */
export const GIFT_DROP = 0.15;
/** ...and a side below this chance is lost anyway. */
export const GIFT_MIN_CHANCE = 0.15;

/**
 * The caught side's last two moves before the catch where a turn could keep
 * the winner's animal out of reach, the last one first. The catch itself is
 * no such move, also when the loser's mouse walks in (C28 has its own rule).
 */
const answerableAtEnd = (facts: GameFacts): GivenAway[] => {
  const { plies, winner } = facts;
  const last = plies[plies.length - 1];
  if (winner === null || last?.end?.reason !== "capture") return [];
  return plies
    .slice(0, -1)
    .filter((f) => f.mover !== winner)
    .slice(-2)
    .reverse()
    .flatMap((f) => {
      const answer = plies[f.ply - 1]?.defence;
      const e = f.engine;
      if (!e || (answer !== "one-action" && answer !== "two-actions"))
        return [];
      const [hunt] = f.hunts
        .filter(
          (h) =>
            h.hunter.player === winner &&
            isAnimal(h) &&
            h.before > 0 &&
            h.before <= THREAT_WALK,
        )
        .sort((x, y) => x.before - y.before);
      if (hunt === undefined) return [];
      const [own] = f.hunts
        .filter(
          (h) =>
            h.hunter.player === f.mover &&
            isAnimal(h) &&
            h.after <= THREAT_WALK,
        )
        .sort((x, y) => x.after - y.after);
      return [
        {
          ply: f.ply,
          before: e.before,
          after: e.after,
          hunter: hunt.hunter,
          target: hunt.target,
          walk: { before: hunt.before, after: hunt.after },
          answer,
          best: e.playedBest ? null : e.bestMove,
          race:
            own === undefined
              ? null
              : { hunter: own.hunter, target: own.target, walk: own.after },
        },
      ];
    });
};

/**
 * The gift at the end: OUT (marksOut). Measured 2026-12-27 on 985 stored
 * games that end with a capture: 62, and in all 62 the engine's move takes
 * the mouse out of reach. With two such moves it names the one that cost
 * more (gK5KaUDr: ply 21, 73% -> 9%, not 23, 20% -> 1%).
 */
export const givenAway = (facts: GameFacts): GivenAway | null =>
  answerableAtEnd(facts)
    .filter(
      (g) =>
        g.best !== null &&
        g.before >= GIFT_MIN_CHANCE &&
        g.before - g.after >= GIFT_DROP,
    )
    .sort((x, y) => y.before - y.after - (x.before - x.after))[0] ?? null;

/**
 * The same picture from a side that is lost anyway: its last move leaves the
 * mouse in reach although a turn could answer. INFO: the board looks like a
 * gift, only the engine knows that it is none. With its own catch in reach
 * too it looks like a lost race (C118, Nil approved 5Y3J5oTl with no note on
 * ply 19).
 */
export const leftAtEnd = (facts: GameFacts): GivenAway | null => {
  if (givenAway(facts) !== null) return null;
  const [g] = answerableAtEnd(facts);
  return g?.ply === facts.plies.length - 2 && g.walk.after <= THREAT_WALK
    ? g
    : null;
};

const chances = (g: GivenAway) => `${pct(g.before)} -> ${pct(g.after)}`;
const atMove = (ply: number) => `ply ${ply} (move ${siteMove(ply)})`;
const couldStop = (g: GivenAway) =>
  `${g.answer === "one-action" ? "a step or a wall" : "a full turn"} could stop the catch${g.best === null ? "" : ` (best ${g.best})`}`;

/** The gift in words, for the OUT list of the pick marks line. */
export const givenAwayWords = (g: GivenAway): string =>
  `the loser gives the game away at ${atMove(g.ply)}, ${chances(g)}: the ${g.hunter.type} is ${steps(g.walk.before)} from its ${g.target.type}, and ${couldStop(g)} (C28)`;

/** The ignored catch of a side that is lost anyway, in words. */
export const leftAtEndWords = (g: GivenAway): string =>
  `the loser${g.before < GIFT_MIN_CHANCE ? ", lost anyway" : ""} (${chances(g)}) leaves its ${g.target.type} ${steps(g.walk.after)} from the ${g.hunter.type} at ${atMove(g.ply)}, where ${couldStop(g)} for now: ${g.race === null ? "the board looks like a gift" : `a lost race, its own ${g.race.hunter.type} is ${steps(g.race.walk)} from the winner's ${g.race.target.type} (C118)`}`;

/**
 * C84: a twin is a video posted, approved or in review in the last 3 days
 * (C104, Nil 2026-12-19: "3 days"; it was 5). The REPEAT mark compares
 * endings over the same window.
 */
export const REPEAT_DAYS = 3;

/** The ending of a video item of the last REPEAT_DAYS days. */
export interface RecentEnding {
  gameId: string;
  itemId: string;
  ending: Ending;
  boardWidth: number;
  boardHeight: number;
}

/**
 * The ending's cell is in a 2x2 block at a corner of its board (8x8 or 6x6):
 * a mouse caught in its corner looks the same at a1 and at g1.
 */
export const cornerEnding = (e: Ending, width: number, height: number) => {
  if (e.cell === null) return false;
  const x = e.cell.charCodeAt(0) - "a".charCodeAt(0);
  const y = Number(e.cell.slice(1)) - 1;
  return Math.min(x, width - 1 - x) <= 1 && Math.min(y, height - 1 - y) <= 1;
};

/**
 * Two endings a viewer sees as the same (cycle 14, Wall Game PM 2026-12-10:
 * the kind alone matched a recent video in 11 of 13 PASS games on 12-08):
 * the same kind, both or neither a photo finish, and both or neither in a
 * corner. Measured 2026-12-11 on the PASS games of 12-01..12-10: 11 of 38
 * (29%), against 28 of 38 (74%) for the kind alone over 7 days.
 */
export const sameEnding = (
  a: Ending,
  aSize: { boardWidth: number; boardHeight: number },
  b: Ending,
  bSize: { boardWidth: number; boardHeight: number },
) =>
  a.kind === b.kind &&
  photoFinish(a) === photoFinish(b) &&
  cornerEnding(a, aSize.boardWidth, aSize.boardHeight) ===
    cornerEnding(b, bSize.boardWidth, bSize.boardHeight);

/**
 * The known pick rules a game fails before any script work (cycle 10, the
 * C81 week read: twins and the C83 shape cost 2 items and 2 days with no
 * pick, found only after the script). Exact rules only; a twin of a recent
 * video (C84) is the Director's read of the one-line story, not a mark.
 */
export interface PickMarks {
  /**
   * C83 (2), the Director 2026-11-29 (Dm_9w-6c, as c6K and ZKvmC_pT): the
   * winner's shown huh plies in the last HUH_END_PLIES plies. Any: out.
   */
  winnerHuhAtEnd: number[];
  /**
   * C90 (Nil, 2026-12-04, 3itYGlon 34/36): the plies where a cat walks away
   * from the mouse it chases (huh walk-away). INFO: the story must name it
   * (the Director), or drop the game.
   */
  walkAways: number[];
  /**
   * The plies where the mover could capture this turn and did not (a cat
   * within THREAT_WALK of the mouse), whatever the engine says (the
   * Director, 2026-12-04, mQNu6AvL 13). Any: OUT (C100, Nil 2026-12-13 on
   * yZ87-hUg: "blue had win and didn't take it and a viewer new to the game
   * will be confused"), whoever skips it, named or not.
   */
  freeWins: number[];
  /**
   * No official bot seat: two humans, in any mix (Nil, members, guests).
   * INFO, never OUT (the Director, 2026-12-04, from C16, C24, C42, C81,
   * C83): such a game passes only with a simple one-line story and one
   * protagonist (C83 (1)), and that is the Director's read. A custom
   * (non-official) bot has no seat kind of its own, so a human against one
   * shows this too; harmless, as it is information (VR1 N3).
   */
  twoHumans: boolean;
  /**
   * C87: the plies whose missed forced win passes the puzzle gate; null when
   * the forced search did not run.
   */
  puzzles: number[] | null;
  /**
   * Cycle 13: how the game ends (gameEnding). INFO: the Director compares
   * it with the endings of recent videos (C84 twins).
   */
  ending: Ending;
  /**
   * Cycle 14: the recent video items whose ending looks the same
   * (sameEnding). INFO, for the C84 twin check at the pick; null when the
   * scan had no list of recent items (--recent-items).
   */
  repeats: { gameId: string; itemId: string }[] | null;
  /** Cycle 16: the story skeleton of a capture (storySkeleton). INFO. */
  skeleton: StorySkeleton | null;
  /**
   * Cycle 22: the caught side gives the game away at the end (givenAway).
   * OUT (the Director, 2026-12-27); cycle 19 had it as information.
   */
  givenAway: GivenAway | null;
  /** Cycle 22: the same picture from a side lost anyway (leftAtEnd). INFO. */
  leftAtEnd: GivenAway | null;
}

export const pickMarks = (
  facts: GameFacts,
  labels: GameLabels,
  recent: RecentEnding[] | null = null,
): PickMarks => {
  const n = facts.game.moves.length;
  const winner = facts.winner;
  const winnerHuhAtEnd =
    winner === null
      ? []
      : labels.plies
          .filter(
            (l) =>
              l.ply >= n - HUH_END_PLIES &&
              l.mover === winner &&
              l.huh?.shown === true &&
              l.huh.kind !== "walk-away",
          )
          .map((l) => l.ply);
  const twoHumans = !facts.game.seats.some((s) => s.kind === "official bot");
  const puzzles =
    facts.forced === null
      ? null
      : facts.forced
          .filter((f) => {
            if (f.turns === null || f.playedVerdict === "found") return false;
            const gate = puzzleGate(facts, f);
            return gate.known && gate.pass;
          })
          .map((f) => f.ply);
  const ending = gameEnding(facts, labels);
  const walkAways = labels.plies
    .filter((l) => l.huh?.kind === "walk-away")
    .map((l) => l.ply);
  const freeWins = labels.plies
    .filter(
      (l) =>
        l.huh?.kind === "missed-capture" ||
        (l.huh?.kind === "walk-away" && l.huh.walk <= THREAT_WALK),
    )
    .map((l) => l.ply);
  return {
    winnerHuhAtEnd,
    walkAways,
    freeWins,
    twoHumans,
    puzzles,
    ending,
    repeats:
      recent === null
        ? null
        : recent
            .filter(
              (r) =>
                r.gameId !== facts.game.gameId &&
                sameEnding(ending, facts.game, r.ending, r),
            )
            .map((r) => ({ gameId: r.gameId, itemId: r.itemId })),
    skeleton: storySkeleton(facts, labels, ending),
    givenAway: givenAway(facts),
    leftAtEnd: leftAtEnd(facts),
  };
};

/**
 * A known pick rule fails: the winner's shown huh near the end (C83), a
 * free win ignored (C100), or a walk-in ending with no held trap before it
 * (C28: the mouse walks onto the cat for no reason the board shows; the
 * Director, 2026-12-14, d3iXESa1; a trapped walk-in is information), or a
 * gift at the end (C28; the Director, 2026-12-27, 3IDHT0zF).
 * The Director drops such a game before any script.
 */
export const marksOut = (m: PickMarks): boolean =>
  m.winnerHuhAtEnd.length > 0 ||
  m.freeWins.length > 0 ||
  m.givenAway !== null ||
  (m.ending.kind === "walk-in" && m.ending.heldTrap !== true);

/** The marks in one line for the report and the CLI. */
export const pickMarkLine = (m: PickMarks): string => {
  const out = [
    ...(m.winnerHuhAtEnd.length > 0
      ? [
          `the winner's shown huh at ${m.winnerHuhAtEnd.join(", ")}, near the end (C83)`,
        ]
      : []),
    ...(m.freeWins.length > 0
      ? [`a free win ignored at ${m.freeWins.join(", ")} (C100)`]
      : []),
    ...(m.ending.kind === "walk-in" && m.ending.heldTrap !== true
      ? [
          `the loser's mouse walks onto the cat at ${m.ending.cell} with no trap (C28)`,
        ]
      : []),
    ...(m.givenAway === null ? [] : [givenAwayWords(m.givenAway)]),
  ];
  const info = [
    ...(m.walkAways.length > 0
      ? [
          `a cat walks away from the mouse at ${m.walkAways.join(", ")}: the story must name it (C90)`,
        ]
      : []),
    ...(m.twoHumans
      ? [
          "two humans: the C83 (1) story test (one simple line, one protagonist)",
        ]
      : []),
  ]
    .map((x) => `; ${x}`)
    .join("");
  const repeat =
    m.repeats === null || m.repeats.length === 0
      ? ""
      : `, REPEAT of ${m.repeats.map((r) => `${r.gameId} (${r.itemId})`).join(", ")} (C84)`;
  const puzzle =
    m.puzzles === null
      ? "not searched (--forced)"
      : m.puzzles.length === 0
        ? "none passes (C87)"
        : `ply ${m.puzzles.join(", ")} passes (C87)`;
  return `Pick marks: ${out.length > 0 ? `OUT: ${out.join("; ")}` : "no rule fails"}${info}; ${endingWords(m.ending)}${repeat}${m.skeleton === null ? "" : skeletonWords(m.skeleton)}${m.leftAtEnd === null ? "" : `; ${leftAtEndWords(m.leftAtEnd)}`}; puzzle: ${puzzle}`;
};

const seenCell = (x: PlySeen | undefined) =>
  x === undefined ? "?" : `${x.seen ? "seen" : "NOT seen"}: ${x.reason}`;

/**
 * Who Red and Blue are on the video's board. A bot and a human: BOT and BRO
 * (edl.mjs dailySeatNames). In a game of two bots or two humans only the edit
 * list's `bro` decides it (C116), so the line says that and does not guess.
 */
export const playersLine = (game: GameFacts["game"]): string => {
  const colors = seatColorsOf(game);
  const isBot = (color: SeatColor) =>
    game.seats.find((s) => colors[s.playerOrder as PlayerId] === color)
      ?.kind === "official bot";
  const seat = (color: SeatColor) => ({
    configType: isBot(color) ? "bot" : "human",
  });
  if (isBot("Red") !== isBot("Blue")) {
    const board = dailySeatNames({ red: seat("Red"), blue: seat("Blue") });
    return `Players: Red is ${board.red.toUpperCase()} on the board, Blue is ${board.blue.toUpperCase()}.`;
  }
  return `Players: two ${isBot("Red") ? "bots" : "humans"}, so the edit list's \`bro\` decides who is BRO on the board: bro 1 is ${colors[1]}, bro 2 is ${colors[2]}.`;
};

/** The short file for a person: the moves that mean something, then the rest. */
export const renderTable = (
  s: GameSemantics,
  /** The scan's marks (with REPEAT when it had --recent-items). */
  marks: PickMarks = pickMarks(s.facts, s.labels),
): string => {
  const { game } = s.facts;
  const names = seatColorsOf(game);
  // The seats' own names are here only.
  const seat = (p: PlayerId) =>
    `${game.seats.find((x) => x.playerOrder === p)?.name ?? "?"} (${names[p]}, P${p})`;
  const result = s.facts.winner
    ? `${names[s.facts.winner]} wins`
    : `a draw (${game.result.reason})`;
  const lines = [
    `# ${game.gameId} - ${game.variant} ${game.boardWidth}x${game.boardHeight}, ${seat(1)} vs ${seat(2)}, ${game.moves.length} plies (the site's move list ends at ${siteMove(game.moves.length - 1)}), ${result}`,
    "",
    playersLine(game),
    "",
    `Turning point: ${s.labels.turningPoint}`,
    "",
    paceLine(s.labels.pace, s.seen, names),
    "",
    s.facts.engineBotId === null
      ? "Missed wins: unknown (no engine scores)"
      : missedWinLine(s.labels.missedWins, names),
    "",
    forcedWinLine(s.facts, names),
    "",
    pickMarkLine(marks),
    "",
    `${game.source === "lab" ? "LAB game (our bots on the 4090, not on wallgame.io: no game page)" : `https://wallgame.io/game/${game.gameId}`}  ·  engine: ${s.facts.engineBotId ?? "none"}  ·  move = wallgame.io's move list (N. first player, N... second player); ply = 0-based turn`,
    "",
    s.seen
      ? "| move | ply | by | label | strength | race after | seen | sentence |"
      : "| move | ply | by | label | strength | race after | sentence |",
    s.seen
      ? "|---|---|---|---|---|---|---|---|"
      : "|---|---|---|---|---|---|---|",
  ];
  const seen = new Map((s.seen ?? []).map((x) => [x.ply, x]));
  const quiet: string[] = [];
  for (const l of s.labels.plies) {
    if (!isMoment(l)) {
      quiet.push(siteMove(l.ply));
      continue;
    }
    const sentence = s.sentences?.[l.ply];
    const text = sentence
      ? `${sentence.sentence}${sentence.fallback ? " *(fact, model failed check)*" : ""}`
      : "";
    const tags = l.tags.filter((t) => t !== l.label);
    lines.push(
      `| ${siteMove(l.ply)} | ${l.ply} | ${names[l.mover]} | ${l.label}${tags.length ? ` (${tags.join(", ")})` : ""}${l.ownWall ? ` [own wall ${l.ownWall.wall}, ply ${l.ownWall.ply}]` : ""} | ${l.strength.toFixed(2)} | ${raceWords(l.race.after, names)} |${s.seen ? ` ${seenCell(seen.get(l.ply))} |` : ""} ${text} |`,
    );
  }
  lines.push("", `Quiet moves (${quiet.length}): ${quiet.join(" ")}`);
  if (s.labels.links.length) {
    lines.push(
      "",
      `Links: ${s.labels.links.map((k) => `${k.kind} ${siteMove(k.from)} -> ${siteMove(k.to)}${k.kind !== "blunder-punish" ? "" : k.costShown ? " (cost shown)" : " (cost NOT shown)"}`).join("; ")}`,
    );
  }
  return lines.join("\n") + "\n";
};
