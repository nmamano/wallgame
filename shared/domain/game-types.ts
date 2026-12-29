// Core game types - shared between frontend and backend

/**
 * PLAYER TERMINOLOGY
 * ==================
 *
 * This codebase uses two distinct player identification systems:
 *
 * 1. PLAYER A / PLAYER B (Setup Page Terminology)
 *    - Used on the game setup page when configuring players
 *    - Player A is ALWAYS the host (game creator)
 *    - Player B is ALWAYS the joiner (second player)
 *    - Corresponds to the `role` field: "host" | "joiner"
 *    - In future variants, more players (C, D...) may be added
 *
 * 2. PLAYER 1 / PLAYER 2 (Game Logic Terminology)
 *    - Used during actual gameplay for turn order and board positions
 *    - Player 1 ALWAYS starts first (moves on turn 1, 3, 5...)
 *    - Player 1 ALWAYS has pawns on the left side of the board
 *    - Player 2 ALWAYS goes second (moves on turn 2, 4, 6...)
 *    - Player 2 ALWAYS has pawns on the right side of the board
 *    - Corresponds to the `PlayerId` type: 1 | 2
 *
 * WHO IS PLAYER 1?
 * ================
 * The assignment of which role (host/joiner) becomes Player 1 is determined:
 *
 * - Frontend-only games (bots, you vs you): The frontend randomly assigns
 *   which player slot becomes Player 1 at game start.
 *
 * - Backend games (friend, matchmaking): The host frontend randomly chooses
 *   and sends `hostIsPlayer1` when creating the game. The server uses this
 *   to assign PlayerId values to each role.
 */

import type { BotCoat } from "./pawn-styles";

export type PlayerId = 1 | 2;

export type RulesVariant = "standard" | "animal-cycle" | "classic";

export type Variant =
  | "standard" // Catch the mouse first
  | "animal-cycle" // First directed animal capture wins
  | "classic" // Reach the opposite corner first
  | "survival"; // Player 2 wins by surviving a set number of turns

export type NonSurvivalVariant = Exclude<Variant, "survival">;

export const rulesVariantFor = (variant: Variant): RulesVariant => {
  if (variant === "survival") {
    throw new Error("Survival is not an active two-player rules variant.");
  }
  return variant;
};

export const isClassicVariant = (variant: Variant): boolean =>
  variant === "classic";

/**
 * How a variant is named to players. The custom-setup variants are an implementation
 * detail - what a player is looking at is a puzzle, and "Custom-Setup-Standard" tells
 * them nothing about the game in front of them.
 */
export const variantDisplayName = (
  variant: Variant,
  randomStart = false,
): string =>
  variant === "standard" && randomStart
    ? "Standard · Random Start"
    : variant === "animal-cycle"
      ? "Animal Cycle"
      : variant.charAt(0).toUpperCase() + variant.slice(1);

/**
 * Variant-specific initial state types.
 * Each variant has its own configuration structure stored in `variantConfig`.
 */

/** Initial state for Standard and Freestyle variants (cat chases mouse) */
export interface StandardInitialState {
  pawns: {
    p1: { cat: Cell; mouse: Cell };
    p2: { cat: Cell; mouse: Cell };
  };
  walls: WallPosition[];
}

export interface AnimalCycleInitialState {
  pawns: {
    p1: { cat: Cell; elephant: Cell };
    p2: { mouse: Cell; dog: Cell };
  };
  walls: WallPosition[];
}

/** Initial state for Classic variant (cat races to home) */
export interface ClassicInitialState {
  pawns: {
    p1: { cat: Cell; home: Cell };
    p2: { cat: Cell; home: Cell };
  };
  walls: WallPosition[];
}

export type SetupAction =
  | {
      type: GamePawnType;
      source: Cell;
      target: Cell;
    }
  | {
      type: "wall";
      target: Cell;
      wallOrientation: WallOrientation;
    };

export interface SetupTurnState {
  playerId: PlayerId;
  actionsTaken: [] | [SetupAction];
}

export interface CustomSetupStandardInitialState extends StandardInitialState {
  turn: SetupTurnState;
}

export interface CustomSetupClassicInitialState extends ClassicInitialState {
  turn: SetupTurnState;
}

/** Initial state for Survival variant (cat chases mouse with turn limit) */
export interface SurvivalInitialState {
  cat: Cell;
  mouse: Cell;
  turnsToSurvive: number;
  mouseCanMove: boolean;
  walls: WallPosition[];
}

/** Union of all variant-specific initial states */
export type GameInitialState =
  | StandardInitialState
  | AnimalCycleInitialState
  | ClassicInitialState
  | CustomSetupStandardInitialState
  | CustomSetupClassicInitialState
  | SurvivalInitialState;

/** @deprecated Use SurvivalInitialState instead */
export type SurvivalVariantSettings = SurvivalInitialState;

export type TimeControlPreset =
  | "bullet" // 1+0
  | "blitz" // 3+2
  | "rapid" // 10+2
  | "classical" // 30+0
  | "unlimited"; // No time control (bot games, puzzles, etc.)

