import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  type MutableRefObject,
} from "react";
import type {
  Action,
  PawnType,
  PlayerId,
  WallOrientation,
  Cell,
} from "../../../shared/domain/game-types";
import type { GameState } from "../../../shared/domain/game-state";
import {
  isMovablePawnType,
  requirePawnCell,
} from "../../../shared/domain/pawns";
import type { BoardPawn, Arrow } from "@/components/board";
import {
  usesOneOfTwo,
  fillsActionBudget,
  canEnqueue,
  enqueueToggle,
  resolveDoubleStep,
  pieceForFirstClick,
  promotePremovesAtTurnStart,
  MAX_LOCAL_ACTIONS,
} from "@/game/local-actions";
import { play } from "@/lib/sounds";
import { pawnMoveArrows } from "@/lib/move-arrows";
import {
  useAnnotations,
  type Annotation,
  type AnnotationDragState,
} from "@/hooks/use-annotations";

/**
 * Whether this pawn refuses to move right now. A classic home never moves at
 * all; a mouse moves unless the variant locks it. Checking `isMovablePawnType`
 * rather than just "mouse" matters because a home used to travel in the mouse
 * slot, so mouse-only guards used to cover it by accident.
 */
const isPawnMoveBlocked = (type: PawnType, mouseMoveLocked: boolean) =>
  !isMovablePawnType(type) || (mouseMoveLocked && type === "mouse");

export interface BoardInteractionsOptions {
  /**
   * Current game state for validating moves.
   */
  gameState: GameState | null;

  /**
   * Pawns currently on the board, including their positions.
   * These should reflect staged positions if previewState is applied.
   */
  boardPawns: BoardPawn[];

  /**
   * The player ID that can be controlled. Actions will only be allowed
   * for pawns belonging to this player.
   */
  controllablePlayerId: PlayerId | null;

  /**
   * Whether it's currently this player's turn (can stage actions for immediate commit).
   */
  canStage: boolean;

  /**
   * Whether premoves are allowed (can queue actions for when it becomes your turn).
   * Typically true when it's not your turn but the game is still playing.
   */
  canPremove?: boolean;

  /**
   * Whether a completed turn may be SENT right now. False while the game
   * socket is down.
   *
   * Separate from `canStage` on purpose: the player keeps building a turn
   * during an outage and keeps what they have built. Withholding this instead
   * of `canStage` is what makes that promise true on the AUTO-commit path -
   * filling the action budget calls `commitStagedActions` with no button
   * involved, and before this gate existed that call reached a closed socket
   * and then cleared the queue, losing the move.
   */
  canSubmit?: boolean;

  /** Number of actions left in the current authored turn. */
  maxStagedActions?: 1 | 2;

  /**
   * If true, the mouse pawn cannot be moved (used in some solo campaign levels).
   */
  mouseMoveLocked?: boolean;

  /**
   * Error message to show when mouse movement is attempted but locked.
   */
  mouseMoveLockedMessage?: string;

  /**
   * Enable sound effects for staging/unstaging actions.
   */
  sfxEnabled?: boolean;

  /**
   * Called when a complete move (2 actions or double-step) is ready to submit.
   * The parent should apply this move to the game state.
   */
  onMoveReady: (actions: Action[]) => void;

  /**
   * Called when an error occurs (e.g., illegal move).
   */
  onError?: (message: string | null) => void;
}

export interface BoardInteractionsResult {
  // Selection state
  selectedPawnId: string | null;
  draggingPawnId: string | null;
  /** Shown for a moment after a click that means nothing: pick one of these. */
  piecesToPick: string[] | null;

  // Staged actions (for current turn)
  stagedActions: Action[];

  // Premoved actions (for next turn)
  premovedActions: Action[];

  // Arrows for Board component (showing staged/premoved pawn moves)
  arrows: Arrow[];

