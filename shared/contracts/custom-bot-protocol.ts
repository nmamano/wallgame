/**
 * Bot Game Session Protocol (v3)
 *
 * Bot clients connect proactively to the server without needing a per-game token.
 * Upon connection, the client registers one or more bots with their supported
 * game configurations. Connected bots are listed in the UI for users to play against.
 *
 * Key change from V2: Instead of stateless per-move requests, V3 uses stateful
 * Bot Game Sessions (BGS) with persistent engine processes. The engine maintains
 * game state and MCTS trees across moves within a session.
 *
 * V3 Protocol Flow:
 * 1. Client connects and sends "attach" with bot configurations
 * 2. Server creates BGS when game starts: "start_game_session"
 * 3. Server requests evaluations: "evaluate_position"
 * 4. Server applies moves: "apply_move"
 * 5. Server ends session: "end_game_session"
 *
 * All BGS messages follow request/response pattern with expectedPly for ordering.
 */

import { z } from "zod";
import type { Variant, GameInitialState } from "../domain/game-types";

// ============================================================================
// Protocol Version
// ============================================================================

export const CUSTOM_BOT_PROTOCOL_VERSION = 3;

// ============================================================================
// Bot Configuration Types
// ============================================================================

/** Range of supported board dimensions */
export interface BoardDimensionRange {
  min: number;
  max: number;
}

/** A board size that /play offers the bot at, whatever size is chosen there */
export interface RecommendedSettings {
  boardWidth: number;
  boardHeight: number;
}

/** Configuration for a specific variant (V3: no timeControls) */
export interface VariantConfig {
  boardWidth: BoardDimensionRange;
  boardHeight: BoardDimensionRange;
  /** 1-3 recommended settings for this variant. Empty for variants without variant-specific settings. */
  recommended: RecommendedSettings[];
}

/** Visual appearance of a bot */
export interface BotAppearance {
  color?: string;
  /** A bot coat (BOT_COATS); any other value is the plain cat. */
  catStyle?: string;
}

/** Where the site may place a bot. Missing legacy declarations mean opponent. */
export type BotPlacement = "opponent" | "puzzle";

/**
 * Configuration for a single bot.
 *
 * MIRRORS `botConfigBaseSchema` in custom-bot-config-schema.ts, which is what
 * actually validates an incoming attach. This file stays type-only on purpose
 * - it is imported by code that has no business pulling in zod - so the two
 * are kept in step by hand. A field added to one belongs in both.
 */
export interface BotConfig {
  /** Unique identifier for this bot within the client */
  botId: string;
  /** Display name shown to users */
  name: string;
  /** If set, identifies this as an official bot. Omit for non-official bots. */
  officialToken?: string;
  /** If set, this bot is only visible to this user (case-insensitive). Null for public bots. */
  username: string | null;
  /** Visual appearance preferences */
  appearance?: BotAppearance;
  /** Supported variants and their configurations */
  variants: Partial<Record<Variant, VariantConfig>>;
  /** Puzzle bots are never offered as ordinary opponents. */
  placement?: BotPlacement;
  /**
   * Asks to answer for the site within this bot's placement route. Granted
   * only alongside a valid official token.
   */
  analysis?: boolean;
  /** Ascending position in the bot list, gentlest first. Absent sorts last. */
  listOrder?: number;
}

// ============================================================================
// Bot Game Session (BGS) Types
// ============================================================================

/**
 * Configuration for a Bot Game Session.
 * Reuses existing GameInitialState types for JSON-safe serialization.
 */
export interface BgsConfig {
  variant: Variant;
  boardWidth: number;
  boardHeight: number;
  initialState: GameInitialState;
}

// ============================================================================
// Shared Types
// ============================================================================

export interface CustomBotServerLimits {
  maxMessageBytes: number;
  minClientMessageIntervalMs: number;
}

export interface CustomBotClientInfo {
  name: string;
  version: string;
}

// ============================================================================
// Client -> Server Messages
// ============================================================================

export interface AttachMessage {
  type: "attach";
  protocolVersion: number;
  /** Client-chosen identifier. If another client connects with the same ID, this connection is force-closed. */
  clientId: string;
  /** Array of bots served by this client. Cannot be empty. */
  bots: BotConfig[];
  /** Client identification for logging/debugging */
  client: CustomBotClientInfo;
}

/** Response to start_game_session */
export interface GameSessionStartedMessage {
  type: "game_session_started";
  bgsId: string;
  success: boolean;
  error: string;
}

/** Response to end_game_session */
export interface GameSessionEndedMessage {
  type: "game_session_ended";
  bgsId: string;
  success: boolean;
  error: string;
}

/**
 * Response to evaluate_position.
 * Contains the evaluation and best move for the current position.
 */
