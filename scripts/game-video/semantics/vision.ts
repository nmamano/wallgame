/**
 * The image check (Nil, 2026-10-30: game analysis "should use a combination
 * of distance calculations and looking at images"): for each labelled move,
 * can a viewer SEE what the label and the sentence claim?
 *
 * THE TILES. storyboard.ts --tiles shoots each position of the game alone:
 * tile-ply-<N>.png is the position after ply N (tile-start.png before any
 * move), with that ply's walls and pawn move in yellow and the race counter
 * ("steps red N · blue M") under the board. A move at ply k is shown by
 * the tile before it (tile-ply-<k-1>, or tile-start) and tile-ply-<k>.
 *
 * THE MODEL. One headless `claude -p` call per game, Opus 5.5, with
 * --strict-mcp-config and --setting-sources project, and only the Read tool,
 * run in the tiles folder. For each labelled ply it reads the two tiles and
 * answers seen (true or false) with a short reason. Code never changes a
 * label from it: `seen` is a mark, and the Director prefers seen moments.
 *
 * NOT ASKED (cycle 18, 2026-12-23): a blunder or a turn that only the engine
 * knows (engineOnly) is not seen, and code says so with ENGINE_ONLY_REASON.
 * The prompt already told the model that the board shows nothing, and 32 of
 * 1,935 such answers still came back "seen" (26 rankings, 11-29 to 12-22).
 * No answer is stored between runs: a scan writes all its marks new, so a
 * file has the old answers or the new ones, never both.
 */
import { THREAT_WALK } from "../race-replay";
import type { PlayerId } from "../../../shared/domain/game-types";
import { boxedRoom } from "./facts";
import { countersShow, isMoment, type PlyLabel, type Tag } from "./labels";
import { MODEL, seatColorsOf, type GameSemantics } from "./sentences";

export interface PlySeen {
  ply: number;
  seen: boolean;
  /** What a viewer can or cannot see in the two tiles, in a few words. */
  reason: string;
}

const STORYBOARD = new URL("../storyboard.ts", import.meta.url).pathname;

/** Shoots every tile of a stored candidate into `dir` (storyboard.ts). */
export const shootTiles = (candidatePath: string, dir: string) => {
  const sheet = `${dir}/sheet.png`;
  const run = Bun.spawnSync({
    cmd: [
      "bun",
      STORYBOARD,
      "--candidate",
      candidatePath,
      "--out",
      sheet,
      "--tiles",
      dir,
    ],
  });
  if (run.exitCode !== 0) {
    throw new Error(
      `storyboard.ts failed: ${run.stderr.toString().trim().split("\n").slice(-5).join("\n")}`,
    );
  }
};

const SCHEMA = {
  type: "object",
  properties: {
    plies: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ply: { type: "integer" },
          seen: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["ply", "seen", "reason"],
      },
    },
  },
  required: ["plies"],
};

/**
 * What a viewer should SEE for each label or tag. A label the engine alone
 * makes (blunder, turn, trap-closes) has nothing of its own; its other tags
 * (a box-in under a blunder) say what the board shows.
 */
const VISIBLE: Partial<Record<string, string>> = {
  "box-in":
    "the new walls next to the mouse close off part of its ways out, together with the walls already there (it need not be fully enclosed)",
  threat: "the cat now close to the mouse, the counter falling to 2 or less",
  save: "the new walls between the cat and the mouse, the counter jumping up",
  escape: "the mouse stepping away from the cat, the counter going up",
  detour: "the new walls in the cat's way, the counter jumping up",
  punish:
    "the punishing move's effect: new walls in the cat's way with the counter jumping up, or the cat coming close",
  "self-trap": "the mover's own new walls in its own cat's way",
  standoff: "cat and mouse on next-door cells with a wall between them",
  capture: "the cat and the mouse meeting on one cell",
  home: "the cat reaching its home",
  "no-escape":
    "the mouse's last way out closed: the cat on its only open side, or new walls that shut it, so every way the mouse can go is in the cat's reach",
  "left-in-reach":
    "a pawn of the other side close enough to arrive on its next turn, before the move and still after it, and the move does not stop it",
  huh: "the odd move: a cat that can reach the mouse and does not, a cat that walks away from the mouse it chases, a mouse left in or stepping into the cat's reach, or a player's cat standing on that player's own mouse",
};

/** The tags that are only the engine's word. Any other tag is asked about. */
const ENGINE_TAGS: ReadonlySet<Tag> = new Set<Tag>([
  "blunder",
  "turn",
  "missed-wall",
  "missed-punish",
  "kept-gain",
  "engine-losing",
]);