  // Handlers for Board component
  handlePawnClick: (pawnId: string) => void;
  /** `nearEdge`: the finger may have wanted the wall beside this square. */
  handleCellClick: (row: number, col: number, nearEdge?: boolean) => void;
  handleWallClick: (
    row: number,
    col: number,
    orientation: WallOrientation,
  ) => void;
  handlePawnDragStart: (pawnId: string) => void;
  handlePawnDragEnd: () => void;
  handleCellDrop: (
    pawnId: string,
    targetRow: number,
    targetCol: number,
  ) => void;
  isCellDropValid: (
    pawnId: string,
    targetRow: number,
    targetCol: number,
  ) => boolean;

  // Annotation handlers for Board component
  onWallSlotRightClick: (
    row: number,
    col: number,
    orientation: WallOrientation,
  ) => void;
  onCellRightClickDragStart: (row: number, col: number) => void;
  onCellRightClickDragMove: (row: number, col: number) => void;
  onCellRightClickDragEnd: (row: number, col: number) => void;
  onArrowDragFinalize: () => void;
  arrowDragStateRef: MutableRefObject<AnnotationDragState>;

  // Annotation state
  annotations: Annotation[];
  previewAnnotation: Annotation | null;
  clearAnnotations: () => void;

  // Manual controls
  clearStagedActions: () => void;
  clearPremovedActions: () => void;
  clearAllActions: () => void;
  clearSelection: () => void;
  undoLastAction: () => void;

  // For parent hook integration
  setStagedActions: React.Dispatch<React.SetStateAction<Action[]>>;
  setPremovedActions: React.Dispatch<React.SetStateAction<Action[]>>;
  setSelectedPawnId: React.Dispatch<React.SetStateAction<string | null>>;
  setDraggingPawnId: React.Dispatch<React.SetStateAction<string | null>>;

  // Derived state
  /** One action of a turn with two is made, and the turn still runs. */
  oneOfTwoUsed: boolean;
  canCommit: boolean;
  canUndo: boolean;
}

const PICK_HINT_MS = 2000;
const DOUBLE_CLICK_MS = 400;

type QueueMode = "staged" | "premove" | null;

/** The arrows of a staged or premoved queue (move-arrows.ts). */
function buildArrowsForQueue(
  gameState: GameState | null,
  queue: Action[],
  ownerId: PlayerId | null,
  arrowType: Arrow["type"],
): Arrow[] {
  if (!gameState || queue.length === 0 || !ownerId) return [];
  return pawnMoveArrows(gameState, queue, ownerId, arrowType);
}

