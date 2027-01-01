import { Button } from "@/components/ui/button";
import type { VideoPuzzleNextStep } from "@/components/video-puzzle-next-step";
import {
  Flag,
  Handshake,
  RotateCcw,
  Timer,
  Trophy,
  LogOut,
  X,
} from "lucide-react";
import type { PlayerId } from "../../../shared/domain/game-types";
import type { RematchState } from "@/hooks/use-game-page-controller";
import type {
  DrawDecisionPromptState,
  TakebackDecisionPromptState,
  PendingDrawOfferState,
  PendingTakebackRequestState,
  PassiveNotice,
  OutgoingTimeInfo,
} from "@/hooks/use-meta-game-actions";
import type { ResolveGameAccessResponse } from "../../../shared/contracts/games";

type AccessKind = ResolveGameAccessResponse["kind"] | null;

export interface MobileToolbarLiveProps {
  drawDecisionPrompt: DrawDecisionPromptState | null;
  takebackDecisionPrompt: TakebackDecisionPromptState | null;
  getPlayerName: (playerId: PlayerId) => string;
  respondToDrawPrompt: (decision: "accept" | "reject") => void;
  respondToTakebackPrompt: (decision: "allow" | "decline") => void;
  resignFlowPlayerId: PlayerId | null;
  /** Two people play on this device: the question names the one it is for. */
  isSharedDevice: boolean;
  pendingDrawForLocal: boolean;
  pendingDrawOffer: PendingDrawOfferState | null;
  takebackPendingForLocal: boolean;
  pendingTakebackRequest: PendingTakebackRequestState | null;
  outgoingTimeInfo: OutgoingTimeInfo | null;
  canCancelDrawOffer: boolean | null;
  canCancelTakebackRequest: boolean | null;
  incomingPassiveNotice: PassiveNotice | null;
  handleCancelResign: () => void;
  handleConfirmResign: () => void;
  handleCancelDrawOffer: () => void;
  handleCancelTakebackRequest: () => void;
  handleDismissOutgoingInfo: () => void;
  handleDismissIncomingNotice: () => void;
  actionButtonsDisabled: boolean;
  manualActionsDisabled: boolean;
  hasTakebackHistory: boolean;
  handleStartResign: () => void;
  handleOfferDraw: () => void;
  handleRequestTakeback: () => void;
  handleGiveTime: () => void;
  isUnlimited: boolean;
}

export interface MobileToolbarEndgameProps {
  gameStatus: "playing" | "finished" | "aborted";
  /** e.g. "Nil won", "Draw", "Game aborted". Formatted by the controller. */
  resultHeadline: string;
  /** e.g. "Capture", "No rating or record change". May be empty. */
  resultDetail: string;
  rematchState: RematchState;
  rematchStatusText: string;
  userRematchResponse: "pending" | "accepted" | "declined" | null;
  handleAcceptRematch: () => void;
  handleDeclineRematch: () => void;
  handleProposeRematch: () => void;
  openRematchWindow: () => void;
  handleExitAfterMatch: () => void;
  isMultiplayerMatch: boolean;
  /** Puzzles have no rematch; retry (same position, same seat) takes its place. */
  isPuzzle?: boolean;
  handleRetryPuzzle?: () => void;
  isRetryingPuzzle?: boolean;
  /**
   * At the end of a daily video's puzzle the next step is its own strip above
   * this bar (routes/game.$id.tsx), for the same reason as the vote below; the
   * bar then shows no Retry of its own.
   */
  videoPuzzleNextStep?: VideoPuzzleNextStep;
  // The puzzle vote control is deliberately NOT in this bar: at 390px the
  // centred result text runs under any extra buttons on the right — measured
  // in a browser, not guessed — so the mobile game page renders it as its own
  // slim strip above this toolbar (see `routes/game.$id.tsx`).
  primaryLocalPlayerId: PlayerId | null;
  spectatorRematchGameId?: string | null;
  handleFollowSpectatorRematch?: () => void;
  canFollowSpectatorRematch: boolean;
  accessKind: AccessKind;
  isReadOnly: boolean;
}

interface MobileActionToolbarProps {
  live: MobileToolbarLiveProps;
  endgame: MobileToolbarEndgameProps;
}

/**
 * The actions on the phone's game page: the left part of the bottom bar, in
 * place of the full ActionsPanel.
 */