/**
 * What the board shows of a mistake that has only engine tags. Measured
 * 2026-12-23 on 1,979 such moves of 26 rankings: 15 left a cat within reach
 * (the next move ended 13 of the games), 27 made the counters worse for the
 * mover, 1 destroyed the other side, 1 did not go to a home within reach
 * (y-SIW5_a 18, classic; the huh tag has this for a mouse only; VR1 B1), and
 * 1,935 had nothing. The texts say "pawn": in Animal Cycle a mouse hunts too.
 */
const boardFaults = (l: PlyLabel): string[] => {
  const other: PlayerId = l.mover === 1 ? 2 : 1;
  const was = l.race.before.walks;
  const now = l.race.after.walks;
  const texts: string[] = [];
  const [mineWas, mineNow] = [was[l.mover], now[l.mover]];
  const [theirWas, theirNow] = [was[other], now[other]];
  if (
    mineWas !== null &&
    mineNow !== null &&
    mineWas > 0 &&
    mineWas <= THREAT_WALK &&
    mineNow > 0
  )
    texts.push(
      `a pawn of the mover close enough to arrive on this turn (${mineWas}), and it does not go there`,
    );
  if (theirWas !== null && theirNow !== null) {
    if (theirWas <= THREAT_WALK && theirNow > 0 && theirNow <= THREAT_WALK)
      texts.push(
        `a pawn of the other side close enough to arrive on its next turn, before the move (${theirWas}) and still after it (${theirNow}): the move does not stop it`,
      );
    if (
      mineWas !== null &&
      mineNow !== null &&
      theirNow - theirWas < mineNow - mineWas
    )
      texts.push(
        `the counters getting worse for the side that moves: its own steps ${mineWas} to ${mineNow}, the other side's ${theirWas} to ${theirNow}`,
      );
  }
  if (l.destroys)
    texts.push("the new walls in the other side's way, the counter jumping up");
  if (l.missedPunishShown)
    texts.push("a pawn of the mover next to an animal that it does not take");
  return texts;
};

/** What a viewer should see of a labelled ply; empty when nothing shows. */
const visibleOf = (l: PlyLabel): string[] => {
  const texts = l.tags.flatMap((t) => VISIBLE[t] ?? []);
  return texts.length === 0 && l.tags.every((t) => ENGINE_TAGS.has(t))
    ? boardFaults(l)
    : texts;
};

/** A blunder or a turn that no picture shows: only the engine says it. */
export const engineOnly = (l: PlyLabel): boolean =>
  (l.label === "blunder" || l.label === "turn") &&
  l.tags.every((t) => ENGINE_TAGS.has(t)) &&
  visibleOf(l).length === 0;

/** The reason of a ply that code decides (engineOnly), with no model call. */
export const ENGINE_ONLY_REASON =
  "nothing on the board: only the engine says it (not asked)";

/** The claims of one labelled ply, in words a picture can be checked on. */
export const claimOf = (s: GameSemantics, ply: number): string => {
  const f = s.facts.plies[ply];
  const l = s.labels.plies[ply];
  const name = (p: PlayerId) =>
    s.facts.game.seats.find((x) => x.playerOrder === p)?.name ?? `P${p}`;
  const { focus } = l;
  /** A pawn's cell after the move, from any hunt that names it. */
  const cellOf = (pawn: { player: PlayerId; type: string }) =>
    f.hunts.find(
      (x) => x.target.player === pawn.player && x.target.type === pawn.type,
    )?.targetTo ??
    f.hunts.find(
      (x) => x.hunter.player === pawn.player && x.hunter.type === pawn.type,
    )?.hunterTo ??
    "?";
  const target =
    focus.target.type === "home"
      ? "its home"
      : `${name(focus.target.player)}'s ${focus.target.type} (on ${cellOf(focus.target)})`;
  const lines = [
    `label: ${l.label}${l.tags.length > 1 ? ` (also ${l.tags.filter((t) => t !== l.label).join(", ")})` : ""}`,
    `sentence: ${s.sentences?.[ply]?.sentence ?? "(none)"}`,
    `walls placed by this move: ${f.walls.length ? f.walls.join(", ") : "none"}`,
  ];
  if (l.tags.includes("box-in")) {
    // The box is the story the board tells, not the label's walk (a box-in
    // under a blunder has the blunder's focus).
    const room = boxedRoom(f);
    lines.push(
      `the new walls close in ${name(room.target.player)}'s mouse on ${cellOf(room.target)}: the cells it reaches before ${room.hunters.map((h) => `${name(h.player)}'s ${h.type}`).join(" or ")} fall from ${room.before} to ${room.after}`,
    );
  } else {
    lines.push(
      `${name(focus.hunter.player)}'s ${focus.hunter.type} (on ${cellOf(focus.hunter)} after the move) needs ${focus.before} steps to reach ${target} before the move and ${focus.after} after it`,
    );
  }
  lines.push(
    `what a viewer should see: ${visibleOf(l).join("; ") || "nothing on the board: only the engine says it"}`,
  );
  return lines.join("\n");
};

