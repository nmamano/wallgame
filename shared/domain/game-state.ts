import {
  animalCycleCaptureWinner,
  animalCycleTeammateCell,
} from "./animal-cycle";
import type {
  PlayerId,
  GameStatus,
  GameResult,
  Cell,
  WallPosition,
  Move,
  TimeControlConfig,
  GameConfiguration,
  GamePawnType,
  Pawn,
  GameAction,
  GameInitialState,
  StandardInitialState,
  ClassicInitialState,
  SurvivalInitialState,
  AnimalCycleInitialState,
  GamePawns,
} from "./game-types";
import { Grid } from "./grid";
import {
  ACTIONS_PER_TURN,
  cellEq,
  endedBeforeBothPlayersMoved,
} from "./game-utils";
import {
  boardPawns,
  clonePawns,
  hasPawn,
  isMovablePawnType,
  pawnCell,
  pawnFamilyForVariant,
  requirePawnCell,
  withPawnCell,
} from "./pawns";
import {
  executableRulesFor,
  mouseCanMoveForRules,
  resolveRulePlayer,
} from "./variant-rules";

// Type guards for variant-specific initial states
export function isStandardInitialState(
  state: GameInitialState,
): state is StandardInitialState {
  return (
    "pawns" in state && "mouse" in (state as StandardInitialState).pawns.p1
  );
}

export function isClassicInitialState(
  state: GameInitialState,
): state is ClassicInitialState {
  return "pawns" in state && "home" in (state as ClassicInitialState).pawns.p1;
}

export function isSurvivalInitialState(
  state: GameInitialState,
): state is SurvivalInitialState {
  return "turnsToSurvive" in state;
}

export function isAnimalCycleInitialState(
  state: GameInitialState,
): state is AnimalCycleInitialState {
  return "pawns" in state && "elephant" in state.pawns.p1;
}

export interface MoveInHistory {
  index: number;
  move: Move;
  grid: Grid;
  /** Snapshot of every pawn after this move. Deep-copied, never shared. */
  pawns: GamePawns;
  /**
   * Each side's clock right after this move. Null only in a replay of a game
   * stored before clocks were recorded; live play always has it.
   */
  timeLeftSeconds: [number, number] | null;
}

/**
 * Stored-history mode. Rows written before the no-return rule applied WITHIN a
 * move hold backtracks that today's rules refuse - 20 of them, measured
 * 2026-08-09. Replay is a reader, not a referee: its job is to show what
 * happened, so the two paths that read stored notation back opt in here.
 *
 * Live play must never set this. It is off by default so that forgetting it
 * fails in the visible direction (a stored row cannot be replayed) rather than
 * the silent one (a live backtrack is accepted).
 */
export interface GameStateOptions {
  allowStoredHistoryBacktracks?: boolean;
}

export class GameState {
  grid: Grid;
  pawns: GamePawns;
  turn: PlayerId;
  moveCount: number; // Completed moves count (0 before any moves)
  actionsRemaining: 1 | 2;
  previousPawnPosition?: { type: GamePawnType; cell: Cell };

  history: MoveInHistory[];
  status: GameStatus;
  result?: GameResult;

  timeControl: TimeControlConfig;
  timeLeft: Record<PlayerId, number>; // Seconds with 0.1s resolution
  lastMoveTime: number;

  config: GameConfiguration;

  // Initial state for undoing the first move
  private initialGrid: Grid;
  private initialPawns: GamePawns;
  private initialTurn: PlayerId;
  private initialActionsRemaining: 1 | 2;
  private initialPreviousPawnPosition?: { type: GamePawnType; cell: Cell };

  /** See {@link GameStateOptions}. Carried through `clone()`, never reassigned. */
  private readonly allowStoredHistoryBacktracks: boolean;