export function MobileActionToolbar({
  live,
  endgame,
}: MobileActionToolbarProps) {
  const {
    drawDecisionPrompt,
    takebackDecisionPrompt,
    resignFlowPlayerId,
    isSharedDevice,
    getPlayerName,
    pendingDrawForLocal,
    pendingDrawOffer,
    takebackPendingForLocal,
    pendingTakebackRequest,
    incomingPassiveNotice,
    handleCancelResign,
    handleConfirmResign,
    handleCancelDrawOffer,
    handleCancelTakebackRequest,
    handleDismissIncomingNotice,
    actionButtonsDisabled,
    manualActionsDisabled,
    hasTakebackHistory,
    handleStartResign,
    handleOfferDraw,
    handleRequestTakeback,
    handleGiveTime,
    isUnlimited,
    canCancelDrawOffer,
    canCancelTakebackRequest,
    respondToDrawPrompt,
    respondToTakebackPrompt,
  } = live;

  const {
    gameStatus,
    resultHeadline,
    resultDetail,
    rematchState,
    userRematchResponse,
    handleAcceptRematch,
    handleDeclineRematch,
    handleProposeRematch,
    handleExitAfterMatch,
    isMultiplayerMatch,
    isPuzzle = false,
    handleRetryPuzzle,
    isRetryingPuzzle = false,
    videoPuzzleNextStep,
    primaryLocalPlayerId,
    spectatorRematchGameId,
    handleFollowSpectatorRematch,
    canFollowSpectatorRematch,
    isReadOnly,
  } = endgame;

  const isReadOnlyView = isReadOnly || primaryLocalPlayerId === null;
  const actionsDisabled = actionButtonsDisabled || isReadOnlyView;
  const manualActionsBlocked = manualActionsDisabled || isReadOnlyView;

  const barClass =
    "flex min-h-10 min-w-0 flex-1 items-center justify-center px-1";
  // The end of a sentence is its news, so it wraps. Three lines fit in the row.
  const sentenceClass =
    "-my-1 min-w-0 flex-1 text-xs leading-[13px] wrap-anywhere";

  // ── Endgame toolbar ──
  if (gameStatus === "finished") {
    const isIncomingOffer =
      isMultiplayerMatch &&
      rematchState.status === "pending" &&
      primaryLocalPlayerId != null &&
      rematchState.offerer != null &&
      rematchState.offerer !== primaryLocalPlayerId;

    const isOutgoingOffer =
      isMultiplayerMatch &&
      rematchState.status === "pending" &&
      primaryLocalPlayerId != null &&
      rematchState.offerer === primaryLocalPlayerId;

    const canPropose =
      !isReadOnlyView &&
      isMultiplayerMatch &&
      !isPuzzle &&
      (rematchState.status === "idle" || rematchState.status === "declined");

    const spectatorFollowHandler =
      canFollowSpectatorRematch && handleFollowSpectatorRematch
        ? handleFollowSpectatorRematch
        : undefined;

    return (
      <div className={`${barClass} gap-2 py-1`}>
        {/* The result text takes the room the buttons leave, centred there,
            and wraps to three lines at most before it reaches them. */}
        <div className="flex-1 min-w-0 flex items-center justify-center">
          <Trophy className="w-4 h-4 text-yellow-500 shrink-0 mr-1.5 max-[340px]:hidden" />
          <span className="-my-1 text-xs font-medium leading-[13px] text-center line-clamp-3">
            {resultHeadline}
            {resultDetail ? ` - ${resultDetail}` : ""}
          </span>
        </div>
        {/* Action buttons on the right */}
        <div className="flex gap-1 shrink-0">
          {isReadOnlyView ? (
            spectatorFollowHandler && spectatorRematchGameId ? (
              <Button
                size="sm"
                className="h-7 px-2 text-[10px]"
                onClick={spectatorFollowHandler}
              >
                Watch
              </Button>
            ) : null
          ) : (
            <>
              {isPuzzle && handleRetryPuzzle && !videoPuzzleNextStep && (
                <Button
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={handleRetryPuzzle}
                  disabled={isRetryingPuzzle}
                >
                  {isRetryingPuzzle ? "Retrying…" : "Retry"}
                </Button>
              )}
              {canPropose && (
                <Button
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={handleProposeRematch}
                >
                  Rematch
                </Button>
              )}
              {isOutgoingOffer && (
                <Button size="sm" className="h-7 px-2 text-[10px]" disabled>
                  Proposed...
                </Button>
              )}
              {((rematchState.status === "pending" && !isMultiplayerMatch) ||
                isIncomingOffer) && (
                <>
                  <Button
                    size="sm"
                    className="h-7 px-2 text-[10px]"
                    onClick={handleAcceptRematch}
                    disabled={userRematchResponse === "accepted"}
                  >
                    {userRematchResponse === "accepted" ? "OK" : "Accept"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[10px]"
                    onClick={handleDeclineRematch}
                    disabled={userRematchResponse === "declined"}
                  >
                    No
                  </Button>
                </>
              )}
              {rematchState.status === "starting" && (
                <span className="text-[10px] animate-pulse text-primary font-medium">
                  Starting...
                </span>
              )}
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            // The tap area reaches over the edges of the small button.
            className="relative h-7 px-1.5 text-[10px] before:absolute before:-inset-x-1 before:-inset-y-2"
            aria-label="Exit"
            onClick={handleExitAfterMatch}
          >
            <LogOut className="w-3 h-3" />
          </Button>
        </div>
      </div>
    );
  }

  // ── Resign confirmation ──
  if (resignFlowPlayerId) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <span className={`${sentenceClass} text-muted-foreground`}>
          {isSharedDevice
            ? `${getPlayerName(resignFlowPlayerId)}: resign?`
            : "Resign?"}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[10px]"
          onClick={handleCancelResign}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          variant="destructive"
          className="h-7 px-2 text-[10px]"
          onClick={handleConfirmResign}
        >
          Resign
        </Button>
      </div>
    );
  }

  // ── Incoming draw/takeback decision ──
  if (drawDecisionPrompt) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <Handshake className="w-4 h-4 text-primary shrink-0" />
        <span className={sentenceClass}>Draw offer</span>
        <Button
          size="sm"
          className="h-7 px-2 text-[10px]"
          onClick={() => respondToDrawPrompt("accept")}
        >
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[10px]"
          onClick={() => respondToDrawPrompt("reject")}
        >
          Decline
        </Button>
      </div>
    );
  }

  if (takebackDecisionPrompt) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <RotateCcw className="w-4 h-4 shrink-0" />
        <span className={sentenceClass}>Takeback request</span>
        <Button
          size="sm"
          className="h-7 px-2 text-[10px]"
          onClick={() => respondToTakebackPrompt("allow")}
        >
          Allow
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[10px]"
          onClick={() => respondToTakebackPrompt("decline")}
        >
          Decline
        </Button>
      </div>
    );
  }

  // ── Incoming passive notice ──
  if (incomingPassiveNotice && !isReadOnlyView) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <span className={sentenceClass}>{incomingPassiveNotice.message}</span>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-1.5 text-[10px]"
          aria-label="Close"
          onClick={handleDismissIncomingNotice}
        >
          <X className="w-3 h-3" />
        </Button>
      </div>
    );
  }

  // ── Pending outgoing offers ──
  if (pendingDrawForLocal && pendingDrawOffer) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <Handshake className="w-4 h-4 shrink-0" />
        <span className={sentenceClass}>Draw offered...</span>
        {canCancelDrawOffer !== null && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-[10px]"
            onClick={handleCancelDrawOffer}
            disabled={!canCancelDrawOffer}
          >
            Cancel
          </Button>
        )}
      </div>
    );
  }

  if (takebackPendingForLocal && pendingTakebackRequest) {
    return (
      <div className={`${barClass} gap-2 py-1`}>
        <RotateCcw className="w-4 h-4 shrink-0" />
        <span className={sentenceClass}>Takeback requested...</span>
        {canCancelTakebackRequest !== null && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-[10px]"
            onClick={handleCancelTakebackRequest}
            disabled={!canCancelTakebackRequest}
          >
            Cancel
          </Button>
        )}
      </div>
    );
  }

  // ── Default: action buttons ──
  return (
    <div className={barClass}>
      <div className="flex min-w-0 -my-0.5">
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink"
          onClick={handleStartResign}
          disabled={actionsDisabled}
          title="Resign"
          aria-label="Resign"
        >
          <Flag className="w-4 h-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink"
          onClick={handleOfferDraw}
          disabled={
            actionsDisabled || manualActionsBlocked || Boolean(pendingDrawOffer)
          }
          title="Offer Draw"
          aria-label="Offer Draw"
        >
          <Handshake className="w-4 h-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink"
          onClick={handleRequestTakeback}
          disabled={
            actionsDisabled ||
            manualActionsBlocked ||
            Boolean(pendingTakebackRequest) ||
            !hasTakebackHistory
          }
          title="Request Takeback"
          aria-label="Request Takeback"
        >
          <RotateCcw className="w-4 h-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink"
          onClick={handleGiveTime}
          disabled={actionsDisabled || manualActionsBlocked || isUnlimited}
          title="Give Time"
          aria-label="Give Time"
        >
          <Timer className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
