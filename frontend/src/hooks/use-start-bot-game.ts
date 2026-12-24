import { useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { SettingsState } from "@/hooks/use-settings";
import { usePlayVsBotMutation } from "@/hooks/use-bots";
import {
  botOfferKey,
  type BotGameSetup,
  type BotOffer,
} from "@/lib/bot-offers";
import { saveGameHandshake } from "@/lib/game-session";

export interface BotGameStarter {
  /** False until the player's own look and setup are known. */
  ready: boolean;
  /** The offer (botOfferKey) whose game is starting, or null. */
  startingKey: string | null;
  /** Why the last start failed, with the setup that it was for. */
  error: { setup: BotGameSetup; message: string } | null;
  start: (offer: BotOffer, setup: BotGameSetup) => void;
}

/**
 * Starts a game against a bot and opens it. The one place that does, for the
 * home page and for /play.
 */
export function useStartBotGame(
  settings: SettingsState,
  ready: boolean,
): BotGameStarter {
  const router = useRouter();
  const { mutateAsync: createBotGame } = usePlayVsBotMutation();
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const [error, setError] = useState<BotGameStarter["error"]>(null);
  // The buttons stay clickable (aria-disabled), so this stops a second tap.
  const isStarting = useRef(false);

  const startGame = async (offer: BotOffer, setup: BotGameSetup) => {
    if (!ready || isStarting.current) return;
    isStarting.current = true;
    setStartingKey(botOfferKey(offer));
    setError(null);
    // The home page has not loaded the game page's code (main.tsx): fetch it
    // while the server makes the game. If this fails, the navigation below
    // tries again and handles it.
    router
      .loadRouteChunk(router.routesById["/game/$id"])
      ?.catch(() => undefined);
    try {
      const response = await createBotGame({
        botId: offer.bot.id,
        config: {
          variant: setup.variant,
          randomStart: setup.randomStart,
          boardWidth: offer.boardWidth,
          boardHeight: offer.boardHeight,
        },
        hostDisplayName: settings.displayName,
        hostAppearance: {
          pawnColor: settings.pawnColor,
          dogSkin: settings.dogPawn,
          catSkin: settings.catPawn,
          mouseSkin: settings.mousePawn,
          elephantSkin: settings.elephantPawn,
          homeSkin: settings.homePawn,
        },
      });
      saveGameHandshake({
        gameId: response.gameId,
        token: response.token,
        socketToken: response.socketToken,
        role: response.role,
        playerId: response.playerId,
        shareUrl: response.shareUrl,
      });
      // Still "starting" until the game page shows, so that a tap in between
      // cannot start a second game.
      await router.navigate({ to: `/game/${response.gameId}` });
    } catch (cause) {
      setError({
        setup,
        message:
          cause instanceof Error
            ? cause.message
            : "Unable to start a bot game right now.",
      });
    } finally {
      isStarting.current = false;
      setStartingKey(null);
    }
  };

  return {
    ready,
    startingKey,
    error,
    start: (offer, setup) => void startGame(offer, setup),
  };
}