export interface GameConfiguration {
  variant: Variant;
  randomStart: boolean;
  timeControl: TimeControlConfig;
  rated: boolean;
  boardWidth: number;
  boardHeight: number;
  variantConfig: GameInitialState;
}

// SessionStatus tracks the lifecycle of a game session/matchmaking
// - "waiting": waiting for players to join
// - "ready": both players ready, game can start
// - "in-progress": game has started
// - "completed": game finished normally
// - "aborted": session cancelled before completion

export type SessionStatus =
  | "waiting"
  | "ready"
  | "in-progress"
  | "completed"
  | "aborted";

// GameStatus tracks the actual game state from GameState
export type GameStatus = "playing" | "finished" | "aborted";

export interface PlayerAppearance {
  pawnColor?: string;
  /** The cat a bot's config names. Absent for a person and for the plain cat. */
  botCoat?: BotCoat;
}

export type SeatConfigType = "human" | "bot";

export interface GamePlayerSummary {
  role: "host" | "joiner"; // Creator vs joiner
  playerId: PlayerId;
  displayName: string;
  connected: boolean; // Whether player is currently connected via WebSocket
  ready: boolean; // Whether player has clicked "ready" in the matching stage. Both players must be ready before game starts.
  configType: SeatConfigType;
  appearance?: PlayerAppearance;
  elo?: number; // Player's ELO rating for this game's variant/time control (undefined for guests)
  ratingAtStart?: number; // Rating before this game, so clients can show the gain/loss. Equal to elo until the game ends.
}

// Match type determines how players join the game
export type MatchType = "friend" | "matchmaking";

export type MatchScore = Record<PlayerId, number>;

/**
 * Which puzzle a game is an attempt at: a saved puzzle (its row id), or the
 * position after `ply` plies of a stored game (task a03b8f5c). Metadata, not
 * a rules variant; set only by a server-authoritative launch.
 */
export type PuzzleRef =
  | { kind: "saved"; puzzleId: string }
  | { kind: "game"; gameId: string; ply: number };

export interface GameSnapshot {
  id: string;
  /** Present only for a puzzle attempt. */
  puzzle?: PuzzleRef;
  status: SessionStatus;
  config: GameConfiguration;
  matchType: MatchType;
  createdAt: number; // Timestamp (milliseconds since epoch) when the session was created
  updatedAt: number; // Timestamp (milliseconds since epoch) when the session was last updated
  players: GamePlayerSummary[];
  matchScore: MatchScore; // Total wins per PlayerId across the rematch session
}

export type WallOrientation = "vertical" | "horizontal";

export type PawnType = "dog" | "cat" | "mouse" | "elephant" | "home";
export type GamePawnType = Exclude<PawnType, "home">;

// Cell represents an immutable [row, col] coordinate to prevent accidental writes
export type Cell = readonly [number, number];

// Action represents a single game action (cat move, mouse move, or wall placement)
export interface Action {
  type: GamePawnType | "wall";
  target: Cell;
  wallOrientation?: WallOrientation;
}

export interface Move {
  actions: Action[];
}

// Turn represents a pair of moves (one for each player in a turn)
export interface Turn {
  move1: Move;
  move2?: Move;
}

export type WinReason =
  | "capture"
  | "timeout"
  | "resignation"
  | "draw-agreement"
  | "one-move-rule" // First-mover handicap rule
  | "survival" // Player 2 survived the required turns
  | "aborted"; // Ended before both players had a turn; counts for nothing

/**
 * What made a game end in a resignation. The reason alone says only
 * "resignation" for all of them.
 *
 * - "player": the player pressed Resign.
 * - "disconnect": the server's abandonment timer, a seat gone too long.
 * - "idle": the server's idle timer, nobody moved for too long.
 * - "bot-forfeit": the server resigned for a bot whose engine or client
 *   failed (game_details.bot_resign_cause says which failure).
 */
export const RESIGN_CAUSES = [
  "player",
  "disconnect",
  "idle",
  "bot-forfeit",
] as const;
export type ResignCause = (typeof RESIGN_CAUSES)[number];

export interface GameResult {
  winner?: PlayerId;
  reason: WinReason;
  /**
   * Why a resignation happened. Only on a "resignation" result, and absent
   * there for every game stored before 2026-11-02 (the cause is unknown).
   */
  resignCause?: ResignCause;
  /**
   * Only on an "aborted" result: the players who never joined, when that is
   * why the server ended the game. Such a game is never stored.
   */
  notJoined?: PlayerId[];
}