  constructor(
    config: GameConfiguration,
    startTime: number,
    options?: GameStateOptions,
  ) {
    this.config = config;
    this.allowStoredHistoryBacktracks =
      options?.allowStoredHistoryBacktracks ?? false;
    this.grid = new Grid(config.boardWidth, config.boardHeight, config.variant);

    const variantConfig = config.variantConfig;

    // Every pawn below is one the variant actually has. There is no slot to
    // fill for a pawn a variant lacks, so nothing has to be invented.
    const family = pawnFamilyForVariant(config.variant);
    if (family === "survival") {
      if (!isSurvivalInitialState(variantConfig)) {
        throw new Error("Survival game requires a survival initial state");
      }
      this.pawns = {
        kind: "survival",
        cat: [variantConfig.cat[0], variantConfig.cat[1]],
        mouse: [variantConfig.mouse[0], variantConfig.mouse[1]],
      };
    } else if (family === "animal-cycle") {
      if (!isAnimalCycleInitialState(variantConfig)) {
        throw new Error("Animal Cycle requires an Animal Cycle initial state");
      }
      this.pawns = {
        kind: "animal-cycle",
        pawns: {
          1: {
            cat: [...variantConfig.pawns.p1.cat],
            elephant: [...variantConfig.pawns.p1.elephant],
          },
          2: {
            mouse: [...variantConfig.pawns.p2.mouse],
            dog: [...variantConfig.pawns.p2.dog],
          },
        },
      };
    } else if (family === "classic") {
      if (!isClassicInitialState(variantConfig)) {
        throw new Error("Classic game requires a classic initial state");
      }
      this.pawns = {
        kind: "classic",
        pawns: {
          1: {
            cat: [variantConfig.pawns.p1.cat[0], variantConfig.pawns.p1.cat[1]],
            home: [
              variantConfig.pawns.p1.home[0],
              variantConfig.pawns.p1.home[1],
            ],
          },
          2: {
            cat: [variantConfig.pawns.p2.cat[0], variantConfig.pawns.p2.cat[1]],
            home: [
              variantConfig.pawns.p2.home[0],
              variantConfig.pawns.p2.home[1],
            ],
          },
        },
      };
    } else {
      if (!isStandardInitialState(variantConfig)) {
        throw new Error("Standard game requires a standard initial state");
      }
      this.pawns = {
        kind: "standard",
        pawns: {
          1: {
            cat: [variantConfig.pawns.p1.cat[0], variantConfig.pawns.p1.cat[1]],
            mouse: [
              variantConfig.pawns.p1.mouse[0],
              variantConfig.pawns.p1.mouse[1],
            ],
          },
          2: {
            cat: [variantConfig.pawns.p2.cat[0], variantConfig.pawns.p2.cat[1]],
            mouse: [
              variantConfig.pawns.p2.mouse[0],
              variantConfig.pawns.p2.mouse[1],
            ],
          },
        },
      };
    }

    // Add initial walls
    variantConfig.walls.forEach((wall) => {
      this.grid.addWall(wall);
    });

    // Save initial state
    this.initialGrid = this.grid.clone();
    this.initialPawns = clonePawns(this.pawns);

    const setupTurn = "turn" in variantConfig ? variantConfig.turn : null;
    const [spentAction] = setupTurn?.actionsTaken ?? [];
    this.turn = setupTurn?.playerId ?? 1;
    this.actionsRemaining = spentAction ? 1 : ACTIONS_PER_TURN;
    this.previousPawnPosition =
      spentAction && spentAction.type !== "wall"
        ? { type: spentAction.type, cell: spentAction.source }
        : undefined;
    this.initialTurn = this.turn;
    this.initialActionsRemaining = this.actionsRemaining;
    this.initialPreviousPawnPosition = this.previousPawnPosition
      ? {
          type: this.previousPawnPosition.type,
          cell: [...this.previousPawnPosition.cell] as Cell,
        }
      : undefined;
    this.moveCount = 0;
    this.history = [];
    this.status = "playing";

    this.timeControl = config.timeControl;
    this.timeLeft = {
      1: config.timeControl.initialSeconds,
      2: config.timeControl.initialSeconds,
    };
    this.lastMoveTime = startTime;
  }

  private isPawnActive(playerId: PlayerId, pawnType: GamePawnType): boolean {
    return hasPawn(this.pawns, playerId, pawnType);
  }

