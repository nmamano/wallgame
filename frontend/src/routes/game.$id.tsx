import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { GameGone } from "@/components/game-gone";
import { MatchingStagePanel } from "@/components/matching-stage-panel";
import { PlayerTimerCard } from "@/components/player-timer-card";
import { ActionsPanel } from "@/components/actions-panel";
import { BoardPanel, type EvalBarProps } from "@/components/board-panel";
import { Board, type BoardProps } from "@/components/board";
import { EvaluationBar } from "@/components/evaluation-bar";
import { GameInfoPanel } from "@/components/game-info-panel";
import { MoveListAndChatPanel } from "@/components/move-list-and-chat-panel";
import { MobileActionToolbar } from "@/components/mobile-action-toolbar";
import { VideoPuzzleNextStepButtons } from "@/components/video-puzzle-next-step";
import { WinOfferBlock } from "@/components/win-offer";
import { MobileMoveBar } from "@/components/mobile-move-bar";
import { MobileGameDrawer } from "@/components/mobile-game-drawer";
import { PuzzleVoteControl } from "@/components/puzzle-vote-control";
import { useGamePageController } from "@/hooks/use-game-page-controller";
import { useHistoryKeyboard } from "@/hooks/use-history-keyboard";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useEvalBar } from "@/hooks/use-eval-bar";
import { useMobileViewport } from "@/hooks/use-mobile-viewport";
import { useAppHold } from "@/lib/app-update";
import { parseBestMoveOverlay } from "@/lib/best-move-overlay";
import { avatarPawn } from "../../../shared/domain/pawns";
import type { PlayerId } from "../../../shared/domain/game-types";
import { puzzleGoalFor } from "../../../shared/domain/variant-rules";
import { getGameHandshake, getPuzzleBannerName } from "@/lib/game-session";
import { GameHelp } from "@/components/game-help";
import {
  advanceCaptureFeedback,
  initialCaptureFeedbackState,
} from "@/lib/capture-feedback";

export const Route = createFileRoute("/game/$id")({
  component: GamePage,
});

// Thin wrapper: key={id} forces React to remount the entire game page when the
// game ID changes (e.g., rematch). This ensures all hooks (eval bar, game
// controller, WebSocket connections) get a clean lifecycle per game instead of
// carrying stale state from the previous game.
function GamePage() {
  const { id } = Route.useParams();
  return <GamePageContent key={id} />;
}

