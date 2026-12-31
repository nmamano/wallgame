import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { DRAIN_SENTINEL_PATH, DRAIN_TTL_MS } from "../../server/games/drain";
import type { PartialGameConfiguration } from "../../server/games/store";
import type { PlayerId } from "../../shared/domain/game-types";

/**
 * A deploy pause does not wait for a rematch that a player never joined (Nil,
 * 2026-12-28, board task e71c1870). On 2026-12-27 one such game kept new games
 * paused for 24 minutes.
 *
 * The scope is narrow on purpose, so most tests here say what must NOT end.
 *
 * As in `aborted-game-session.test.ts`, a dummy DATABASE_URL is enough because
 * nothing here issues a query.
 */

process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:5432/unused";

let store: typeof import("../../server/games/store");
beforeAll(async () => {
  store = await import("../../server/games/store");
});

const pauseOff = () => rmSync(DRAIN_SENTINEL_PATH, { force: true });
const pauseOn = () => {
  writeFileSync(DRAIN_SENTINEL_PATH, "");
  const seconds = Date.now() / 1000;
  utimesSync(DRAIN_SENTINEL_PATH, seconds, seconds);
};
beforeEach(pauseOff);
afterAll(pauseOff);

const TIMED: PartialGameConfiguration = {
  boardHeight: 8,
  boardWidth: 8,
  rated: false,
  variant: "standard",
  timeControl: { initialSeconds: 180, incrementSeconds: 2, preset: "blitz" },
};

type Session = ReturnType<typeof store.getSession>;
type Role = "host" | "joiner";

const friendGame = (): Session => {
  const { session } = store.createGameSession({
    config: TIMED,
    matchType: "friend",
    hostDisplayName: "Host",
    hostIsPlayer1: true,
  });
  store.joinGameSession({ id: session.id, displayName: "Friend" });
  return session;
};

/** After a game that both players really had open: their seats are copied. */
const rematch = (accounts?: Record<Role, string>): Session => {
  const first = friendGame();
  if (accounts) {
    first.players.host.authUserId = accounts.host;
    first.players.joiner.authUserId = accounts.joiner;
  }
  connect(first, "host");
  connect(first, "joiner");
  store.resignGame({
    id: first.id,
    playerId: 1,
    timestamp: Date.now(),
    cause: "player",
  });
  return store.createRematchSession(first.id).newSession;
};

const connect = (session: Session, role: Role, connected = true) =>
  store.updateConnectionState({
    id: session.id,
    socketToken: session.players[role].socketToken,
    connected,
  });

const openingTurn = (session: Session) =>
  store.applyPlayerMove({
    id: session.id,
    playerId: 1,
    move: {
      actions: [
        { type: "wall", target: [0, 0], wallOrientation: "vertical" },
        { type: "wall", target: [2, 0], wallOrientation: "vertical" },
      ],
    },
    timestamp: Date.now(),
  });

/** The check, as if `seconds` had passed since now. */
const checkAfter = (seconds: number) =>
  store.endUnjoinedRematches(Date.now() + seconds * 1000);

const isOn = (session: Session) => session.gameState.status === "playing";

const idOf = (session: Session, role: Role): PlayerId =>
  session.players[role].playerId;