  /** Returns the target cell for a player's cat based on game variant.
   *  - Classic: own home
   *  - Survival: the mouse (player 2's)
   *  - Standard/Freestyle: opponent's mouse
   *
   * Optionally accepts pawns to use instead of this.pawns (e.g. for
   * mid-move wall legality checks where pawn positions are pending).
   */
  goalCell(playerId: PlayerId, pawns?: GamePawns): Cell {
    const p = pawns ?? this.pawns;
    const target = executableRulesFor(this.config.variant).goalTargets[
      playerId
    ];
    return requirePawnCell(
      p,
      resolveRulePlayer(target.player, playerId),
      target.type,
    );
  }

  clone(): GameState {
    // Through the constructor, not by assignment afterwards: `applyGameAction`
    // validates on this clone, so a mode dropped here would be dropped on every
    // single move, silently and in the permissive-looking direction.
    const newGame = new GameState(this.config, this.lastMoveTime, {
      allowStoredHistoryBacktracks: this.allowStoredHistoryBacktracks,
    });
    newGame.grid = this.grid.clone();
    newGame.pawns = clonePawns(this.pawns);
    newGame.turn = this.turn;
    newGame.actionsRemaining = this.actionsRemaining;
    newGame.previousPawnPosition = this.previousPawnPosition
      ? {
          type: this.previousPawnPosition.type,
          cell: [...this.previousPawnPosition.cell] as Cell,
        }
      : undefined;
    newGame.moveCount = this.moveCount;
    newGame.history = [...this.history];
    newGame.status = this.status;
    newGame.result = this.result ? { ...this.result } : undefined;
    newGame.timeLeft = { ...this.timeLeft };
    newGame.initialGrid = this.initialGrid.clone();
    newGame.initialPawns = clonePawns(this.initialPawns);
    return newGame;
  }

  applyGameAction(action: GameAction): GameState {
    const nextState = this.clone();
    nextState.applyGameActionMutable(action);
    return nextState;
  }

  private applyGameActionMutable(action: GameAction): void {
    if (this.status !== "playing") {
      throw new Error("Game is not playing");
    }

    if (action.kind === "move" && action.playerId !== this.turn) {
      throw new Error("Not your turn");
    }
    // The side on turn pays for its thinking time when it moves, and also when
    // the game ends without its move (a timeout ends at 0), so the final clock
    // is the time that was really left.
    if (
      action.kind === "move" ||
      action.kind === "resign" ||
      action.kind === "timeout" ||
      action.kind === "draw"
    ) {
      // Start the clock on the first move; don't penalize pre-move waiting time.
      const elapsed =
        this.moveCount === 0
          ? 0
          : (action.timestamp - this.lastMoveTime) / 1000;
      // Kept as a float for accuracy; display rounds.
      this.timeLeft[this.turn] = Math.max(
        0,
        this.timeLeft[this.turn] - elapsed,
      );
    }

    // Nobody wins a game that ended before both players had a turn. Quitting
    // that early aborts the game instead: no winner, and downstream consumers
    // skip it for ratings, records, match score and past games.
    const isAbort = endedBeforeBothPlayersMoved(this.moveCount);

    switch (action.kind) {
      case "move":
        this.applyMove(action.move, action.timestamp);
        break;
      case "resign":
        this.status = "finished";
        this.result = isAbort
          ? { reason: "aborted" }
          : {
              winner: action.playerId === 1 ? 2 : 1,
              reason: "resignation",
              resignCause: action.cause,
            };
        break;
      case "timeout":
        this.status = "finished";
        this.result = isAbort
          ? { reason: "aborted" }
          : {
              winner: action.playerId === 1 ? 2 : 1,
              reason: "timeout",
            };
        break;
      case "draw":
        this.status = "finished";
        this.result = isAbort
          ? { reason: "aborted" }
          : {
              reason: "draw-agreement",
            };
        break;
      case "abort":
        // A game with a move in it belongs to its players: only they, their
        // clocks or the resignation of an absent one may end it.
        if (this.moveCount !== 0) {
          throw new Error("Only a game without moves can be aborted");
        }
        this.status = "finished";
        this.result = { reason: "aborted", notJoined: action.notJoined };
        break;
      case "takeback":
        this.undoTakebackForPlayer(action.playerId);
        break;
      case "giveTime": {
        const opponent = action.playerId === 1 ? 2 : 1;
        this.timeLeft[opponent] += action.seconds;
        break;
      }
    }
  }