export function useBoardInteractions(
  options: BoardInteractionsOptions,
): BoardInteractionsResult {
  const {
    gameState,
    boardPawns,
    controllablePlayerId,
    canStage,
    canSubmit = true,
    canPremove = false,
    maxStagedActions = MAX_LOCAL_ACTIONS,
    mouseMoveLocked = false,
    mouseMoveLockedMessage = "Mouse movement is disabled for this level.",
    sfxEnabled = false,
    onMoveReady,
    onError,
  } = options;

  // Selection state
  const [selectedPawnId, setSelectedPawnId] = useState<string | null>(null);
  const [draggingPawnId, setDraggingPawnId] = useState<string | null>(null);

  // The hint "Pick a piece first", until the player has picked one in this game.
  const [piecesToPick, setPiecesToPick] = useState<string[] | null>(null);
  const hasPickedRef = useRef(false);
  useEffect(() => {
    if (!piecesToPick) return;
    const timer = setTimeout(() => setPiecesToPick(null), PICK_HINT_MS);
    return () => clearTimeout(timer);
  }, [piecesToPick]);
  /** When a click on an empty square last moved a piece. */
  const movedByClickAtRef = useRef(0);
  const pickPiece = useCallback((pawnId: string) => {
    setSelectedPawnId(pawnId);
    hasPickedRef.current = true;
    setPiecesToPick(null);
  }, []);

  // Staged actions (for current turn)
  const [stagedActions, setStagedActions] = useState<Action[]>([]);
  // Premoved actions (for next turn)
  const [premovedActions, setPremovedActions] = useState<Action[]>([]);

  // Annotations (right-click to draw arrows/circles)
  const {
    annotations,
    previewAnnotation,
    toggleWallAnnotation,
    startArrowDrag,
    updateArrowDrag,
    endArrowDrag,
    finalizeArrowDrag,
    clearAnnotations,
    dragStateRef,
  } = useAnnotations();

  // Track previous canStage for premove promotion
  const prevCanStageRef = useRef(canStage);

  // Refs to avoid stale closures
  const stagedActionsRef = useRef(stagedActions);
  const premovedActionsRef = useRef(premovedActions);
  useEffect(() => {
    stagedActionsRef.current = stagedActions;
  }, [stagedActions]);
  useEffect(() => {
    premovedActionsRef.current = premovedActions;
  }, [premovedActions]);

  // Determine current queue mode
  const queueMode: QueueMode = canStage
    ? "staged"
    : canPremove
      ? "premove"
      : null;

  // The player does something else, or the board shows another position.
  useEffect(() => {
    setPiecesToPick(null);
  }, [stagedActions, queueMode, gameState]);

  // Can interact at all?
  const canInteract = queueMode !== null;

  const setError = useCallback(
    (message: string | null) => {
      onError?.(message);
    },
    [onError],
  );

  const clearSelection = useCallback(() => {
    setSelectedPawnId(null);
    setDraggingPawnId(null);
  }, []);

  const clearStagedActions = useCallback(() => {
    setStagedActions([]);
    clearSelection();
    setError(null);
  }, [clearSelection, setError]);

  const clearPremovedActions = useCallback(() => {
    setPremovedActions([]);
    setError(null);
  }, [setError]);

  const clearAllActions = useCallback(() => {
    setStagedActions([]);
    setPremovedActions([]);
    clearSelection();
    setError(null);
  }, [clearSelection, setError]);

  const undoLastAction = useCallback(() => {
    if (queueMode === "staged") {
      setStagedActions((prev) => prev.slice(0, -1));
    } else if (queueMode === "premove") {
      setPremovedActions((prev) => prev.slice(0, -1));
    }
  }, [queueMode]);

  /**
   * Commits staged actions by calling onMoveReady and clearing state.
   *
   * The single funnel for SENDING a turn, so the outage gate lives here rather
   * than on the button: the auto-commit that fires when the action budget
   * fills comes through this same call.
   */
  const commitStagedActions = useCallback(
    (actions: Action[]) => {
      if (!canSubmit) {
        // Keep the queue. It is submitted once the connection returns.
        setError("Waiting for the connection - your move is still queued.");
        return;
      }
      onMoveReady(actions);
      setStagedActions([]);
      clearSelection();
      setError(null);
    },
    [canSubmit, onMoveReady, clearSelection, setError],
  );

  /**
   * Promote premoves to staged actions when it becomes our turn.
   */
  useEffect(() => {
    // Only run when canStage transitions from false to true
    if (!canStage || prevCanStageRef.current === canStage) {
      prevCanStageRef.current = canStage;
      return;
    }
    prevCanStageRef.current = canStage;

    const pending = premovedActionsRef.current;
    if (pending.length === 0) return;

    const promotion = promotePremovesAtTurnStart({
      state: gameState,
      playerId: controllablePlayerId,
      current: stagedActionsRef.current,
      pending,
      maxActions: maxStagedActions,
    });

    if (promotion.accepted.length) {
      setStagedActions(promotion.stagedNext);
      setPremovedActions([]);
      setError(null);

      // Auto-commit if we have enough actions
      if (promotion.autoCommit) {
        commitStagedActions(promotion.stagedNext);
      }
    } else if (promotion.premoveCleared) {
      setPremovedActions([]);
      if (promotion.dropped.length) {
        setError("Queued premove was cleared because it was illegal.");
      }
    }
  }, [
    canStage,
    gameState,
    controllablePlayerId,
    maxStagedActions,
    commitStagedActions,
    setError,
  ]);

  /**
   * Attempts to enqueue an action. Returns the outcome.
   */
  const enqueueAction = useCallback(
    (
      action: Action,
      mode: QueueMode,
      errorMessage?: string,
    ): "added" | "removed" | "rejected" => {
      if (!gameState || !controllablePlayerId || !mode) {
        setError("Game is still loading");
        return "rejected";
      }

      const queue =
        mode === "staged"
          ? stagedActionsRef.current
          : premovedActionsRef.current;
      const setQueue =
        mode === "staged" ? setStagedActions : setPremovedActions;

      const nextQueue = enqueueToggle(queue, action);
      const removed = nextQueue.length < queue.length;

      if (removed) {
        setQueue(nextQueue);
        setError(null);
        if (sfxEnabled) {
          play(action.type === "wall" ? "wallUndo" : "pawnUndo");
        }
        return "removed";
      }

      if (
        !canEnqueue({
          state: gameState,
          playerId: controllablePlayerId,
          queue,
          action,
          maxActions: mode === "staged" ? maxStagedActions : MAX_LOCAL_ACTIONS,
        })
      ) {
        setError(
          errorMessage ??
            (mode === "premove" ? "Premove is illegal." : "Illegal move."),
        );
        return "rejected";
      }

      setQueue(nextQueue);
      setError(null);
      if (sfxEnabled) {
        play(action.type === "wall" ? "wall" : "pawn");
      }

      // Auto-commit when the current turn's remaining action budget is filled.
      if (
        mode === "staged" &&
        fillsActionBudget(
          gameState,
          controllablePlayerId,
          nextQueue,
          maxStagedActions,
        )
      ) {
        commitStagedActions(nextQueue);
      }

      return "added";
    },
    [
      gameState,
      controllablePlayerId,
      maxStagedActions,
      sfxEnabled,
      setError,
      commitStagedActions,
    ],
  );

  /**
   * Stages a pawn move from the current position to the target cell.
   * Handles double-step detection and validation.
   */
  const stagePawnAction = useCallback(
    (pawnId: string, targetRow: number, targetCol: number) => {
      if (!queueMode) return;
      if (!controllablePlayerId) return;

      const pawn = boardPawns.find((p) => p.id === pawnId);
      if (!pawn || pawn.playerId !== controllablePlayerId) return;
      // Same cell = no-op
      if (pawn.cell[0] === targetRow && pawn.cell[1] === targetCol) return;

      // Refuses to move: a home never does, a mouse when the variant locks it.
      // Spelled out rather than via isPawnMoveBlocked so that the type guard
      // narrows pawn.type to something an Action can actually carry.
      if (
        !isMovablePawnType(pawn.type) ||
        (mouseMoveLocked && pawn.type === "mouse")
      ) {
        setError(mouseMoveLockedMessage);
        clearSelection();
        return;
      }

      const pawnType = pawn.type;

      const queue =
        queueMode === "staged"
          ? stagedActionsRef.current
          : premovedActionsRef.current;
      const setQueue =
        queueMode === "staged" ? setStagedActions : setPremovedActions;

      // Check if there's already a staged action for this pawn type
      const existingStagedPawnAction = queue.find(
        (action) => action.type === pawnType,
      );

      if (existingStagedPawnAction && gameState) {
        // Get the pawn's ORIGINAL position from gameState
        const originalCell = requirePawnCell(
          gameState.pawns,
          controllablePlayerId,
          pawnType,
        );

        // Case 1: Dragging back to original position = undo the staged action
        if (originalCell[0] === targetRow && originalCell[1] === targetCol) {
          setQueue((prev) => prev.filter((a) => a.type !== pawnType));
          clearSelection();
          setError(null);
          if (sfxEnabled) {
            play("pawnUndo");
          }
          return;
        }

        // Case 2: Moving from staged position - only allow distance 1
        // Use the staged action's target position, not pawn.cell, since
        // boardPawns might have original positions when passed from parent
        const stagedPosition = existingStagedPawnAction.target;
        const distanceFromStaged =
          Math.abs(stagedPosition[0] - targetRow) +
          Math.abs(stagedPosition[1] - targetCol);

        if (distanceFromStaged > 1) {
          setError(
            "You can only move 1 cell when you already have a staged action.",
          );
          return;
        }

        const baseAction: Action = {
          type: pawnType,
          target: [targetRow, targetCol],
        };
        const outcome = enqueueAction(
          baseAction,
          queueMode,
          queueMode === "premove" ? "Premove is illegal." : "Illegal move.",
        );
        if (outcome !== "rejected") {
          clearSelection();
        }
        return;
      }

      // No existing staged action for this pawn - check for double step
      const baseAction: Action = {
        type: pawnType,
        target: [targetRow, targetCol],
      };

      const doubleStepSequence = resolveDoubleStep({
        state: gameState,
        playerId: controllablePlayerId,
        action: baseAction,
      });

      if (doubleStepSequence) {
        if (queueMode === "staged" && maxStagedActions < 2) {
          setError("Only one action remains in this turn.");
          return;
        }
        if (queue.length > 0) {
          setError(
            "You can't make a double move after staging another action.",
          );
          return;
        }
        if (sfxEnabled) {
          play("pawn");
        }
        if (queueMode === "staged") {
          commitStagedActions(doubleStepSequence);
        } else {
          setPremovedActions(doubleStepSequence);
          setError(null);
        }
        clearSelection();
        return;
      }

      // Regular single action
      const outcome = enqueueAction(
        baseAction,
        queueMode,
        queueMode === "premove" ? "Premove is illegal." : "Illegal move.",
      );
      if (outcome !== "rejected") {
        clearSelection();
      }
    },
    [
      boardPawns,
      clearSelection,
      commitStagedActions,
      controllablePlayerId,
      enqueueAction,
      gameState,
      mouseMoveLocked,
      mouseMoveLockedMessage,
      maxStagedActions,
      queueMode,
      setError,
      sfxEnabled,
    ],
  );

  // ============================================================================
  // Board Event Handlers
  // ============================================================================

  const handlePawnClick = useCallback(
    (pawnId: string) => {
      if (!queueMode) return;
      if (!controllablePlayerId) return;

      const pawn = boardPawns.find((p) => p.id === pawnId);
      if (!pawn || pawn.playerId !== controllablePlayerId) return;

      // Refuses to move: a home never does, a mouse when the variant locks it.
      if (isPawnMoveBlocked(pawn.type, mouseMoveLocked)) {
        setError(mouseMoveLockedMessage);
        clearSelection();
        return;
      }

      const queue =
        queueMode === "staged"
          ? stagedActionsRef.current
          : premovedActionsRef.current;
      const setQueue =
        queueMode === "staged" ? setStagedActions : setPremovedActions;

      // If this pawn has a staged/premoved action, clicking it unstages it
      const hasActions = queue.some((action) => action.type === pawn.type);
      if (hasActions) {
        // The second click of a double click on the square it has just reached.
        if (Date.now() - movedByClickAtRef.current < DOUBLE_CLICK_MS) return;
        setQueue((prev) => prev.filter((action) => action.type !== pawn.type));
        setSelectedPawnId(null);
        setError(null);
        if (sfxEnabled) {
          play("pawnUndo");
        }
        return;
      }

      // Toggle selection
      if (selectedPawnId === pawnId) {
        setSelectedPawnId(null);
      } else {
        pickPiece(pawn.id);
      }
      setError(null);
    },
    [
      pickPiece,
      boardPawns,
      clearSelection,
      controllablePlayerId,
      mouseMoveLocked,
      mouseMoveLockedMessage,
      queueMode,
      selectedPawnId,
      setError,
      sfxEnabled,
    ],
  );

  const handleCellClick = useCallback(
    (row: number, col: number, nearEdge = false) => {
      if (!queueMode) return;
      if (!controllablePlayerId) return;

      // If no pawn selected, see if clicking on our own pawn
      if (!selectedPawnId) {
        const pawn = boardPawns.find(
          (p) =>
            p.playerId === controllablePlayerId &&
            p.cell[0] === row &&
            p.cell[1] === col,
        );
        if (pawn) {
          if (isPawnMoveBlocked(pawn.type, mouseMoveLocked)) {
            setError(mouseMoveLockedMessage);
            return;
          }
          pickPiece(pawn.id);
          return;
        }
        // An empty square, in the player's own turn.
        if (
          queueMode !== "staged" ||
          !gameState ||
          boardPawns.some((p) => p.cell[0] === row && p.cell[1] === col)
        )
          return;
        const pieces = boardPawns.filter(
          (p) =>
            p.playerId === controllablePlayerId &&
            !isPawnMoveBlocked(p.type, mouseMoveLocked),
        );
        // Two actions left: one step can still be undone.
        const type =
          !nearEdge &&
          stagedActionsRef.current.length === 0 &&
          maxStagedActions === 2
            ? pieceForFirstClick(
                gameState,
                controllablePlayerId,
                pieces.map((p) => p.type).filter(isMovablePawnType),
                [row, col],
              )
            : null;
        const piece = pieces.find((p) => p.type === type);
        if (piece) {
          stagePawnAction(piece.id, row, col);
          movedByClickAtRef.current = Date.now();
        } else if (!hasPickedRef.current && !piecesToPick) {
          setPiecesToPick(pieces.map((p) => p.id));
        }
        return;
      }

      // A pawn is selected - stage the move
      stagePawnAction(selectedPawnId, row, col);
    },
    [
      boardPawns,
      controllablePlayerId,
      mouseMoveLocked,
      mouseMoveLockedMessage,
      queueMode,
      selectedPawnId,
      setError,
      stagePawnAction,
      pickPiece,
      gameState,
      maxStagedActions,
      piecesToPick,
    ],
  );

  const handleWallClick = useCallback(
    (row: number, col: number, orientation: WallOrientation) => {
      if (!queueMode) return;

      const newAction: Action = {
        type: "wall",
        target: [row, col] as Cell,
        wallOrientation: orientation,
      };
      enqueueAction(
        newAction,
        queueMode,
        queueMode === "premove"
          ? "Premove wall placement is illegal."
          : "Illegal wall placement.",
      );
    },
    [enqueueAction, queueMode],
  );

  const handlePawnDragStart = useCallback(
    (pawnId: string) => {
      if (!queueMode) return;
      if (!controllablePlayerId) return;

      const pawn = boardPawns.find((p) => p.id === pawnId);
      if (pawn?.playerId !== controllablePlayerId) return;

      if (pawn && isPawnMoveBlocked(pawn.type, mouseMoveLocked)) {
        setError(mouseMoveLockedMessage);
        clearSelection();
        return;
      }

      setDraggingPawnId(pawnId);
      pickPiece(pawnId);
    },
    [
      pickPiece,
      boardPawns,
      clearSelection,
      controllablePlayerId,
      mouseMoveLocked,
      mouseMoveLockedMessage,
      queueMode,
      setError,
    ],
  );

  const handlePawnDragEnd = useCallback(() => {
    if (!queueMode) return;
    setDraggingPawnId(null);
  }, [queueMode]);

  const handleCellDrop = useCallback(
    (pawnId: string, targetRow: number, targetCol: number) => {
      if (!queueMode) return;
      if (!draggingPawnId) return;
      stagePawnAction(pawnId, targetRow, targetCol);
      setDraggingPawnId(null);
    },
    [draggingPawnId, queueMode, stagePawnAction],
  );

  const isCellDropValid = useCallback(
    (pawnId: string, targetRow: number, targetCol: number): boolean => {
      if (!queueMode || !gameState || !controllablePlayerId) return false;
      const pawn = boardPawns.find((candidate) => candidate.id === pawnId);
      if (
        !pawn ||
        pawn.playerId !== controllablePlayerId ||
        !isMovablePawnType(pawn.type) ||
        (mouseMoveLocked && pawn.type === "mouse")
      ) {
        return false;
      }
      const queue =
        queueMode === "staged"
          ? stagedActionsRef.current
          : premovedActionsRef.current;
      const action: Action = {
        type: pawn.type,
        target: [targetRow, targetCol],
      };
      const existing = queue.find((candidate) => candidate.type === pawn.type);
      if (existing) {
        return canEnqueue({
          state: gameState,
          playerId: controllablePlayerId,
          queue,
          action,
        });
      }
      const source = requirePawnCell(
        gameState.pawns,
        controllablePlayerId,
        pawn.type,
      );
      const distance =
        Math.abs(source[0] - targetRow) + Math.abs(source[1] - targetCol);
      if (distance === 2) {
        const availableActions = queueMode === "staged" ? maxStagedActions : 2;
        return (
          queue.length === 0 &&
          availableActions >= 2 &&
          resolveDoubleStep({
            state: gameState,
            playerId: controllablePlayerId,
            action,
          }) !== null
        );
      }
      return canEnqueue({
        state: gameState,
        playerId: controllablePlayerId,
        queue,
        action,
      });
    },
    [
      boardPawns,
      controllablePlayerId,
      gameState,
      maxStagedActions,
      mouseMoveLocked,
      queueMode,
    ],
  );

  // ============================================================================
  // Computed Arrows
  // ============================================================================

  const stagedArrowOwnerId = gameState?.turn ?? controllablePlayerId ?? null;
  const stagedMoveArrows = useMemo(
    () =>
      buildArrowsForQueue(
        gameState,
        stagedActions,
        stagedArrowOwnerId,
        "staged",
      ),
    [gameState, stagedActions, stagedArrowOwnerId],
  );

  const premoveArrowOwnerId = controllablePlayerId;
  const premoveArrows = useMemo(
    () =>
      buildArrowsForQueue(
        gameState,
        premovedActions,
        premoveArrowOwnerId,
        "premoved",
      ),
    [gameState, premovedActions, premoveArrowOwnerId],
  );

  const arrows = useMemo(
    () => [...stagedMoveArrows, ...premoveArrows],
    [stagedMoveArrows, premoveArrows],
  );

  // Derived state
  const oneOfTwoUsed =
    !!gameState &&
    controllablePlayerId !== null &&
    stagedActions.length > 0 &&
    usesOneOfTwo(
      gameState,
      controllablePlayerId,
      stagedActions,
      maxStagedActions,
    );
  const activeQueue = queueMode === "staged" ? stagedActions : premovedActions;
  const canCommit = activeQueue.length > 0 && canInteract;
  const canUndo = activeQueue.length > 0 && canInteract;

  return {
    // Selection state
    selectedPawnId,
    draggingPawnId,
    piecesToPick,

    // Action queues
    stagedActions,
    premovedActions,

    // Arrows for Board
    arrows,

    // Handlers
    handlePawnClick,
    handleCellClick,
    handleWallClick,
    handlePawnDragStart,
    handlePawnDragEnd,
    handleCellDrop,
    isCellDropValid,

    // Annotation handlers
    onWallSlotRightClick: toggleWallAnnotation,
    onCellRightClickDragStart: startArrowDrag,
    onCellRightClickDragMove: updateArrowDrag,
    onCellRightClickDragEnd: endArrowDrag,
    onArrowDragFinalize: finalizeArrowDrag,
    arrowDragStateRef: dragStateRef,

    // Annotation state
    annotations,
    previewAnnotation,
    clearAnnotations,

    // Manual controls
    clearStagedActions,
    clearPremovedActions,
    clearAllActions,
    clearSelection,
    undoLastAction,

    // For parent hook integration
    setStagedActions,
    setPremovedActions,
    setSelectedPawnId,
    setDraggingPawnId,

    // Derived state
    oneOfTwoUsed,
    canCommit,
    canUndo,
  };
}
