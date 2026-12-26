import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { configFileSchema } from "../../official-custom-bot-client/src/config-schema";
import { buildAnimalCycleInitialState } from "../../shared/domain/animal-cycle-setup";
import { buildClassicInitialState } from "../../shared/domain/classic-setup";
import type { CustomSetupStandardInitialState } from "../../shared/domain/game-types";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import {
  BOT_VS_BOT_OUT,
  classifySeat,
  closeCallsOf,
  DANGER_WALK,
  describeCloseCall,
  CHASE_WALK,
  chasesOf,
  describeEscape,
  describeJump,
  escapesOf,
  evalBarEngineFor,
  gameEligibility,
  jumpsOf,
  memberSeatName,
  MIN_PLIES,
  oneExitLoss,
  type SeatKind,
  unknownBotNames,
  nilGameEligibility,
  NIL_USER_ID,
  pickBoard,
  pickJumps,
  rankCandidates,
  swingsOf,
  winChance,
  type DistanceJump,
  type StoredGameSummary,
  type StoredSeat,
} from "./daily-candidates";
import { minJumpFor, replayDistances } from "./race-replay";

const seat = (over: Partial<StoredSeat>): StoredSeat => ({
  playerOrder: 1,
  playerConfigType: "matched user",
  displayName: "Guest Tuatara",
  userId: null,
  botId: null,
  botIsOfficial: null,
  outcomeRank: 1,
  outcomeReason: "capture",
  ratingAtStart: null,
  ...over,
});

const guest = seat({});
const nil = seat({
  playerConfigType: "you",
  displayName: "nil",
  userId: NIL_USER_ID,
});
const member = seat({
  playerConfigType: "matched user",
  displayName: "someone",
  userId: NIL_USER_ID + 1,
});
const officialBot = seat({
  playerConfigType: "bot",
  displayName: "Superhuman",
  botId: "official:dw-transformer",
  botIsOfficial: true,
});
const customBot = seat({
  playerConfigType: "custom bot",
  displayName: "Someone's Bot",
  botId: "someone:bot",
  botIsOfficial: false,
});

const game = (
  a: StoredSeat,
  b: StoredSeat,
  over: Partial<StoredGameSummary> = {},
): StoredGameSummary => ({
  gameId: "g1",
  variant: "standard",
  boardWidth: 8,
  boardHeight: 8,
  movesCount: 30,
  puzzleId: null,
  puzzleGameId: null,
  rated: false,
  seats: [
    { ...a, playerOrder: 1, outcomeRank: 1 },
    { ...b, playerOrder: 2, outcomeRank: 2 },
  ],
  ...over,
});