function GamePageContent() {
  const { id } = Route.useParams();
  const controller = useGamePageController(id);
  const { accessKind, matching, board, timers, actions, chat, info } =
    controller;
  // While an invite waits for a friend, its window is on the board.
  const isInUse =
    controller.holdsGame &&
    (board.gameStatus === "playing" || controller.matching.isOpen);
  useAppHold(controller.holdsGame, isInUse ? "board" : undefined);
  const isSpectator = accessKind === "spectator";
  const isReplay = accessKind === "replay";
  const showsGoalDistance = info.config?.variant !== "animal-cycle";
  const captureFeedbackStateRef = useRef(initialCaptureFeedbackState());
  const [captureFeedbackKey, setCaptureFeedbackKey] = useState(0);
  const [captureFeedbackActive, setCaptureFeedbackActive] = useState(false);

  useEffect(() => {
    const advanced = advanceCaptureFeedback(captureFeedbackStateRef.current, {
      status: board.currentGameState?.status ?? "loading",
      result: board.currentGameState?.result ?? null,
      historyCursor: chat.historyNav.cursor,
    });
    captureFeedbackStateRef.current = advanced.state;
    if (advanced.emit) setCaptureFeedbackKey((key) => key + 1);
  }, [
    board.currentGameState?.status,
    board.currentGameState?.result,
    chat.historyNav.cursor,
  ]);

  useEffect(() => {
    if (captureFeedbackKey === 0) return;
    setCaptureFeedbackActive(false);
    const frame = requestAnimationFrame(() => setCaptureFeedbackActive(true));
    return () => cancelAnimationFrame(frame);
  }, [captureFeedbackKey]);

  // Each player's card shows a piece taken from the list the board draws below
  // it, so the two always agree - including on the art, which comes from the
  // same pawn object.
  const avatarPawns = useMemo(
    () => ({
      1: avatarPawn(board.boardPawns, 1),
      2: avatarPawn(board.boardPawns, 2),
    }),
    [board.boardPawns],
  );

  // The saved puzzle's name, carried client-side in the launch handshake
  // (doc §G: nothing on the game record). Spectators and shared links have
  // no handshake and fall back to the generic "Puzzle" label — correct.
  const puzzleName = useMemo(
    () => getPuzzleBannerName(getGameHandshake(id)),
    [id],
  );

  const puzzleGoal = info.config && puzzleGoalFor(info.config.variant);

  // Eval bar state
  const isActivePlayer =
    accessKind !== "spectator" &&
    accessKind !== "replay" &&
    board.gameStatus === "playing";

  useHistoryKeyboard({
    gameStatus: board.gameStatus,
    historyNav: chat.historyNav,
  });

  const evalBar = useEvalBar({
    gameId: id,
    config: info.config,
    historyCursor: chat.historyNav.cursor,
    currentState: board.currentGameState,
    historyState: board.historyGameState,
    isRatedGame: info.config?.rated ?? false,
    isActivePlayer,
    isPuzzle: false,
  });

  // Build eval bar props for BoardPanel
  const evalBarProps = useMemo((): EvalBarProps | undefined => {
    // Show eval bar when displayMode is not "off"
    const isVisible =
      evalBar.displayMode !== "off" && evalBar.toggleState === "on";
    const player1Color = board.playerColorsForBoard[1 as PlayerId] ?? "red";
    const player2Color = board.playerColorsForBoard[2 as PlayerId] ?? "blue";

    return {
      evaluation: evalBar.evaluation,
      isPending: evalBar.isPending,
      isVisible,
      player1Color,
      player2Color,
    };
  }, [
    evalBar.displayMode,
    evalBar.toggleState,
    evalBar.evaluation,
    evalBar.isPending,
    board.playerColorsForBoard,
  ]);

  // Build best-move overlay when in "eval-and-best-move" mode
  const bestMoveOverlay = useMemo(() => {
    if (evalBar.displayMode !== "eval-and-best-move" || !evalBar.bestMove)
      return null;
    const displayState =
      chat.historyNav.cursor !== null
        ? board.historyGameState
        : board.currentGameState;
    if (displayState?.status !== "playing") return null;
    return parseBestMoveOverlay(evalBar.bestMove, displayState);
  }, [
    evalBar.displayMode,
    evalBar.bestMove,
    chat.historyNav.cursor,
    board.historyGameState,
    board.currentGameState,
  ]);

  // Detect if screen is large (lg breakpoint = 1024px)
  const isLargeScreen = useMediaQuery("(min-width: 1024px)");
  const { viewportHeight } = useMobileViewport();

  // Note: Annotations are now managed by the controller (via useBoardInteractions hook)
  // and passed through board.annotations, board.previewAnnotation, etc.

  // ============================================================================
  // Layout Calculations
  // ============================================================================
  const rows = board.rows ?? 8;
  const cols = board.cols ?? 8;

  // The game board's props. The phone layout and the desktop BoardPanel draw
  // the same board from this one object, so a board prop reaches both.
  const gameBoardProps = {
    rows,
    cols,
    pawns: board.boardPawns,
    walls: bestMoveOverlay
      ? [...board.boardWalls, ...bestMoveOverlay.walls]
      : board.boardWalls,
    arrows: bestMoveOverlay
      ? [...board.stagedArrows, ...bestMoveOverlay.arrows]
      : board.stagedArrows,
    playerColors: board.playerColorsForBoard,
    onCellClick: board.onCellClick,
    onWallClick: board.onWallClick,
    onPawnClick: board.onPawnClick,
    onPawnDragStart: board.interactionLocked
      ? undefined
      : board.onPawnDragStart,
    onPawnDragEnd: board.onPawnDragEnd,
    onCellDrop: board.interactionLocked ? undefined : board.onCellDrop,
    isCellDropValid: board.interactionLocked
      ? undefined
      : board.isCellDropValid,
    lastMove: !Array.isArray(board.lastMove) ? board.lastMove : undefined,
    lastMoves: Array.isArray(board.lastMove) ? board.lastMove : undefined,
    lastWalls: board.lastWalls,
    walks: board.boardWalks,
    walksHidden: board.boardWalksHidden,
    draggingPawnId: board.draggingPawnId,
    selectedPawnId: board.selectedPawnId,
    piecesToPick: board.piecesToPick,
    disableMousePawnInteraction: board.disableMousePawnInteraction,
    stagedActionsCount: board.pendingActionsCount,
    controllablePlayerId: board.actionablePlayerId ?? undefined,
    forceReadOnly: board.primaryLocalPlayerId == null,
  } satisfies BoardProps;

  // Board sizing constants - responsive based on screen size
  const maxCellSize = 3;
  const gapSize = 0.9;
  const boardPadding = isLargeScreen ? 2 : 1;
  const containerMargin = isLargeScreen ? 1 : 0.5;
  const boardWidth = cols * maxCellSize + (cols - 1) * gapSize + boardPadding;
  const boardHeight = rows * maxCellSize + (rows - 1) * gapSize + boardPadding;

  // Minimum panel widths (rem)
  const minTimerPanelWidth = isLargeScreen ? 36 : 23;
  const minBoardPanelWidth = isLargeScreen ? 36 : 23;

  // Board width is based on board dimensions, with a minimum for action text.
  const minBoardContainerWidth = Math.max(
    boardWidth + containerMargin * 2,
    minBoardPanelWidth,
  );

  // Timers and board share the same width: max of their minimums.
  const leftColumnWidth = Math.max(minBoardContainerWidth, minTimerPanelWidth);

  // Fixed component heights
  const timerHeight = 4;
  const infoCardHeight = 6.5;
  const actionButtonsHeight = 6.3;
  const chatTabsHeight = 3;
  const chatInputHeight = 4;
  const chatChannelsHeight = 2.5;
  const stagedActionsButtonsHeight = 4.5; // Space for buttons below board (mt-4 + button height + mb-2)

  // Minimum heights for adjustable components
  const minBoardContainerHeight =
    boardHeight + containerMargin * 2 + stagedActionsButtonsHeight;
  const minChatScrollableHeight = 12;

  // Calculate gap size - responsive based on screen size
  const gap = isLargeScreen ? 1 : 0.5;

  // Right column max width
  const rightColumnMaxWidth = 25;

  // Left column total height = timer + gap + board container + gap + timer
  const leftColumnHeight =
    timerHeight + gap + minBoardContainerHeight + gap + timerHeight;

  // Right column total height = info + gap + buttons + gap + chat card
  // Chat card total includes: tabs + (channels + scrollable content + input)
  const minChatCardHeight =
    chatTabsHeight +
    chatChannelsHeight +
    minChatScrollableHeight +
    chatInputHeight;
  const rightColumnHeight =
    infoCardHeight + gap + actionButtonsHeight + gap + minChatCardHeight;

  // Determine which component needs to grow to match column heights
  const heightDiff = leftColumnHeight - rightColumnHeight;
  const adjustedBoardContainerHeight =
    heightDiff < 0
      ? minBoardContainerHeight - heightDiff
      : minBoardContainerHeight;

  // When chat card grows, only the scrollable content area grows (not tabs, channels, or input)
  // Cap the scrollable height to prevent the panel from becoming too tall
  const maxChatScrollableHeight = 10.95;
  const adjustedChatScrollableHeight = Math.min(
    heightDiff > 0
      ? minChatScrollableHeight + heightDiff
      : minChatScrollableHeight,
    maxChatScrollableHeight,
  );
  const adjustedChatCardHeight =
    chatTabsHeight +
    chatChannelsHeight +
    adjustedChatScrollableHeight +
    chatInputHeight;

  // ============================================================================
  // Mobile Layout: measure-then-size board via ResizeObserver
  // ============================================================================

  // The board's slot asks for the height of a board at full width, and flex
  // gives it what the bars and the cards leave. So nothing here knows how high
  // they are, and no bar can cover a clock.
  const boardSlotRef = useRef<HTMLDivElement>(null);
  const [boardSlot, setBoardSlot] = useState<{
    width: number;
    height: number;
    /** Pixels in one rem: a person can change it in the browser. */
    rem: number;
  } | null>(null);

  useLayoutEffect(() => {
    const el = boardSlotRef.current;
    if (!el) return;
    // Synchronous initial measurement (avoids layout flash)
    const measure = () => {
      // The size in the layout: a rect would include the turn of the capture
      // shake.
      const slot = getComputedStyle(el);
      const page = getComputedStyle(document.documentElement);
      setBoardSlot({
        width: parseFloat(slot.width),
        height: parseFloat(slot.height),
        rem: parseFloat(page.fontSize),
      });
    };
    measure();
    // Track subsequent changes (orientation, resize, keyboard, bars)
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [board.shouldRender, isLargeScreen]);

  // The desktop's chat tab can be open when a tablet is turned upright. The
  // phone layout then starts with its chat closed, and the next message needs
  // its sign.
  const { onTabChange } = chat;
  useEffect(() => {
    if (!isLargeScreen) onTabChange("history");
  }, [isLargeScreen, onTabChange]);

  // Banner stack shared by the mobile and desktop trees — defined once so the
  // two layouts cannot drift (the desktop tree used to be missing the puzzle
  // banner entirely). Compact is the mobile styling.
  const renderGameBanners = (compact: boolean) => (
    <>
      {controller.pauseDialog}
      {/* Puzzles look exactly like an ordinary game, so say what the goal is.
          Without this there is no way to tell a draw you achieved from a win you
          missed. On desktop the banner also carries the "Back to puzzles" link,
          because the slim mobile nav that holds it on mobile does not exist
          there — desktop keeps the global site nav, which knows nothing about
          puzzles. Symmetric padding keeps the goal text centered independently
          of the absolutely-positioned link. */}
      {info.isPuzzle && (
        <div
          className={`relative bg-indigo-100 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-200 text-center font-medium border-b border-indigo-200 dark:border-indigo-800 shrink-0 ${
            compact ? "py-0.5 text-xs" : "px-36 py-2 text-sm"
          }`}
        >
          {puzzleName ?? "Puzzle"}
          {puzzleGoal && `: ${puzzleGoal}`}
          {!compact && info.puzzleKind === "saved" && (
            <Link
              to="/puzzles"
              className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-1.5 hover:underline"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to puzzles
            </Link>
          )}
        </div>
      )}
      {isSpectator && (
        <div
          className={`bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 text-center font-medium border-b border-amber-200 dark:border-amber-800 shrink-0 ${
            compact ? "py-0.5 text-xs" : "py-2 text-sm"
          }`}
        >
          {!compact && <span className="mr-2">👁️</span>}
          Spectating
        </div>
      )}
      {isReplay && (
        <div
          className={`bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 text-center font-medium border-b border-amber-200 dark:border-amber-800 shrink-0 ${
            compact ? "py-0.5 text-xs" : "py-2 text-sm"
          }`}
        >
          Replay
        </div>
      )}
    </>
  );

  if (controller.isGameGone) return <GameGone />;

  // Why a rematch was refused goes before how the game ended: it answers the
  // player's last press.
  const endgameNotice =
    actions.endgame.rematchState.refusal ?? actions.endgame.resultNotice;

  if (!isLargeScreen) {
    // Board renders flush (no padding) — the measured slot IS the grid space.
    // For < 8 columns, use 8 as reference so cells don't grow oversized.
    const gapPx = 12;
    const columnsAcross = Math.max(cols, 8);
    // This page can play no more moves here: the game is over, or the seat is
    // lost.
    const isOnlyLookedAt =
      actions.endgame.gameStatus !== "playing" || board.isSeatLost;
    // The minimum tappable size, while there is something to tap. A board that
    // is only looked at may shrink to make room for the end strips (task B).
    const minCellPx = isOnlyLookedAt ? 12 : 20;
    const widthCellPx =
      boardSlot &&
      (boardSlot.width - (columnsAcross - 1) * gapPx) / columnsAcross;
    const cellPx =
      boardSlot && widthCellPx !== null
        ? Math.max(
            minCellPx,
            Math.min(
              widthCellPx,
              (boardSlot.height - (rows - 1) * gapPx) / rows,
            ),
          )
        : 32; // Before the first measurement
    const remPx = boardSlot?.rem ?? 16;
    const isShortScreen = viewportHeight < 600;
    // During a game the connection line and the reason of a refused move cover
    // the moves: a strip of its own would move the board under the player's
    // finger. Afterwards the moves stay free, because nothing on the board
    // would clear the text, and the connection line gets its strip.
    const topBarMessage = isOnlyLookedAt
      ? null
      : (board.connectionStatusText ?? board.actionError);
    const connectionStrip = isOnlyLookedAt ? board.connectionStatusText : null;

    return (
      <>
        {/* Matching panel renders above everything */}
        <MatchingStagePanel
          isOpen={matching.isOpen}
          players={matching.players}
          shareUrl={matching.shareUrl}
          statusMessage={matching.statusMessage}
          canAbort={matching.canAbort}
          onAbort={matching.onAbort}
          primaryAction={matching.primaryAction}
          matchTypeHint={matching.matchType}
          localRole={matching.localRole}
          onJoinerDismiss={matching.onJoinerDismiss}
          showShareInstructions={matching.showShareInstructions}
          waitingReason={matching.waitingReason}
        />

        <div
          data-capture-feedback-surface
          data-capture-feedback={captureFeedbackKey || undefined}
          className="flex flex-col bg-background overflow-hidden"
          style={{ height: `${viewportHeight}px` }}
        >
          {/* Slim top nav */}
          <div className="flex items-center border-b border-border pr-1 pt-(--edge-top) shrink-0">
            {/* From a puzzle, "back" means back to the candidate list you came from,
                not out to the site root - otherwise trying the next one costs two
                navigations and a scroll. */}
            <Link
              to={info.puzzleKind === "saved" ? "/puzzles" : "/"}
              aria-label={
                info.puzzleKind === "saved" ? "Back to puzzles" : "Wall Game"
              }
              // The tap area reaches over the edge of the bar.
              className="relative z-10 flex h-8 w-9 shrink-0 items-center justify-center text-muted-foreground transition-colors before:absolute before:left-0 before:top-0 before:h-11 before:w-11 hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="relative min-w-0 flex-1">
              <MobileMoveBar
                formattedHistory={chat.formattedHistory}
                historyNav={chat.historyNav}
              />
              {topBarMessage && (
                <div
                  role="status"
                  className={`absolute inset-0 z-10 flex items-center justify-center bg-background px-1 text-center text-[11px] font-medium leading-[10.5px] ${board.connectionStatusText ? "" : "text-red-500"}`}
                >
                  {topBarMessage}
                </div>
              )}
            </div>
            <GameHelp
              variant={info.config?.variant ?? info.defaultVariant}
              playerColors={board.playerColorsForBoard}
              primaryLocalPlayerId={board.primaryLocalPlayerId}
              placement="phone"
            />
          </div>

          {renderGameBanners(true)}

          {/* Main content: timers + eval bar + board — centered as a group */}
          <div
            data-capture-shake-stage
            onAnimationEnd={() => setCaptureFeedbackActive(false)}
            className={`${captureFeedbackActive ? "game-capture-shake" : ""} flex flex-col flex-1 items-center justify-center min-h-0 gap-1 py-0.5`}
          >
            {board.shouldRender ? (
              <>
                {/* Top compact timer */}
                {timers.topPlayer && (
                  <div className="w-full px-1 shrink-0">
                    <PlayerTimerCard
                      player={timers.topPlayer}
                      avatarPawn={avatarPawns[timers.topPlayer.playerId]}
                      isActive={timers.gameTurn === timers.topPlayer.playerId}
                      clockLive={timers.clockLive}
                      timeLeft={
                        timers.displayedTimeLeft?.[timers.topPlayer.playerId] ??
                        null
                      }
                      goalDistance={
                        showsGoalDistance
                          ? (timers.goalDistances[timers.topPlayer.playerId] ??
                            null)
                          : undefined
                      }
                      score={timers.getPlayerMatchScore(timers.topPlayer)}
                      gameStatus={board.gameStatus}
                      isUnlimited={timers.isUnlimited}
                      compact
                    />
                  </div>
                )}

                {/* Eval bar — outside the board, as a sibling. No empty place for
                    it: the board needs the room. */}
                {evalBarProps?.isVisible && (
                  <div className="w-full shrink-0">
                    <EvaluationBar
                      evaluation={evalBarProps.evaluation}
                      isPending={evalBarProps.isPending}
                      isVisible={evalBarProps.isVisible}
                      player1Color={evalBarProps.player1Color}
                      player2Color={evalBarProps.player2Color}
                    />
                  </div>
                )}

                {/* Board — flush, edge-to-edge */}
                <div
                  ref={boardSlotRef}
                  className="flex min-h-0 w-full items-center justify-center"
                  style={{
                    height:
                      widthCellPx === null
                        ? "100%"
                        : `${rows * widthCellPx + (rows - 1) * gapPx}px`,
                  }}
                >
                  <Board
                    {...gameBoardProps}
                    className="p-0"
                    maxWidth="max-w-full"
                    gapSizeRem={gapPx / remPx}
                    maxCellSizeRem={cellPx / remPx}
                    pawnMarginRem={Math.min(4, cellPx / 10) / remPx}
                    flush
                  />
                </div>

                {/* Bottom compact timer */}
                {timers.bottomPlayer && (
                  <div className="w-full px-1 shrink-0">
                    <PlayerTimerCard
                      player={timers.bottomPlayer}
                      avatarPawn={avatarPawns[timers.bottomPlayer.playerId]}
                      isActive={
                        timers.gameTurn === timers.bottomPlayer.playerId
                      }
                      clockLive={timers.clockLive}
                      timeLeft={
                        timers.displayedTimeLeft?.[
                          timers.bottomPlayer.playerId
                        ] ?? null
                      }
                      goalDistance={
                        showsGoalDistance
                          ? (timers.goalDistances[
                              timers.bottomPlayer.playerId
                            ] ?? null)
                          : undefined
                      }
                      score={timers.getPlayerMatchScore(timers.bottomPlayer)}
                      gameStatus={board.gameStatus}
                      isUnlimited={timers.isUnlimited}
                      compact
                    />
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center rounded border border-dashed border-border/50 bg-muted/30 text-center text-sm text-muted-foreground p-6 w-full">
                {matching.waitingMessage ?? "Waiting for players to join..."}
              </div>
            )}
          </div>

          {connectionStrip && (
            <div
              role="status"
              className="relative z-20 shrink-0 border-t border-border bg-card px-3 py-1.5 text-center text-xs text-muted-foreground"
            >
              {connectionStrip}
            </div>
          )}
          {/* The account offer after a guest's win (task B): a strip of its
              own above the next steps, so no button moves. */}
          {actions.endgame.winOffer && (
            <div className="shrink-0 border-t border-border bg-card/90 px-3 py-2">
              <WinOfferBlock
                offer={actions.endgame.winOffer}
                buttonClassName={
                  isShortScreen ? "h-8 px-2.5 text-[13px]" : "h-8 px-3 text-sm"
                }
                short={isShortScreen}
              />
            </div>
          )}
          {/* A whole sentence about how the game ended: the toolbar below cuts
              its text at two lines beside the buttons. Above the board, which
              paints over its own box on a phone held sideways. */}
          {endgameNotice && (
            <div className="relative z-20 shrink-0 border-t border-border bg-card px-3 py-2 text-center text-sm">
              {endgameNotice}
            </div>
          )}
          {/* The end of a daily video's puzzle: its next step gets a strip of
              its own, for the same reason as the vote strip below. */}
          {actions.endgame.videoPuzzleNextStep &&
            actions.endgame.handleRetryPuzzle && (
              <div className="shrink-0 flex items-center gap-2 border-t border-border bg-card/90 px-3 py-2">
                <VideoPuzzleNextStepButtons
                  {...actions.endgame.videoPuzzleNextStep}
                  handleRetryPuzzle={() =>
                    void actions.endgame.handleRetryPuzzle?.()
                  }
                  isRetryingPuzzle={actions.endgame.isRetryingPuzzle ?? false}
                  className="h-9 flex-1 text-sm"
                />
              </div>
            )}
          {/* Rate the puzzle you just beat (S-G4). Its own strip rather than
              more buttons in the toolbar below: at 390px that bar's centred
              result text runs underneath anything else on the right. The
              board area is measured, so this strip costs it a few pixels
              rather than breaking a layout budget. */}
          {actions.endgame.puzzleVote && (
            <div className="shrink-0 flex items-center justify-between gap-2 border-t border-border bg-card/90 px-3 py-1.5">
              {/* The label carries the failure message rather than the strip
                  growing a second line: swapping text keeps the row the same
                  height and the same width at 390px. */}
              <span
                className={`text-xs ${actions.endgame.puzzleVote.failed ? "text-destructive" : "text-muted-foreground"}`}
              >
                {actions.endgame.puzzleVote.failed
                  ? "Could not save — tap again"
                  : "Rate this puzzle"}
              </span>
              <PuzzleVoteControl {...actions.endgame.puzzleVote} />
            </div>
          )}

          {/* Bottom bar: the actions, then Chat and Settings */}
          <div className="flex shrink-0 items-stretch border-t border-border bg-card/90 pb-(--edge-bottom) backdrop-blur">
            <MobileActionToolbar
              live={actions.live}
              endgame={actions.endgame}
            />
            <MobileGameDrawer
              chatTabHighlighted={chat.chatTabHighlighted}
              onChatOpenChange={(isOpen) =>
                chat.onTabChange(isOpen ? "chat" : "history")
              }
              chatChannel={chat.chatChannel}
              messages={chat.messages}
              chatInput={chat.chatInput}
              onChannelChange={chat.onChannelChange}
              onInputChange={chat.onInputChange}
              onSendMessage={chat.onSendMessage}
              isSpectator={chat.isSpectator}
              isReplay={chat.isReplay}
              isTeamVariant={chat.isTeamVariant}
              isSending={chat.isSending}
              isOnlineGame={chat.isOnlineGame}
              config={info.config}
              defaultVariant={info.defaultVariant}
              defaultTimeControlPreset={info.defaultTimeControlPreset}
              sfxEnabled={info.sfxEnabled}
              onSfxToggle={info.onSfxToggle}
              musicEnabled={info.musicEnabled}
              onMusicToggle={info.onMusicToggle}
              interactionLocked={info.interactionLocked}
              isMultiplayerMatch={info.isMultiplayerMatch}
              unsupportedPlayers={info.unsupportedPlayers}
              placeholderCopy={info.placeholderCopy}
              evalToggleState={evalBar.toggleState}
              evalDisplayMode={evalBar.displayMode}
              evalToggleDisabled={evalBar.isDisabled}
              evalToggleDisabledReason={evalBar.disabledReason}
              onEvalToggle={evalBar.toggleEval}
              onBestMoveToggle={evalBar.toggleBestMove}
              evalErrorMessage={evalBar.errorMessage}
            />
          </div>
        </div>
      </>
    );
  }

  // ============================================================================
  // Desktop Layout (unchanged)
  // ============================================================================
  return (
    <>
      <div
        data-capture-feedback-surface
        data-capture-feedback={captureFeedbackKey || undefined}
        className="min-h-screen bg-background flex flex-col overflow-hidden"
      >
        {renderGameBanners(false)}

        {/* Matching panel renders null when isOpen is false */}
        <MatchingStagePanel
          isOpen={matching.isOpen}
          players={matching.players}
          shareUrl={matching.shareUrl}
          statusMessage={matching.statusMessage}
          canAbort={matching.canAbort}
          onAbort={matching.onAbort}
          primaryAction={matching.primaryAction}
          matchTypeHint={matching.matchType}
          localRole={matching.localRole}
          onJoinerDismiss={matching.onJoinerDismiss}
          showShareInstructions={matching.showShareInstructions}
          waitingReason={matching.waitingReason}
        />

        <div
          data-capture-shake-stage
          onAnimationEnd={() => setCaptureFeedbackActive(false)}
          className={`${captureFeedbackActive ? "game-capture-shake" : ""} flex-1 py-2 lg:py-4 px-2 lg:px-4 flex flex-col lg:grid items-center lg:items-start justify-start lg:justify-center mx-auto w-full lg:w-fit`}
          style={{
            gridTemplateColumns: `${leftColumnWidth}rem ${rightColumnMaxWidth}rem`,
            gap: `${gap}rem`,
          }}
        >
          {/* Left Column: Timers & Board */}
          <div
            className="flex flex-col w-full"
            style={{
              maxWidth: `${leftColumnWidth}rem`,
              gap: `${gap}rem`,
            }}
          >
            {board.shouldRender ? (
              <>
                {/* Top Player (Opponent) Timer */}
                {timers.topPlayer && (
                  <PlayerTimerCard
                    player={timers.topPlayer}
                    avatarPawn={avatarPawns[timers.topPlayer.playerId]}
                    isActive={timers.gameTurn === timers.topPlayer.playerId}
                    clockLive={timers.clockLive}
                    timeLeft={
                      timers.displayedTimeLeft?.[timers.topPlayer.playerId] ??
                      null
                    }
                    minWidthRem={minTimerPanelWidth}
                    goalDistance={
                      showsGoalDistance
                        ? (timers.goalDistances[timers.topPlayer.playerId] ??
                          null)
                        : undefined
                    }
                    score={timers.getPlayerMatchScore(timers.topPlayer)}
                    gameStatus={board.gameStatus}
                    isUnlimited={timers.isUnlimited}
                  />
                )}

                {/* Board Container */}
                <BoardPanel
                  adjustedBoardContainerHeight={adjustedBoardContainerHeight}
                  minWidthRem={minBoardContainerWidth}
                  gameState={board.gameState}
                  isLoadingConfig={board.isLoadingConfig}
                  loadError={board.loadError}
                  primaryLocalPlayerId={board.primaryLocalPlayerId}
                  boardProps={gameBoardProps}
                  stagedActions={board.stagedActions}
                  premovedActions={board.premovedActions}
                  oneOfTwoUsed={board.oneOfTwoUsed}
                  activeLocalPlayerId={board.activeLocalPlayerId}
                  hasActionMessage={board.hasActionMessage}
                  actionError={board.actionError}
                  actionStatusText={board.actionStatusText}
                  takesNoAction={board.takesNoAction}
                  clearStagedActions={board.clearStagedActions}
                  commitStagedActions={board.commitStagedActions}
                  annotations={board.annotations}
                  previewAnnotation={board.previewAnnotation}
                  arrowDragStateRef={board.arrowDragStateRef}
                  onWallSlotRightClick={board.onWallSlotRightClick}
                  onCellRightClickDragStart={board.onCellRightClickDragStart}
                  onCellRightClickDragMove={board.onCellRightClickDragMove}
                  onCellRightClickDragEnd={board.onCellRightClickDragEnd}
                  onArrowDragFinalize={board.onArrowDragFinalize}
                  evalBarProps={evalBarProps}
                />

                {/* Bottom Player (You) Timer */}
                {timers.bottomPlayer && (
                  <PlayerTimerCard
                    player={timers.bottomPlayer}
                    avatarPawn={avatarPawns[timers.bottomPlayer.playerId]}
                    isActive={timers.gameTurn === timers.bottomPlayer.playerId}
                    clockLive={timers.clockLive}
                    timeLeft={
                      timers.displayedTimeLeft?.[
                        timers.bottomPlayer.playerId
                      ] ?? null
                    }
                    minWidthRem={minTimerPanelWidth}
                    goalDistance={
                      showsGoalDistance
                        ? (timers.goalDistances[timers.bottomPlayer.playerId] ??
                          null)
                        : undefined
                    }
                    score={timers.getPlayerMatchScore(timers.bottomPlayer)}
                    gameStatus={board.gameStatus}
                    isUnlimited={timers.isUnlimited}
                  />
                )}
              </>
            ) : (
              <div
                className="flex flex-1 items-center justify-center rounded border border-dashed border-border/50 bg-muted/30 text-center text-sm text-muted-foreground p-6"
                style={{
                  minHeight: `${adjustedBoardContainerHeight}rem`,
                }}
              >
                {matching.waitingMessage ?? "Waiting for players to join..."}
              </div>
            )}
          </div>

          {/* Right Column: Info, Actions & Chat */}
          <div
            className="flex flex-col w-full"
            style={{
              gap: `${gap}rem`,
              maxWidth: `${rightColumnMaxWidth}rem`,
            }}
          >
            <div className="order-3 lg:order-1">
              <GameInfoPanel
                config={info.config}
                defaultVariant={info.defaultVariant}
                defaultTimeControlPreset={info.defaultTimeControlPreset}
                sfxEnabled={info.sfxEnabled}
                onSfxToggle={info.onSfxToggle}
                musicEnabled={info.musicEnabled}
                onMusicToggle={info.onMusicToggle}
                interactionLocked={info.interactionLocked}
                isMultiplayerMatch={info.isMultiplayerMatch}
                unsupportedPlayers={info.unsupportedPlayers}
                placeholderCopy={info.placeholderCopy}
                evalToggleState={evalBar.toggleState}
                evalDisplayMode={evalBar.displayMode}
                evalToggleDisabled={evalBar.isDisabled}
                evalToggleDisabledReason={evalBar.disabledReason}
                onEvalToggle={evalBar.toggleEval}
                onBestMoveToggle={evalBar.toggleBestMove}
                evalErrorMessage={evalBar.errorMessage}
                playerColorsForBoard={board.playerColorsForBoard}
                primaryLocalPlayerId={board.primaryLocalPlayerId}
              />
            </div>

            <div className="order-1 lg:order-2">
              <ActionsPanel live={actions.live} endgame={actions.endgame} />
            </div>

            <div className="order-2 lg:order-3">
              <MoveListAndChatPanel
                adjustedChatCardHeight={adjustedChatCardHeight}
                activeTab={chat.activeTab}
                onTabChange={chat.onTabChange}
                formattedHistory={chat.formattedHistory}
                historyNav={chat.historyNav}
                hasNewMovesWhileRewound={chat.hasNewMovesWhileRewound}
                historyTabHighlighted={chat.historyTabHighlighted}
                chatTabHighlighted={chat.chatTabHighlighted}
                chatChannel={chat.chatChannel}
                messages={chat.messages}
                chatInput={chat.chatInput}
                onChannelChange={chat.onChannelChange}
                onInputChange={chat.onInputChange}
                onSendMessage={chat.onSendMessage}
                isSpectator={chat.isSpectator}
                isReplay={chat.isReplay}
                isTeamVariant={chat.isTeamVariant}
                isSending={chat.isSending}
                isOnlineGame={chat.isOnlineGame}
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