  private applyMove(move: Move, timestamp: number) {
    if (move.actions.length > this.actionsRemaining) {
      throw new Error(
        `Only ${this.actionsRemaining} action${this.actionsRemaining === 1 ? "" : "s"} remain in this turn`,
      );
    }

    const player = this.turn;
    const opponent: PlayerId = player === 1 ? 2 : 1;

    const nextGrid = this.grid.clone();
    // Working copy of every pawn. Only the mover's pawns change, but carrying
    // the whole shape means wall legality and the win checks below read one
    // consistent state instead of reassembling it from halves.
    let nextPawns = clonePawns(this.pawns);
    const appliedActions: Move["actions"] = [];
    let animalCycleWinner: PlayerId | undefined;

    const variantRules = executableRulesFor(this.config.variant);
    let actionsUsed = 0;
    // The no-return rule has to hold WITHIN one submitted move, not only across
    // moves. A pawn that steps to a neighbour and back has returned to its
    // previous cell just as surely as if the two steps had arrived separately,
    // and the field alone cannot see that: it is seeded only from a custom-setup
    // turn and cleared at the end of every move, so for a complete two-action
    // move the rule was inert. Holding the compared position in a local makes
    // the rule behave the same way whichever shape the client sends.
    let previousPawnPosition = this.previousPawnPosition;

    for (const action of move.actions) {
      if (
        previousPawnPosition &&
        action.type === previousPawnPosition.type &&
        cellEq(action.target, previousPawnPosition.cell)
      ) {
        throw new Error(
          "A pawn cannot immediately return to its previous cell",
        );
      }
      if (isMovablePawnType(action.type)) {
        if (!this.isPawnActive(player, action.type)) {
          throw new Error("Pawn not available for this player");
        }
        if (action.type === "mouse") {
          const survivalSetting =
            this.config.variant === "survival" &&
            (this.config.variantConfig as SurvivalInitialState).mouseCanMove;
          if (!mouseCanMoveForRules(variantRules, survivalSetting)) {
            if (variantRules.mouseMovement === "forbidden") {
              throw new Error("Mouse cannot move in classic variant");
            }
            throw new Error("Mouse cannot move in survival variant");
          }
        }
        const currentPos = requirePawnCell(nextPawns, player, action.type);
        const targetPos = action.target;

        const animalCycleTeammate =
          !variantRules.teammatesMayShareCell &&
          nextPawns.kind === "animal-cycle"
            ? animalCycleTeammateCell(nextPawns, player, action.type)
            : undefined;
        if (animalCycleTeammate && cellEq(targetPos, animalCycleTeammate)) {
          throw new Error("Animal Cycle teammates cannot share a cell");
        }

        // A pawn target was the one coordinate nothing checked. Walls have been
        // bounded all along - `canBuildWall` starts with `inBounds` - but a pawn
        // could be sent off the edge, and was: against 66f6688 a crafted
        // `submit-move` frame parked a cat on [0,-1], moved the authoritative
        // state and stored the term "C`8" (board task d39862b4). The grid is
        // built from the game's own boardWidth/boardHeight, so this reads the
        // real board rather than assuming the common 8x8 - the archive holds
        // fifteen shapes, six of them non-square.
        if (!nextGrid.inBounds(targetPos)) {
          throw new Error("A pawn cannot leave the board");
        }

        const dist =
          Math.abs(currentPos[0] - targetPos[0]) +
          Math.abs(currentPos[1] - targetPos[1]);
        actionsUsed += dist;
        if (actionsUsed > this.actionsRemaining) {
          throw new Error(
            `Only ${this.actionsRemaining} action${this.actionsRemaining === 1 ? "" : "s"} remain in this turn`,
          );
        }

        if (dist === 1) {
          // Single step
          // Check wall blocking
          // Moving from currentPos to targetPos
          // Determine direction
          if (targetPos[1] > currentPos[1]) {
            // Right
            if (nextGrid.hasWall({ cell: currentPos, orientation: "vertical" }))
              throw new Error("Move blocked by wall");
          } else if (targetPos[1] < currentPos[1]) {
            // Left
            if (nextGrid.hasWall({ cell: targetPos, orientation: "vertical" }))
              throw new Error("Move blocked by wall");
          } else if (targetPos[0] > currentPos[0]) {
            // Down (row increases)
            if (
              nextGrid.hasWall({ cell: targetPos, orientation: "horizontal" })
            )
              throw new Error("Move blocked by wall");
          } else if (targetPos[0] < currentPos[0]) {
            // Up (row decreases)
            if (
              nextGrid.hasWall({ cell: currentPos, orientation: "horizontal" })
            )
              throw new Error("Move blocked by wall");
          }
        } else if (dist === 2) {
          // Double step (allowed if there is a valid intermediate square)
          // Find intermediate square
          let validPathFound = false;

          // Possible intermediate squares
          const candidates: Cell[] = [];
          if (currentPos[0] === targetPos[0]) {
            // Horizontal move (e.g. a1 -> c1, mid is b1)
            candidates.push([
              currentPos[0],
              (currentPos[1] + targetPos[1]) / 2,
            ]);
          } else if (currentPos[1] === targetPos[1]) {
            // Vertical move
            candidates.push([
              (currentPos[0] + targetPos[0]) / 2,
              currentPos[1],
            ]);
          } else {
            // Diagonal (L-shape)
            candidates.push([currentPos[0], targetPos[1]]);
            candidates.push([targetPos[0], currentPos[1]]);
          }

          for (const mid of candidates) {
            if (animalCycleTeammate && cellEq(mid, animalCycleTeammate)) {
              continue;
            }
            // Check step 1: current -> mid
            let step1Valid = true;
            if (mid[1] > currentPos[1]) {
              if (
                nextGrid.hasWall({ cell: currentPos, orientation: "vertical" })
              )
                step1Valid = false;
            } else if (mid[1] < currentPos[1]) {
              if (nextGrid.hasWall({ cell: mid, orientation: "vertical" }))
                step1Valid = false;
            } else if (mid[0] > currentPos[0]) {
              if (nextGrid.hasWall({ cell: mid, orientation: "horizontal" }))
                step1Valid = false;
            } else if (mid[0] < currentPos[0]) {
              if (
                nextGrid.hasWall({
                  cell: currentPos,
                  orientation: "horizontal",
                })
              )
                step1Valid = false;
            }

            if (!step1Valid) continue;

            // Check step 2: mid -> target
            let step2Valid = true;
            if (targetPos[1] > mid[1]) {
              if (nextGrid.hasWall({ cell: mid, orientation: "vertical" }))
                step2Valid = false;
            } else if (targetPos[1] < mid[1]) {
              if (
                nextGrid.hasWall({ cell: targetPos, orientation: "vertical" })
              )
                step2Valid = false;
            } else if (targetPos[0] > mid[0]) {
              if (
                nextGrid.hasWall({ cell: targetPos, orientation: "horizontal" })
              )
                step2Valid = false;
            } else if (targetPos[0] < mid[0]) {
              if (nextGrid.hasWall({ cell: mid, orientation: "horizontal" }))
                step2Valid = false;
            }

            if (step2Valid) {
              validPathFound = true;
              break;
            }
          }

          if (!validPathFound)
            throw new Error("Invalid double move: blocked or no path");
        } else {
          throw new Error("Invalid move distance");
        }

        nextPawns = withPawnCell(nextPawns, player, action.type, targetPos);
        appliedActions.push(action);
        // Only the within-move half is optional. A seeded restriction describes
        // a real previous move and stays in force even in stored-history mode.
        if (!this.allowStoredHistoryBacktracks) {
          previousPawnPosition = { type: action.type, cell: currentPos };
        }
        if (nextPawns.kind === "animal-cycle") {
          animalCycleWinner = animalCycleCaptureWinner(nextPawns);
          if (animalCycleWinner) break;
        }
      } else if (action.type === "wall") {
        actionsUsed += 1;
        if (actionsUsed > this.actionsRemaining) {
          throw new Error(
            `Only ${this.actionsRemaining} action${this.actionsRemaining === 1 ? "" : "s"} remain in this turn`,
          );
        }
        const wall: WallPosition = {
          cell: action.target,
          orientation: action.wallOrientation!,
        };

        const wallWithPlayer: WallPosition = {
          ...wall,
          playerId: player,
        };

        if (nextPawns.kind === "animal-cycle") {
          const firstPairValid = nextGrid.canBuildWall(
            [nextPawns.pawns[1].cat, nextPawns.pawns[1].elephant],
            [nextPawns.pawns[2].mouse, nextPawns.pawns[2].dog],
            wall,
          );
          const secondPairValid = nextGrid.canBuildWall(
            [nextPawns.pawns[2].mouse, nextPawns.pawns[2].dog],
            [nextPawns.pawns[1].elephant, nextPawns.pawns[1].cat],
            wall,
          );
          if (!firstPairValid || !secondPairValid) {
            throw new Error("Illegal wall placement");
          }
          nextGrid.addWall(wallWithPlayer);
          appliedActions.push(action);
          continue;
        }

        const p1Cat = requirePawnCell(nextPawns, 1, "cat");
        // Survival has no player 2 cat. canBuildWall takes a pair, so the one
        // cat on the board is checked twice rather than a second one invented.
        const p2Cat = pawnCell(nextPawns, 2, "cat") ?? p1Cat;
        const cats: [Cell, Cell] = [
          [p1Cat[0], p1Cat[1]],
          [p2Cat[0], p2Cat[1]],
        ];
        // Wall legality: each cat must keep a path to its goal.
        const mice: [Cell, Cell] = [
          this.goalCell(1, nextPawns),
          this.goalCell(2, nextPawns),
        ];

        if (!nextGrid.canBuildWall(cats, mice, wall)) {
          throw new Error("Illegal wall placement");
        }

        nextGrid.addWall(wallWithPlayer);
        appliedActions.push(action);
      }
    }

    // Standard, Classic, and Survival each have one player-relative terminal
    // relation. Animal Cycle is checked after every action above because its
    // first capture ends the move immediately.
    const terminalRelation = variantRules.captureRelations[0];
    const relationCapturedFor = (candidate: PlayerId): boolean => {
      const hunterPlayer = resolveRulePlayer(
        terminalRelation.hunter.player,
        candidate,
      );
      if (hunterPlayer !== candidate) return false;
      const targetPlayer = resolveRulePlayer(
        terminalRelation.target.player,
        candidate,
      );
      const hunter = pawnCell(
        nextPawns,
        hunterPlayer,
        terminalRelation.hunter.type,
      );
      const target = pawnCell(
        nextPawns,
        targetPlayer,
        terminalRelation.target.type,
      );
      return !!hunter && !!target && cellEq(hunter, target);
    };
    const myCatCaught = relationCapturedFor(player);
    const opCatCaught = relationCapturedFor(opponent);

    // Update timeLeft with increment
    const nextTimeLeft = { ...this.timeLeft };
    nextTimeLeft[player] += this.timeControl.incrementSeconds;

    const nextMoveIndex = this.moveCount + 1;
    const moveInHistory: MoveInHistory = {
      index: nextMoveIndex,
      move: animalCycleWinner ? { actions: appliedActions } : move,
      grid: nextGrid.clone(),
      // Deep copy: the snapshot must not share cells with the live state.
      pawns: clonePawns(nextPawns),
      timeLeftSeconds: [nextTimeLeft[1], nextTimeLeft[2]],
    };
    this.history.push(moveInHistory);

    this.grid = nextGrid;
    this.pawns = nextPawns;
    this.timeLeft = nextTimeLeft;
    this.lastMoveTime = timestamp;
    // The move is now part of the game, so it counts - including the move that
    // ends it. Every terminal branch below returns early, so this cannot sit
    // with the turn handoff at the bottom: a finished game rightly skips the
    // handoff, and used to skip the count with it and report N-1 while holding
    // N moves of history.
    this.moveCount = nextMoveIndex;

    if (animalCycleWinner) {
      this.status = "finished";
      this.result = { winner: animalCycleWinner, reason: "capture" };
      return;
    }

    if (myCatCaught) {
      this.status = "finished";
      this.result = {
        winner: player,
        reason: "capture",
      };
      return;
    }

    if (opCatCaught) {
      this.status = "finished";
      this.result = {
        winner: opponent,
        reason: "capture",
      };
      return;
    }

    if (this.config.variant === "survival" && player === 1) {
      const turnsToSurvive = (this.config.variantConfig as SurvivalInitialState)
        .turnsToSurvive;
      if (!Number.isInteger(turnsToSurvive) || turnsToSurvive < 1) {
        throw new Error("Survival turns must be a positive integer.");
      }
      const catMoves = Math.ceil(nextMoveIndex / 2);
      if (catMoves >= turnsToSurvive) {
        this.status = "finished";
        this.result = {
          winner: 2,
          reason: "survival",
        };
        return;
      }
    }

    this.turn = opponent;
    this.actionsRemaining = ACTIONS_PER_TURN;
    this.previousPawnPosition = undefined;
  }