export interface EvaluateResponseMessage {
  type: "evaluate_response";
  bgsId: string;
  /** Echo back ply for correlation with request */
  ply: number;
  /** Best move for the side-to-move in standard notation */
  bestMove: string;
  /** Position evaluation from P1's perspective: +1 = P1 winning, 0 = even, -1 = P2 winning */
  evaluation: number;
  success: boolean;
  error: string;
}

/** Response to apply_move */
export interface MoveAppliedMessage {
  type: "move_applied";
  bgsId: string;
  /** New ply after move applied */
  ply: number;
  success: boolean;
  error: string;
}

export type CustomBotClientMessage =
  | AttachMessage
  | GameSessionStartedMessage
  | GameSessionEndedMessage
  | EvaluateResponseMessage
  | MoveAppliedMessage;

// ============================================================================
// Server -> Client Messages
// ============================================================================

export interface AttachedMessage {
  type: "attached";
  protocolVersion: number;
  serverTime: number;
  server: { name: string; version: string };
  limits: CustomBotServerLimits;
}

export type AttachRejectedCode =
  | "NO_BOTS"
  | "INVALID_BOT_CONFIG"
  | "INVALID_OFFICIAL_TOKEN"
  | "DUPLICATE_BOT_ID"
  | "TOO_MANY_CLIENTS"
  | "CLIENT_ID_IN_USE"
  | "PROTOCOL_UNSUPPORTED"
  | "INVALID_MESSAGE"
  | "INTERNAL_ERROR";

export interface AttachRejectedMessage {
  type: "attach-rejected";
  code: AttachRejectedCode;
  message: string;
}

/** Request to start a new Bot Game Session */
export interface StartGameSessionMessage {
  type: "start_game_session";
  bgsId: string;
  botId: string;
  config: BgsConfig;
}

/** Request to end a Bot Game Session */
export interface EndGameSessionMessage {
  type: "end_game_session";
  bgsId: string;
}

/**
 * Request to evaluate the current position.
 * Engine should return best move and evaluation.
 */
export interface EvaluatePositionMessage {
  type: "evaluate_position";
  bgsId: string;
  /** Expected ply for ordering/staleness detection */
  expectedPly: number;
}

/**
 * Request to apply a move to the game state.
 * Engine should update its internal state.
 */
export interface ApplyMoveMessage {
  type: "apply_move";
  bgsId: string;
  /** Expected ply for ordering/staleness detection */
  expectedPly: number;
  /** Move in standard notation */
  move: string;
}

/** Server messages for BGS protocol */
export type BgsServerMessage =
  | StartGameSessionMessage
  | EndGameSessionMessage
  | EvaluatePositionMessage
  | ApplyMoveMessage;

export type CustomBotServerMessage =
  | AttachedMessage
  | AttachRejectedMessage
  | BgsServerMessage;

// ============================================================================
// Default limits
// ============================================================================

export const DEFAULT_BOT_LIMITS: CustomBotServerLimits = {
  maxMessageBytes: 65536, // 64 KiB
  minClientMessageIntervalMs: 200, // 1 message per 200ms
};

// ============================================================================
// Bot Listing Types (for API responses)
// ============================================================================

/** Bot info as returned by the listing API */
export interface ListedBot {
  /** Composite ID: clientId:botId */
  id: string;
  clientId: string;
  botId: string;
  name: string;
  isOfficial: boolean;
  /**
   * This bot supplies analysis within its placement route. Always false unless
   * the bot is also official - see `analysis` in
   * custom-bot-config-schema.ts for why the two are not the same question.
   */
  isAnalysisBot: boolean;
  placement: BotPlacement;
  appearance: BotAppearance;
  variants: Partial<Record<Variant, VariantConfig>>;
}

/** A recommended bot entry (bot + specific settings) */
export interface RecommendedBotEntry {
  bot: ListedBot;
  boardWidth: number;
  boardHeight: number;
}

/**
 * Whether the site's own bots are reachable (task 9158770c). "away": no
 * connected client serves an official bot - a reboot or network loss of the
 * bot host - and the page says the bots are down for maintenance. Custom bots
 * do not count; they are listed or not on their own.
 */
export const officialBotsStatusSchema = z.enum(["online", "away"]);
export type OfficialBotsStatus = z.infer<typeof officialBotsStatusSchema>;

/** GET /api/bots */
export interface ListBotsResponse {
  bots: ListedBot[];
  officialBots: OfficialBotsStatus;
  /** The server restarted some seconds ago: ask again, the bots come back. */
  botsAreStarting: boolean;
}

/** GET /api/bots/recommended */
export interface ListRecommendedBotsResponse {
  bots: RecommendedBotEntry[];
  officialBots: OfficialBotsStatus;
}