/**
 * Represents a wall on the game board.
 *
 * Coordinate System:
 * - The board uses a 0-based, top-down coordinate system where (0,0) is the top-left corner
 * - Rows increase downward (row 0 is top, row N-1 is bottom)
 * - Columns increase rightward (col 0 is left, col N-1 is right)
 *
 * Wall Placement Semantics:
 * - The `cell` field specifies the cell coordinates where the wall is anchored (cell[0] = row, cell[1] = col)
 * - `orientation` determines the wall's direction:
 *
 *   VERTICAL ("vertical"):
 *   - Wall is placed to the RIGHT of the cell
 *   - Blocks movement between (cell[0], cell[1]) and (cell[0], cell[1]+1)
 *   - In standard notation: ">e4" means vertical wall to the right of cell e4
 *   - Visually: a vertical line separating two horizontally adjacent cells
 *
 *   HORIZONTAL ("horizontal"):
 *   - Wall is placed ABOVE the cell
 *   - Blocks movement between (cell[0]-1, cell[1]) and (cell[0], cell[1])
 *   - In standard notation: "^e4" means horizontal wall above cell e4
 *   - Visually: a horizontal line separating two vertically adjacent cells
 *   - Note: Since rows increase downward, "above" means cell[0]-1
 *
 * Examples:
 * - {cell: [4, 4], orientation: "vertical"} = vertical wall to the right of cell (4,4), blocking (4,4) ↔ (4,5)
 * - {cell: [4, 4], orientation: "horizontal"} = horizontal wall above cell (4,4), blocking (3,4) ↔ (4,4)
 */
export interface WallPosition {
  cell: Cell;
  orientation: WallOrientation;
  playerId?: PlayerId; // Who placed the wall
}

export interface TimeControlConfig {
  initialSeconds: number;
  incrementSeconds: number;
  preset?: TimeControlPreset;
}

export interface Pawn {
  playerId: PlayerId;
  type: PawnType;
  cell: Cell;
  /** The cat of an official bot; only a cat reads it. */
  coat?: BotCoat;
}

/**
 * Live pawn positions, shaped per variant family.
 *
 * This mirrors `GameInitialState` above: standard and classic keep a per-player
 * record, survival is flat because it has exactly one cat and one mouse on the
 * board rather than one of each per player.
 *
 * The point of the union is that every slot here is real. Before it existed,
 * live state was a single `Record<PlayerId, { cat, mouse }>` and two variants
 * had to lie to fit: classic stored each player's `home` in the `mouse` slot,
 * and survival parked its two unused pawns in board corners. Both lies were
 * load-bearing, and both are gone.
 *
 * Unlike `GameInitialState` this union carries an explicit `kind` discriminant.
 * That is safe precisely because live pawns are never persisted - games are
 * replayed from `initialState` plus notation, so no stored payload has to parse
 * this shape. It does cross the wire to our own frontend, so server and client
 * must be deployed together.
 *
 * Accessors live in `./pawns` - prefer them over reaching into the shape.
 */
export type GamePawns =
  | { kind: "standard"; pawns: Record<PlayerId, { cat: Cell; mouse: Cell }> }
  | {
      kind: "animal-cycle";
      pawns: {
        1: { cat: Cell; elephant: Cell };
        2: { mouse: Cell; dog: Cell };
      };
    }
  | { kind: "classic"; pawns: Record<PlayerId, { cat: Cell; home: Cell }> }
  | { kind: "survival"; cat: Cell; mouse: Cell };

/** Which live pawn shape a variant uses. */
export type PawnFamily = GamePawns["kind"];

export type GameAction =
  | { kind: "move"; move: Move; playerId: PlayerId; timestamp: number }
  | {
      kind: "resign";
      playerId: PlayerId;
      timestamp: number;
      cause: ResignCause;
    }
  | { kind: "timeout"; playerId: PlayerId; timestamp: number }
  | { kind: "draw"; playerId?: PlayerId; timestamp: number }
  /** The server ends a game that nobody has moved in and somebody never joined. */
  | { kind: "abort"; notJoined: PlayerId[]; timestamp: number }
  | { kind: "takeback"; playerId: PlayerId; timestamp: number }
  | {
      kind: "giveTime";
      playerId: PlayerId;
      seconds: number;
      timestamp: number;
    };

/** One move of SerializedGameState.history. */
export interface SerializedHistoryEntry {
  index: number;
  notation: string;
  // Each side's clock in seconds right after the move. Null only in a replay
  // of a game stored before clocks were recorded.
  timeLeftSeconds: [number, number] | null;
}

// Serialized game state sent over the wire (plain data structure for JSON serialization)
export interface SerializedGameState {
  status: GameStatus;
  result?: GameResult;
  turn: PlayerId;
  moveCount: number; // Completed moves count (0 before any moves), not per-player
  // Seconds remaining for each player. Null only in a replay of a game stored
  // before clocks were recorded (game_details.clocks is NULL).
  timeLeft: Record<PlayerId, number> | null;
  lastMoveTime: number; // Timestamp in milliseconds (milliseconds since epoch)
  pawns: GamePawns;
  walls: WallPosition[];
  initialState: GameInitialState;
  // Move history: notation is a string representation (e.g., "Ce4.Md5.>f3")
  // that can be parsed back into Move objects via Move.fromNotation().
  history: SerializedHistoryEntry[];
  config: GameConfiguration;
}