  /**
   * Undo moves to take back the requesting player's last move.
   * The accepterId is the player who accepted the takeback (passed in action).
   * The requester is the opponent of the accepter.
   * If the opponent moved after the requester, both moves are undone.
   */
  private undoTakebackForPlayer(accepterId: PlayerId) {
    if (this.history.length === 0) return;

    // The requester is the opponent of the accepter
    const requesterId: PlayerId = accepterId === 1 ? 2 : 1;

    // If it's the requester's turn, the accepter (opponent) moved last,
    // so we need to undo 2 moves (accepter's move + requester's move)
    // If it's the accepter's turn, requester moved last,
    // so we only need to undo 1 move (requester's move)
    const movesToUndo = this.turn === requesterId ? 2 : 1;

    for (let i = 0; i < movesToUndo && this.history.length > 0; i++) {
      this.undoLastMove();
    }
  }

  private undoLastMove() {
    if (this.history.length === 0) return;
    this.history.pop();

    let prevGrid: Grid;
    let prevPawns: GamePawns;
    let prevTimeLeft: Record<PlayerId, number>;

    if (this.history.length > 0) {
      const last = this.history[this.history.length - 1];
      prevGrid = last.grid;
      // Copy out, so replaying forward from here cannot mutate the snapshot.
      prevPawns = clonePawns(last.pawns);
      if (!last.timeLeftSeconds) {
        // Only a stored replay lacks clocks, and a replay takes nothing back.
        throw new Error("Cannot take back a move with no recorded clock");
      }
      prevTimeLeft = {
        1: last.timeLeftSeconds[0],
        2: last.timeLeftSeconds[1],
      };
      this.moveCount = last.index;
      this.actionsRemaining = ACTIONS_PER_TURN;
      this.previousPawnPosition = undefined;
    } else {
      prevGrid = this.initialGrid.clone();
      prevPawns = clonePawns(this.initialPawns);
      prevTimeLeft = {
        1: this.config.timeControl.initialSeconds,
        2: this.config.timeControl.initialSeconds,
      };
      this.moveCount = 0;
      this.turn = this.initialTurn;
      this.actionsRemaining = this.initialActionsRemaining;
      this.previousPawnPosition = this.initialPreviousPawnPosition
        ? {
            type: this.initialPreviousPawnPosition.type,
            cell: [...this.initialPreviousPawnPosition.cell] as Cell,
          }
        : undefined;
    }

    this.grid = prevGrid;
    this.pawns = prevPawns;
    this.timeLeft = prevTimeLeft;

    if (this.history.length > 0) {
      this.turn = this.turn === 1 ? 2 : 1;
    }
    this.status = "playing";
    this.result = undefined;
  }

  /**
   * Everything the board draws. In classic this includes each player's home,
   * typed "home" rather than masquerading as a mouse, so callers render it
   * directly instead of remapping it.
   */
  getPawns(): Pawn[] {
    return boardPawns(this.pawns);
  }

  getInitialSnapshot(): { grid: Grid; pawns: GamePawns } {
    return {
      grid: this.initialGrid.clone(),
      pawns: clonePawns(this.initialPawns),
    };
  }

  getInitialState(): GameInitialState {
    // Return the original variant config which contains the correct structure
    return this.config.variantConfig;
  }
}