/** The tile of the position before ply `ply` (storyboard.ts --tiles). */
const tileBefore = (ply: number) =>
  ply === 0 ? "tile-start.png" : `tile-ply-${ply - 1}.png`;

const prompt = (s: GameSemantics, plies: number[]): string => {
  const colors = seatColorsOf(s.facts.game);
  const seats = s.facts.game.seats
    .map(
      (x) =>
        `${x.name} plays ${colors[x.playerOrder as PlayerId]} (pawns and walls in that colour)`,
    )
    .join("; ");
  return `You check whether a viewer of a short Wall Game video can SEE what a move means.
Wall Game: each player has a cat and a mouse; a cat wins by reaching the other player's mouse. Walls make paths longer.
${seats}. The images are board tiles in this folder. tile-ply-N.png is the position after ply N; tile-start.png is the start. In a tile, the walls and the pawn move of that ply are drawn in yellow, and the line under the board reads "steps red N · blue M": each side's cat's shortest walk to its target.

For each move below, Read its two tiles (before and after). Then answer:
- seen: true when a viewer who looks at the two tiles for two seconds can see "what a viewer should see": the new walls (yellow in the after tile) where the claim says they matter, the pawns where it says, the change in the step counter. false when there is nothing to see but the engine's verdict, when it takes careful counting to believe, or when the picture shows something else.
- reason: at most 20 words, what is or is not visible.
Do not judge whether the move is good; judge only what the pictures show.

MOVES:
${plies.map((ply) => `ply ${ply}: tiles ${tileBefore(ply)} (before) and tile-ply-${ply}.png (after)\n${claimOf(s, ply)}`).join("\n\n")}

Return JSON: {"plies": [{"ply": <ply>, "seen": <true|false>, "reason": "..."}]}, one entry per move.`;
};

/** One headless model call over `tilesDir`; returns its structured output. */
export const askVision = (
  input: string,
  tilesDir: string,
): { plies: PlySeen[]; costUsd: number } => {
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
      "Read",
      "--allowedTools",
      "Read",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(SCHEMA),
    ],
    stdin: Buffer.from(input),
    cwd: tilesDir,
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `claude -p failed: ${proc.stderr.toString().slice(0, 500)}`,
    );
  }
  const reply = JSON.parse(proc.stdout.toString()) as {
    is_error?: boolean;
    structured_output?: { plies: PlySeen[] };
    total_cost_usd?: number;
  };
  if (reply.is_error || !reply.structured_output) {
    throw new Error("claude -p gave no structured output");
  }
  return {
    plies: reply.structured_output.plies,
    costUsd: reply.total_cost_usd ?? 0,
  };
};

/**
 * The seen mark of every labelled (not quiet) ply. An engineOnly ply is not
 * seen and is not asked about; with no other ply there is no model call. A
 * ply the model left out is not seen, with that as its reason. A move whose
 * counters flip the lead, or turn a tie into the mover's lead, is seen
 * whatever the model says (Director, 2026-10-31, C36 D: the viewer reads the
 * counters), unless the label calls the move a mistake.
 */
export const checkSeen = (
  s: GameSemantics,
  tilesDir: string,
  ask: typeof askVision = askVision,
): PlySeen[] => {
  const moments = s.labels.plies.filter(isMoment);
  const plies = moments.filter((l) => !engineOnly(l)).map((l) => l.ply);
  const { plies: answers, costUsd } =
    plies.length === 0
      ? { plies: [], costUsd: 0 }
      : ask(prompt(s, plies), tilesDir);
  console.error(
    `vision ${plies.length === 0 ? "not called" : "call"}: $${costUsd.toFixed(2)} for ${plies.length} plies, ${moments.length - plies.length} engine-only not asked`,
  );
  const byPly = new Map(answers.map((a) => [a.ply, a]));
  return moments.map((l) => {
    const { ply } = l;
    if (engineOnly(l)) return { ply, seen: false, reason: ENGINE_ONLY_REASON };
    const answer = byPly.get(ply) ?? {
      ply,
      seen: false,
      reason: "the model gave no answer",
    };
    // Not for a move the label calls a mistake: the counters show its
    // gain, never the mistake (YGlYwnRu ply 2: a blunder that gains 4).
    const mistake = ["blunder", "turn", "self-trap"].includes(l.label);
    if (!answer.seen && !mistake && countersShow(l)) {
      return {
        ply,
        seen: true,
        reason: `the counters show it (the lead changes). Model: ${answer.reason}`,
      };
    }
    return answer;
  });
};
