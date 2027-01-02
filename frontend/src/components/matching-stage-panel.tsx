import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Check, Copy, Loader2, Share2, User, Users } from "lucide-react";
import { isEmbedded } from "@/lib/embedded-mode";
import { isPhoneApp, onPhone } from "@/lib/on-phone";
import type { PlayerType } from "@/lib/gameViewModel";
import type { MatchType } from "../../../shared/domain/game-types";
import type {
  GameAccessWaitingReason,
  GameRole,
} from "../../../shared/contracts/games";
import { AuthLink } from "@/components/auth-link";

export interface MatchingPlayer {
  id: string;
  type: PlayerType;
  name: string;
  isReady: boolean;
  isYou: boolean;
  isConnected?: boolean;
  role?: GameRole;
  statusOverride?: "aborted";
}

interface MatchingStagePanelProps {
  isOpen: boolean;
  players: MatchingPlayer[];
  shareUrl?: string;
  statusMessage?: string;
  canAbort?: boolean;
  onAbort: () => void;
  primaryAction?: {
    label: string;
    description?: string;
    onClick: () => void;
    disabled?: boolean;
  };
  matchTypeHint: MatchType | null;
  localRole: GameRole | null;
  onJoinerDismiss: () => void;
  showShareInstructions: boolean;
  waitingReason?: GameAccessWaitingReason | null;
}

export function MatchingStagePanel({
  isOpen,
  players,
  shareUrl,
  statusMessage,
  canAbort = true,
  onAbort,
  primaryAction,
  matchTypeHint,
  localRole,
  onJoinerDismiss,
  showShareInstructions,
  waitingReason,
}: MatchingStagePanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyLink = () => {
    if (!shareUrl || typeof navigator === "undefined") return;
    void navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getPlayerIcon = () => {
    return <User className="h-5 w-5" />;
  };

  const resolveOnlineOpponentLabel = () => {
    if (matchTypeHint === null) {
      return "Opponent";
    }
    return matchTypeHint === "matchmaking" ? "Matched Player" : "Friend";
  };

  const getPlayerLabel = (player: MatchingPlayer) => {
    if (!player.isReady) {
      return player.isYou ? player.name || "You" : "Open Seat";
    }
    switch (player.type) {
      case "you":
        // Prefer the resolved display name ("BEANA", "Guest", etc.) for the local player.
        // Fall back to "You" if no name is available.
        return player.name || "You";
      case "friend":
      case "matched-user":
        return player.name || resolveOnlineOpponentLabel();
      default:
        return player.name;
    }
  };

  const renderFriendShareInstructions = () => (
    <div className="mt-2 space-y-2">
      <p className="text-sm text-muted-foreground">
        Share this link with your friend:
      </p>
      <div className="flex items-center gap-2">
        <code className="flex-1 bg-muted p-2 rounded text-xs truncate">
          {shareUrl ?? "Share link unavailable"}
        </code>
        <Button
          size="icon"
          variant="outline"
          className="h-8 w-8 shrink-0"
          onClick={handleCopyLink}
          disabled={!shareUrl}
        >
          {copied ? (
            <Check className="h-4 w-4 text-green-500" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </Button>
        {isPhoneApp() && (
          <Button
            size="icon"
            variant="outline"
            className="h-8 w-8 shrink-0"
            aria-label="Share"
            onClick={() => void onPhone((phone) => phone.share(shareUrl ?? ""))}
            disabled={!shareUrl}
          >
            <Share2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );

  const renderOnlineOpponentInstructions = (player: MatchingPlayer) => {
    if (waitingReason === "host-aborted") {
      return (
        <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          The creator aborted this game.
        </div>
      );
    }
    if (waitingReason === "rated-requires-login") {
      // A portal frame cannot reach Kinde, so offering the links there would
      // put two dead ends in front of the player. See lib/embedded-mode.ts.
      return (
        <div className="mt-2 text-sm text-muted-foreground">
          This game is rated, so both players need an account.
          {!isEmbedded() && (
            <>
              {" "}
              <AuthLink className="underline" action="register">
                Sign up
              </AuthLink>{" "}
              or{" "}
              <AuthLink className="underline" action="login">
                log in
              </AuthLink>{" "}
              to take the seat.
            </>
          )}
        </div>
      );
    }
    if (
      showShareInstructions &&
      matchTypeHint === "friend" &&
      player.role === "joiner" &&
      !player.isReady
    ) {
      return renderFriendShareInstructions();
    }
    return (
      <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        Waiting for someone to join...
      </div>
    );
  };

  const renderInstructions = (player: MatchingPlayer) => {
    if (player.isReady) return null;

    if (player.type === "friend" || player.type === "matched-user") {
      return renderOnlineOpponentInstructions(player);
    }

    return null;
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open) return;
        if (localRole === "host" && canAbort) {
          onAbort();
        } else {
          onJoinerDismiss();
        }
      }}
    >
      {/* Closing this ends the game for both players, so the phone's back button
          asks first (lib/phone.ts). */}
      <DialogContent className="sm:max-w-md" data-back-asks>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Waiting for players
          </DialogTitle>
          {statusMessage && (
            <p className="text-sm text-muted-foreground">{statusMessage}</p>
          )}
        </DialogHeader>

        {/* min-w-0: or the link, which does not wrap, makes the cards wider than a
            phone's screen. */}
        <div className="min-w-0 space-y-4 py-4">
          {players.map((player) => (
            <Card key={player.id} className="p-4 border-border/50">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 font-medium">
                  <span className="flex min-w-0 items-center gap-2 [&>svg]:shrink-0">
                    {getPlayerIcon()}
                    <span className="min-w-0 wrap-anywhere">
                      {getPlayerLabel(player)}
                    </span>
                  </span>
                  {player.isYou && (
                    <span className="text-xs text-muted-foreground">(You)</span>
                  )}
                  {typeof player.isConnected === "boolean" && (
                    <span
                      className={`flex items-center gap-1 text-xs ${
                        player.isConnected
                          ? "text-green-600"
                          : "text-muted-foreground"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          player.isConnected ? "bg-green-500" : "bg-gray-400"
                        }`}
                      />
                      {player.isConnected ? "Connected" : "Waiting"}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {player.statusOverride === "aborted" ? (
                    <span className="flex items-center gap-1 text-sm text-red-600 font-medium">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Aborted
                    </span>
                  ) : player.isReady ? (
                    <span className="flex items-center gap-1 text-sm text-green-600 font-medium">
                      <Check className="h-4 w-4" />
                      Ready
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-sm text-amber-600 font-medium">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Waiting
                    </span>
                  )}
                </div>
              </div>
              {renderInstructions(player)}
            </Card>
          ))}
          {primaryAction && (
            <div className="space-y-2">
              {primaryAction.description && (
                <p className="text-sm text-muted-foreground">
                  {primaryAction.description}
                </p>
              )}
              <Button
                className="w-full"
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
              >
                {primaryAction.label}
              </Button>
            </div>
          )}
        </div>

        {localRole === "host" && canAbort && (
          <div className="flex justify-center">
            <Button variant="destructive" onClick={onAbort}>
              Abort Game
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