describe("seat eligibility", () => {
  test("a guest, Nil and an official bot are each allowed", () => {
    expect(classifySeat(guest)).toEqual({ ok: true, kind: "guest" });
    expect(classifySeat(nil)).toEqual({ ok: true, kind: "nil" });
    expect(classifySeat(officialBot)).toEqual({
      ok: true,
      kind: "official bot",
    });
  });

  test("another signed-in member is in (2026-11-01); a non-official bot is refused", () => {
    expect(classifySeat(member)).toEqual({ ok: true, kind: "member" });
    expect(classifySeat(customBot).ok).toBe(false);
    expect(
      classifySeat(seat({ userId: null, displayName: "Deleted player" })),
    ).toEqual({ ok: false, reason: "deleted account" });
  });

  test("a member seat is in, from either seat, against a bot or a human", () => {
    expect(gameEligibility(game(guest, officialBot))).toEqual({
      eligible: true,
      seatKinds: ["guest", "official bot"],
      result: { winner: 1, reason: "capture" },
    });
    expect(gameEligibility(game(officialBot, nil)).eligible).toBe(true);
    expect(gameEligibility(game(officialBot, member))).toEqual({
      eligible: true,
      seatKinds: ["official bot", "member"],
      result: { winner: 1, reason: "capture" },
    });
    expect(gameEligibility(game(nil, member)).eligible).toBe(true);
    expect(gameEligibility(game(member, customBot)).eligible).toBe(false);
  });

  test("a member's seat is named by its colour in the daily look", () => {
    expect(memberSeatName("red")).toBe("Red player");
    expect(memberSeatName("blue")).toBe("Blue player");
  });

  test("human vs human is in; bot vs bot is in unless a seat is Easy Bot or PuzzleBot", () => {
    expect(gameEligibility(game(nil, guest))).toEqual({
      eligible: true,
      seatKinds: ["nil", "guest"],
      result: { winner: 1, reason: "capture" },
    });
    expect(gameEligibility(game(guest, guest)).eligible).toBe(true);
    // Nil, 2026-11-22, ask b2516a83: "bot vs bot is fine".
    expect(gameEligibility(game(officialBot, officialBot)).eligible).toBe(true);
    const easy = seat({
      playerConfigType: "bot",
      displayName: "Easy Bot",
      botId: "official:dw-beginner",
      botIsOfficial: true,
    });
    const puzzleBot = {
      ...easy,
      displayName: "PuzzleBot",
      botId: "official:dw-puzzle",
    };
    expect(gameEligibility(game(officialBot, easy))).toEqual({
      eligible: false,
      reason: "bot vs bot with Easy Bot",
    });
    expect(gameEligibility(game(puzzleBot, officialBot))).toEqual({
      eligible: false,
      reason: "bot vs bot with PuzzleBot",
    });
    // Against a human, Easy Bot stays in.
    expect(gameEligibility(game(guest, easy)).eligible).toBe(true);
    // By the config's botId: a renamed Easy Bot stays out (VR1, 177 N1).
    expect(
      gameEligibility(game(officialBot, { ...easy, displayName: "Tiny Bot" })),
    ).toEqual({ eligible: false, reason: "bot vs bot with Tiny Bot" });
  });

  test("BOT_VS_BOT_OUT names Easy Bot and PuzzleBot in the prod bot-client config", () => {
    const config = configFileSchema.parse(
      JSON.parse(
        readFileSync(
          new URL(
            "../../official-custom-bot-client/transformer.prod.config.json",
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    );
    const names = Object.fromEntries(config.bots.map((b) => [b.botId, b.name]));
    expect(BOT_VS_BOT_OUT.map((id) => names[id])).toEqual([
      "Easy Bot",
      "PuzzleBot",
    ]);
  });

  test("--nil-seat keeps only games with a Nil seat", () => {
    expect(nilGameEligibility(game(nil, officialBot))).toEqual({
      eligible: true,
      seatKinds: ["nil", "official bot"],
      result: { winner: 1, reason: "capture" },
    });
    expect(nilGameEligibility(game(guest, nil)).eligible).toBe(true);
    expect(nilGameEligibility(game(guest, officialBot))).toEqual({
      eligible: false,
      reason: "no Nil seat",
    });
    expect(nilGameEligibility(game(nil, member)).eligible).toBe(true);
    expect(nilGameEligibility(game(guest, member))).toEqual({
      eligible: false,
      reason: "no Nil seat",
    });
  });

  test("a game with no stored winner is out: a one-move-rule draw too", () => {
    const draw = game(nil, officialBot, {
      seats: [
        {
          ...nil,
          playerOrder: 1,
          outcomeRank: 1,
          outcomeReason: "one-move-rule",
        },
        {
          ...officialBot,
          playerOrder: 2,
          outcomeRank: 1,
          outcomeReason: "one-move-rule",
        },
      ],
    });
    expect(gameEligibility(draw)).toEqual({
      eligible: false,
      reason: "no winner (one-move-rule)",
    });
    expect(
      gameEligibility(
        game(guest, officialBot, {
          seats: [
            {
              ...guest,
              playerOrder: 1,
              outcomeRank: 2,
              outcomeReason: "resignation",
            },
            {
              ...officialBot,
              playerOrder: 2,
              outcomeRank: 1,
              outcomeReason: "resignation",
            },
          ],
        }),
      ),
    ).toMatchObject({
      eligible: true,
      result: { winner: 2, reason: "resignation" },
    });
  });

  test("a game won on the clock is out; a capture or a resignation is in", () => {
    const ended = (outcomeReason: string) =>
      game({ ...guest, outcomeReason }, { ...officialBot, outcomeReason });
    expect(gameEligibility(ended("timeout"))).toEqual({
      eligible: false,
      reason: "ended by timeout",
    });
    expect(gameEligibility(ended("capture")).eligible).toBe(true);
    expect(gameEligibility(ended("resignation")).eligible).toBe(true);
  });

  test("short games and puzzle attempts are out", () => {
    expect(
      gameEligibility(game(guest, officialBot, { movesCount: MIN_PLIES }))
        .eligible,
    ).toBe(true);
    expect(
      gameEligibility(game(guest, officialBot, { movesCount: MIN_PLIES - 1 }))
        .eligible,
    ).toBe(false);
    expect(
      gameEligibility(game(guest, officialBot, { puzzleId: "p1" })).eligible,
    ).toBe(false);
    expect(
      gameEligibility(game(guest, officialBot, { puzzleGameId: "EDP5pYum" }))
        .eligible,
    ).toBe(false);
  });
});

describe("evaluation-bar engine lookup", () => {
  const config = configFileSchema.parse(
    JSON.parse(
      readFileSync(
        new URL(
          "../../official-custom-bot-client/transformer.prod.config.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );

  test("picks the opponent analysis bot, never the puzzle one", () => {
    expect(evalBarEngineFor(config, "standard", 8, 8)?.botId).toBe(
      "dw-transformer",
    );
    expect(evalBarEngineFor(config, "classic", 8, 8)?.botId).toBe(
      "dw-transformer",
    );
    expect(evalBarEngineFor(config, "animal-cycle", 7, 7)?.botId).toBe(
      "experimental-animal-115",
    );
  });

  test("has no engine where the site has no bar", () => {
    expect(evalBarEngineFor(config, "survival", 8, 8)).toBeNull();
    expect(evalBarEngineFor(config, "standard", 13, 8)).toBeNull();
  });
});

describe("swings", () => {
  test("win chance is the bar's (value + 1) / 2, flipped for player 2", () => {
    expect(winChance(0.5, 1)).toBeCloseTo(0.75);
    expect(winChance(0.5, 2)).toBeCloseTo(0.25);
    expect(winChance(1.2, 1)).toBe(1);
  });

  test("a swing is measured from the mover's side, so a blunder is negative for either player", () => {
    // P1 moves 0 -> +0.2 (good, +10 points), P2 then blunders +0.2 -> +0.9:
    // the bar rises, which is P2's chance falling from 40% to 5%.
    const swings = swingsOf([0, 0.2, 0.9, 0.8], ["a", "b", "c"], [1, 2, 1]);
    expect(swings.map((s) => s.ply)).toEqual([1, 0, 2]);
    expect(swings[0].mover).toBe(2);
    expect(swings[0].moverBefore).toBeCloseTo(0.4);
    expect(swings[0].moverAfter).toBeCloseTo(0.05);
    expect(swings[0].delta).toBeCloseTo(-0.35);
    expect(swings[0].size).toBeCloseTo(0.35);
    expect(swings[1].delta).toBeCloseTo(0.1);
    expect(swings[2].delta).toBeCloseTo(-0.05);
  });

  test("movers come from the caller, so a setup where player 2 starts is scored right", () => {
    const [top] = swingsOf([0, 0.6], ["a"], [2]);
    expect(top.delta).toBeCloseTo(-0.3);
  });

  test("refuses evaluation and move lists that do not line up", () => {
    expect(() => swingsOf([0, 0.1], ["a", "b"], [1, 2])).toThrow();
    expect(() => swingsOf([0, 0.1, 0.2], ["a", "b"], [1])).toThrow();
  });
});

describe("distance jumps", () => {
  // Distances on an open board are Manhattan distances, so every expected
  // number below can be counted by hand.
  test("each variant's start: every hunter's walk, the shortest per player", () => {
    const at = (variant: string, w: number, h: number, initialState: never) =>
      replayDistances({
        variant,
        boardWidth: w,
        boardHeight: h,
        initialState,
        moves: [],
      }).distances[0];
    // Standard 8x8: cat a8 [0,0] to the mouse h1 [7,7], and back: 7 + 7.
    expect(
      at("standard", 8, 8, buildStandardInitialState(8, 8) as never),
    ).toEqual({ 1: 14, 2: 14 });
    // Classic 8x8: each cat to its own home in the far corner.
    expect(
      at("classic", 8, 8, buildClassicInitialState(8, 8) as never),
    ).toEqual({ 1: 14, 2: 14 });
    // Animal Cycle 7x7: two hunters each, both 6 away (cat [0,0] to mouse [0,6], ...).
    expect(
      at("animal-cycle", 7, 7, buildAnimalCycleInitialState(7, 7) as never),
    ).toEqual({ 1: 6, 2: 6 });
  });

  // 4x4, player 2 to move. P1's cat [0,0] is 3 steps from P2's mouse [0,3]
  // along the top row; P2's cat [3,0] is 3 from P1's mouse [3,3].
  const corridor: CustomSetupStandardInitialState = {
    pawns: {
      p1: { cat: [0, 0], mouse: [3, 3] },
      p2: { cat: [3, 0], mouse: [0, 3] },
    },
    walls: [],
    turn: { playerId: 2, actionsTaken: [] },
  };
  // >a4 and >a3 close the cat's two right-hand edges at [0,0] and [1,0], so it
  // must walk down two rows first: 2 down + 3 right + 2 up = 7.
  const game = {
    variant: "standard",
    boardWidth: 4,
    boardHeight: 4,
    initialState: corridor,
    moves: [">a4.>a3", "Ca2"],
  };

  test("a pick names the one wall that makes its jump, and the pawns", () => {
    // >a4 alone makes P1's cat walk 5 (+2). ^b2 is out of every way (0).
    const moves = [">a4.^b2", "Ca2"];
    const replay = replayDistances({ ...game, moves });
    const [wall, step] = jumpsOf(replay.distances, moves, replay.movers);
    expect(pickBoard(replay, wall)).toMatchObject({
      walls: [
        { notation: ">a4", between: ["a4", "b4"], alone: 2, cause: true },
        { notation: "^b2", between: ["b3", "b2"], alone: 0, cause: false },
      ],
      wallsChange: 2,
      together: false,
    });
    // A plain step: no walls, and the cat's two cells.
    const board = pickBoard(replay, step);
    expect(board.walls).toEqual([]);
    expect(board.pawns).toContainEqual({
      player: 1,
      type: "cat",
      before: "a4",
      after: "a2",
    });
  });

  test("a wall that forces a walk-around is a big jump; a plain advance is +2", () => {
    const { movers, distances } = replayDistances(game);
    expect(movers).toEqual([2, 1]);
    expect(distances).toEqual([
      { 1: 3, 2: 3 },
      { 1: 7, 2: 3 },
      { 1: 5, 2: 3 },
    ]);
    const jumps = jumpsOf(distances, game.moves, movers);
    expect(jumps[0]).toMatchObject({
      mover: 2,
      opponentBefore: 3,
      opponentAfter: 7,
      jump: 4,
    });
    expect(jumps[1]).toMatchObject({
      mover: 1,
      ownBefore: 7,
      ownAfter: 5,
      jump: 2,
    });
  });

  test("the pick floor is one more than any move without a wall", () => {
    expect(minJumpFor("standard")).toBe(3);
    expect(minJumpFor("classic")).toBe(3);
    expect(minJumpFor("survival")).toBe(3);
    // Each Animal Cycle pawn hunts and is hunted: one step moves two walks.
    expect(minJumpFor("animal-cycle")).toBe(5);
  });

  test("an ordinary Animal Cycle cat move scores +4 and is not a pick", () => {
    // 7x7, P1 to move. P2's dog [3,0] is 1 from P1's cat [3,1]; the cat is 5
    // from P2's mouse [3,6]; P1's elephant [6,6] is 9 from the dog and 3 from
    // the mouse. P1 walks min(5, 9) = 5, P2 min(1, 3) = 1.
    const ac = {
      variant: "animal-cycle",
      boardWidth: 7,
      boardHeight: 7,
      initialState: {
        pawns: {
          p1: { cat: [3, 1], elephant: [6, 6] },
          p2: { mouse: [3, 6], dog: [3, 0] },
        },
        walls: [],
      } as never,
      // Cd4: the cat steps 2 right to [3,3]: 3 from the mouse, 3 from the dog.
      moves: ["Cd4"],
    };
    const { movers, distances } = replayDistances(ac);
    expect(distances).toEqual([
      { 1: 5, 2: 1 },
      { 1: 3, 2: 3 },
    ]);
    const jumps = jumpsOf(distances, ac.moves, movers);
    expect(jumps[0].jump).toBe(4);
    expect(pickJumps(jumps, minJumpFor("animal-cycle"))).toEqual([]);
    expect(pickJumps(jumps, minJumpFor("standard")).length).toBe(1);
  });

  test("only jumps of the floor or more are picks", () => {
    const { movers, distances } = replayDistances(game);
    expect(
      pickJumps(
        jumpsOf(distances, game.moves, movers),
        minJumpFor("standard"),
      ).map((j) => j.ply),
    ).toEqual([0]);
  });

  const jump = (ply: number, value: number): DistanceJump => ({
    ply,
    moveNumber: ply + 1,
    mover: ply % 2 === 0 ? 1 : 2,
    notation: "x",
    ownBefore: 5,
    ownAfter: 5,
    opponentBefore: 5,
    opponentAfter: 5,
    jump: value,
    size: Math.abs(value),
  });

  test("picks take the largest, at most three, never two adjacent plies", () => {
    const picks = pickJumps(
      [
        jump(3, 6),
        jump(4, 5),
        jump(8, -4),
        jump(10, 4),
        jump(12, 3),
        jump(13, 2),
      ],
      3,
    );
    // 4 is next to 3, so it goes; -4 is a self-inflicted jump and counts by size.
    expect(picks.map((p) => p.ply)).toEqual([3, 8, 10]);
  });

  test("each pick has a plain line of what a viewer sees", () => {
    const names = { 1: "Guest Cormorant", 2: "Normal Bot" } as const;
    const pick = (over: Partial<DistanceJump>): DistanceJump => ({
      ...jump(15, 6),
      mover: 2,
      notation: "^a4.^h4",
      ...over,
    });
    expect(
      describeJump(
        pick({
          ownBefore: 3,
          ownAfter: 3,
          opponentBefore: 2,
          opponentAfter: 8,
        }),
        names,
      ),
    ).toBe(
      "Normal Bot's walls make Guest Cormorant walk 6 extra squares (2 to 8).",
    );
    expect(
      describeJump(
        pick({
          notation: ">f4.Cg4",
          ownBefore: 5,
          ownAfter: 4,
          opponentBefore: 1,
          opponentAfter: 5,
        }),
        names,
      ),
    ).toBe(
      "Normal Bot's wall makes Guest Cormorant walk 4 extra squares (1 to 5).",
    );
    expect(
      describeJump(
        pick({
          notation: ">b2.>b3",
          ownBefore: 3,
          ownAfter: 7,
          opponentBefore: 5,
          opponentAfter: 5,
        }),
        names,
      ),
    ).toBe(
      "Normal Bot's own walls make Normal Bot walk 4 extra squares (3 to 7).",
    );
  });

  test("candidates rank by their largest pick, then the next one", () => {
    const withSizes = (gameId: string, sizes: number[]) => ({
      gameId,
      seats: [],
      beats: [],
      picks: sizes.map((size, i) => jump(i * 2, size)),
    });
    const ranked = rankCandidates([
      withSizes("small", [4, 3]),
      withSizes("none", []),
      withSizes("big-b", [6, 3]),
      withSizes("big-a", [6, 4]),
    ]);
    expect(ranked.map((c) => c.gameId)).toEqual([
      "big-a",
      "big-b",
      "small",
      "none",
    ]);
  });
});

describe("close calls", () => {
  // 4x4, P1 to move. P1's cat [0,0] is 3 from P2's mouse [0,3] on the top row.
  const start: CustomSetupStandardInitialState = {
    pawns: {
      p1: { cat: [0, 0], mouse: [3, 3] },
      p2: { cat: [3, 0], mouse: [0, 3] },
    },
    walls: [],
    turn: { playerId: 1, actionsTaken: [] },
  };
  const play = (moves: string[]) => {
    const replay = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: start,
      moves,
    });
    return closeCallsOf(replay, moves);
  };

  test("danger, a wall save by the prey's owner, then relief", () => {
    // Cc4: the cat to [0,2], 1 from the mouse (danger, was 3). >c4.>c3 closes
    // the cat's right-hand edges at [0,2] and [1,2]: down 2, right 1, up 2 = 5.
    // Cc3: the cat steps down to [1,2], still 4 away (relief).
    const calls = play(["Cc4", ">c4.>c3", "Cc3"]);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.hunter).toEqual({ player: 1, type: "cat" });
    expect(call.prey).toEqual({ player: 2, type: "mouse" });
    expect(call.danger).toMatchObject({
      ply: 0,
      walk: 1,
      hunterCell: "c4",
      preyCell: "d4",
    });
    expect(call.save).toMatchObject({ ply: 1, walkBefore: 1, walk: 5 });
    expect(call.relief).toMatchObject({
      ply: 2,
      walk: 4,
      hunterCell: "c3",
      preyCell: "d4",
    });
    expect(call.size).toBe(4);
    expect(DANGER_WALK).toBe(2);
    expect(describeCloseCall(call, { 1: "Easy Bot", 2: "Guest Quokka" })).toBe(
      "Easy Bot's cat gets 1 square from Guest Quokka's mouse. Walls make it walk 5 (move 1), and the mouse is safe.",
    );
  });

  test("the save names its walls; both are the cause when only both make it", () => {
    const [call] = play(["Cc4", ">c4.>c3", "Cc3"]);
    // >c4 alone: down, right, up = 3 (+2). >c3 alone leaves c4-d4 open (0).
    // Both: 5 (+4), more than either alone, so the zoom takes both.
    expect(call.save.walls).toEqual([
      { notation: ">c4", between: ["c4", "d4"], alone: 2, cause: true },
      { notation: ">c3", between: ["c3", "d3"], alone: 0, cause: true },
    ]);
    expect(call.save).toMatchObject({ wallsChange: 4, together: true });
    // A wall move leaves every pawn where it was.
    for (const pawn of call.save.pawns) expect(pawn.after).toBe(pawn.before);
    expect(call.danger.pawns).toContainEqual({
      player: 1,
      type: "cat",
      before: "a4",
      after: "c4",
    });
  });

  test("a save two moves after the danger, when the prey's owner made the danger", () => {
    // P2 to move. Mc4: P2's mouse steps to [0,2], 2 from P1's cat [0,0]
    // (danger, was 3). Md2: P1 moves its own mouse, the cat stays close.
    // >b4.>b3: the cat must go round below row 2: 6. Ca3: still 5 (relief).
    const replay = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: { ...start, turn: { playerId: 2, actionsTaken: [] } },
      moves: ["Mc4", "Md2", ">b4.>b3", "Ca3"],
    });
    const calls = closeCallsOf(replay, ["Mc4", "Md2", ">b4.>b3", "Ca3"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].danger).toMatchObject({ ply: 0, walk: 2 });
    expect(calls[0].save).toMatchObject({ ply: 2, walkBefore: 2, walk: 6 });
    expect(calls[0].relief).toMatchObject({ ply: 3, walk: 5 });
  });

  test("no close call when the prey only steps away, or the save is the last move", () => {
    // Md3: the mouse steps down to [1,3], still 2 from the cat: no wall, no save.
    expect(play(["Cc4", "Md3", "Cc3"])).toEqual([]);
    // The save is the final move: there is no relief to show.
    expect(play(["Cc4", ">c4.>c3"])).toEqual([]);
  });

  test("a game with a close call ranks above a bigger plain jump", () => {
    const ranked = rankCandidates([
      { gameId: "jump", seats: [], beats: [], picks: [{ size: 18 }] },
      { gameId: "beat", seats: [], beats: [{ size: 4 }], picks: [{ size: 4 }] },
    ]);
    expect(ranked.map((c) => c.gameId)).toEqual(["beat", "jump"]);
  });

  test("a game against a stronger bot ranks first, close call or not", () => {
    const vs = (name: string) => [
      { kind: "guest" as const, name: "Guest Yak" },
      { kind: "official bot" as const, name },
    ];
    const ranked = rankCandidates([
      {
        gameId: "easy",
        seats: vs("Easy Bot"),
        beats: [{ size: 8 }],
        picks: [],
      },
      { gameId: "humans", seats: [], beats: [{ size: 9 }], picks: [] },
      { gameId: "super", seats: vs("Superhuman Bot"), beats: [], picks: [] },
      { gameId: "normal", seats: vs("Normal Bot"), beats: [], picks: [] },
    ]);
    expect(ranked.map((c) => c.gameId)).toEqual([
      "super",
      "normal",
      "humans",
      "easy",
    ]);
  });

  test("an official bot missing from the strength table is named", () => {
    const seats = (name: string) => [
      { kind: "official bot" as const, name },
      { kind: "guest" as const, name: "Guest Yak" },
    ];
    expect(
      unknownBotNames([
        { seats: seats("Easy Bot") },
        { seats: seats("Mega Bot") },
        { seats: seats("Mega Bot") },
      ]),
    ).toEqual(["Mega Bot"]);
  });

  test("the one-exit box: a human's mouse caught at its only open side", () => {
    // >c4 closes d4's left side; d4 is a corner, so d3 is its only exit, and
    // the cat walks round by c3 and d3 into it.
    const end = (moves: string[], kinds: SeatKind[]) =>
      oneExitLoss(
        replayDistances({
          variant: "standard",
          boardWidth: 4,
          boardHeight: 4,
          initialState: start,
          moves,
        }),
        1,
        kinds,
        4,
      );
    const boxed = ["Cc4", ">c4.Cb1", "Cd3", "Cc1", "Cd4"];
    expect(end(boxed, ["official bot", "guest"])).toBe(true);
    // A bot's mouse in the same box: C28 is about the human's moves.
    expect(end(boxed, ["guest", "official bot"])).toBe(false);
    // No wall: the corner keeps two open sides.
    expect(end(["Cc4", "Cb1", "Cd4"], ["official bot", "guest"])).toBe(false);
  });
});

describe("escapes", () => {
  // 5x5. P1's cat and P2's mouse on the top row; the other two pawns far
  // away on the bottom row.
  const at = (
    cat: [number, number],
    mouse: [number, number],
    playerId: 1 | 2,
  ): CustomSetupStandardInitialState => ({
    pawns: {
      p1: { cat, mouse: [4, 0] },
      p2: { cat: [4, 4], mouse },
    },
    walls: [],
    turn: { playerId, actionsTaken: [] },
  });
  const play = (
    initialState: CustomSetupStandardInitialState,
    moves: string[],
  ) => {
    const replay = replayDistances({
      variant: "standard",
      boardWidth: 5,
      boardHeight: 5,
      initialState,
      moves,
    });
    const calls = closeCallsOf(replay, moves);
    return { calls, escapes: escapesOf(replay, moves, calls), replay };
  };

  test("a step and a wall take the walk from 1 to 4, and the cat comes back", () => {
    // Nil's VoSWbMDd game (ask d525aea6), ply 39: the cat a5 is 1 from the
    // mouse b5. >a5 closes a5-b5 and the mouse steps to c5: the cat goes
    // round, a4 b4 b5 c5 = 4. Cb4: the cat is 2 away again, so this is no close call; the
    // mouse still ran on its move.
    const { calls, escapes } = play(at([0, 0], [0, 1], 2), [">a5.Mc5", "Cb4"]);
    expect(calls).toEqual([]);
    expect(escapes).toHaveLength(1);
    expect(escapes[0]).toMatchObject({
      ply: 0,
      moveNumber: 1,
      notation: ">a5.Mc5",
      hunter: { player: 1, type: "cat" },
      prey: { player: 2, type: "mouse" },
      walkBefore: 1,
      walk: 4,
      preyFrom: "b5",
      preyCell: "c5",
      hunterCell: "a5",
      size: 3,
    });
    expect(
      describeEscape(escapes[0], { 1: "Guest Ferret", 2: "Normal Bot" }),
    ).toBe(
      "Guest Ferret's cat is 1 square from Normal Bot's mouse. The mouse runs to c5 and places a wall, and the cat must walk 4 (move 1).",
    );
  });

  test("two plain steps from 2 to 4 are no escape: the cat must be next to it", () => {
    // The cat a5 is 2 from the mouse c5; Me5 runs two squares right: 4.
    const run = play(at([0, 0], [0, 2], 2), ["Me5", "Cc5"]);
    expect(run.replay.tracks[0].walks).toEqual([2, 4, 2]);
    expect(run.escapes).toEqual([]);
  });

  test("a wall alone is no escape: the prey must move", () => {
    // >a5.>a4 walls the cat in from the mouse b5: 1 to 5, but the mouse
    // stays. That is a wall's moment, not the mouse's.
    const { escapes, replay } = play(at([0, 0], [0, 1], 2), [">a5.>a4", "Ca3"]);
    expect(replay.tracks[0].walks).toEqual([1, 5, 3]);
    expect(escapes).toEqual([]);
  });

  test("a close call's save with a step is told once, as the close call", () => {
    // Cc5: the cat comes from 3 to 1 (danger). >c5.Me5 closes c5-d5 and the
    // mouse steps right: the cat goes round, c4 d4 e4 e5 = 4. Ma2 (P1's own
    // mouse): the cat stays 4 away.
    const moves = ["Cc5", ">c5.Me5", "Ma2"];
    const { calls, escapes, replay } = play(at([0, 0], [0, 3], 1), moves);
    expect(
      calls.map((c) => [c.save.ply, c.save.walkBefore, c.save.walk]),
    ).toEqual([[1, 1, 4]]);
    expect(escapes).toEqual([]);
    // Without the close call, the same move is an escape.
    expect(escapesOf(replay, moves, []).map((e) => e.ply)).toEqual([1]);
  });

  test("two escapes in one chase give one, the earlier on a tie", () => {
    // >a5.Mc5: 1 to 4. Cb4 (2), Cd1 (P2 waits), Cb5: the cat is next to the
    // mouse again, and the walk never went above 4. >b5.Md5 boxes the cat in
    // at b5: b4 c4 d4 d5 = 4, a second escape of the same size.
    const moves = [">a5.Mc5", "Cb4", "Cd1", "Cb5", ">b5.Md5", "Ma2"];
    const { escapes, replay } = play(at([0, 0], [0, 1], 2), moves);
    expect(replay.tracks[0].walks).toEqual([1, 4, 2, 2, 1, 4, 4]);
    expect(escapes.map((e) => [e.ply, e.size])).toEqual([[0, 3]]);
  });

  test("a chase lasts while the hunter stays within CHASE_WALK", () => {
    expect(CHASE_WALK).toBe(6);
    // 1 -> 4 -> 1 -> 5: one chase. Then 7 ends it, and 1 -> 4 is a new one.
    expect(chasesOf([1, 4, 2, 1, 5, 7, 3, 1, 4])).toEqual([
      0, 0, 0, 0, 0, 1, 1, 1, 1,
    ]);
    expect(chasesOf([7, 8, 2])).toEqual([1, 2, 2]);
  });
});