describe("a deploy pause and a rematch that a player never joined", () => {
  it("ends the rematch after one minute, not before, and names who was absent", () => {
    const game = rematch();
    connect(game, "host");
    const inFlight = store.countGamesInFlight();
    pauseOn();

    checkAfter(59);
    expect(isOn(game)).toBe(true);

    checkAfter(61);
    expect(game.gameState.status).toBe("finished");
    expect(game.gameState.result).toEqual({
      reason: "aborted",
      notJoined: [idOf(game, "joiner")],
    });
    expect(store.countGamesInFlight()).toBe(inFlight - 1);
  });

  it("names both players when neither of them came", () => {
    const game = rematch();
    pauseOn();
    checkAfter(61);
    expect([...(game.gameState.result?.notJoined ?? [])].sort()).toEqual([
      1, 2,
    ]);
  });

  it("changes nothing outside a pause", () => {
    const game = rematch();
    connect(game, "host");
    checkAfter(10 * 60);
    expect(isOn(game)).toBe(true);
  });

  it("stops with the pause, also when nobody ended the pause", () => {
    const game = rematch();
    connect(game, "host");
    pauseOn();
    checkAfter(DRAIN_TTL_MS / 1000 + 1);
    expect(isOn(game)).toBe(true);
  });

  it("ends at the first check a rematch that already waits longer", () => {
    const game = rematch();
    connect(game, "host");
    game.players.joiner.lastSeenAt -= 5 * 60_000;
    pauseOn();
    checkAfter(0);
    expect(isOn(game)).toBe(false);
  });

  it("keeps a rematch that both players joined", () => {
    const game = rematch();
    connect(game, "host");
    connect(game, "joiner");
    pauseOn();
    checkAfter(10 * 60);
    expect(isOn(game)).toBe(true);
  });

  it("keeps a rematch whose player joined and is away now", () => {
    const game = rematch();
    connect(game, "host");
    connect(game, "joiner");
    connect(game, "joiner", false);
    pauseOn();
    checkAfter(10 * 60);
    expect(isOn(game)).toBe(true);
  });

  // A bot never opens the game's socket, so it looks like a player who never
  // joined for as long as the game lasts.
  it("keeps a rematch against a bot while the person is there", () => {
    const first = friendGame();
    store.setBotCompositeId(first.id, "joiner", "client:bot", "person");
    connect(first, "host");
    store.resignGame({
      id: first.id,
      playerId: 1,
      timestamp: Date.now(),
      cause: "player",
    });
    const game = store.createRematchSession(first.id).newSession;
    expect(game.players.joiner.botCompositeId).toBe("client:bot");
    connect(game, "host");
    pauseOn();
    checkAfter(10 * 60);
    expect(isOn(game)).toBe(true);
  });

  // The limit of the approved scope: this game holds the pause.
  it("keeps a rematch with one move, made alone", () => {
    const game = rematch();
    connect(game, idOf(game, "host") === 1 ? "host" : "joiner");
    openingTurn(game);
    pauseOn();
    checkAfter(10 * 60);
    expect(isOn(game)).toBe(true);
  });

  it("keeps a friend invite, which the friend may still open", () => {
    const { session: open } = store.createGameSession({
      config: TIMED,
      matchType: "friend",
      hostDisplayName: "Host",
      hostIsPlayer1: true,
    });
    connect(open, "host");
    const joined = friendGame();
    connect(joined, "host");
    pauseOn();
    checkAfter(10 * 60);
    expect(open.status).toBe("waiting");
    expect(isOn(joined)).toBe(true);
  });

  it("gives a page that is just loading its own minute", () => {
    const game = rematch();
    connect(game, "host");
    game.players.joiner.lastSeenAt = Date.now() + 50_000;
    pauseOn();
    checkAfter(100);
    expect(isOn(game)).toBe(true);
    checkAfter(111);
    expect(isOn(game)).toBe(false);
  });
});

describe("the player who comes late to that rematch", () => {
  it("keeps the game by joining just before the check", () => {
    const game = rematch();
    connect(game, "host");
    pauseOn();
    connect(game, "joiner");
    checkAfter(61);
    expect(isOn(game)).toBe(true);
    openingTurn(game);
    expect(game.gameState.moveCount).toBe(1);
  });

  it("cannot begin the game after the check", () => {
    const game = rematch();
    connect(game, "host");
    pauseOn();
    checkAfter(61);
    connect(game, "joiner");
    expect(() => openingTurn(game)).toThrow("Game has already finished");
    expect(game.gameState.result?.notJoined).toEqual([idOf(game, "joiner")]);
    expect(game.gameState.moveCount).toBe(0);
  });

  it("gets the ended game on a second device too, with the account", () => {
    const game = rematch({ host: "kp_host", joiner: "kp_joiner" });
    connect(game, "host");
    pauseOn();
    checkAfter(61);
    const access = store.resolveGameAccess({
      id: game.id,
      authUserId: "kp_joiner",
    });
    expect(access.kind).toBe("player");
    connect(game, "joiner");
    expect(() => openingTurn(game)).toThrow("Game has already finished");
    expect(store.getSerializedState(game.id).result?.notJoined).toEqual([
      idOf(game, "joiner"),
    ]);
  });
});
