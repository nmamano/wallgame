/** @jsxImportSource react */
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useBotsQuery, useRecommendedBotsQuery } from "@/hooks/use-bots";
import type { BotGameStarter } from "@/hooks/use-start-bot-game";
import { boardSizeLabel } from "@/lib/board-size-label";
import { appBuild } from "@/lib/site-origin";
import {
  botOfferKey,
  otherBotOffers,
  type BotGameSetup,
  type BotOffer,
} from "@/lib/bot-offers";

/** The bot games without a card, one row each; a tap starts the game. */
export function OtherBotRows({
  offers,
  startingKey,
  onPlay,
}: {
  offers: BotOffer[];
  startingKey: string | null;
  onPlay: (offer: BotOffer) => void;
}) {
  if (offers.length === 0) return null;
  return (
    <ul className="divide-y rounded-[10px] border">
      {offers.map((offer) => {
        const key = botOfferKey(offer);
        const { name, isOfficial } = offer.bot;
        const size = boardSizeLabel(offer.boardWidth, offer.boardHeight);
        return (
          <li key={key}>
            <button
              type="button"
              onClick={() => onPlay(offer)}
              aria-disabled={startingKey !== null}
              aria-label={`Play ${name} ${size}`}
              aria-busy={startingKey === key}
              className="flex w-full cursor-pointer items-center gap-3 rounded-[9px] px-3.5 py-3 text-left text-sm transition-colors outline-none hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-50 sm:px-[18px] sm:py-3.5 sm:text-[15px]"
            >
              <span className="min-w-0 truncate">{name}</span>
              <Badge variant={isOfficial ? "default" : "outline"}>
                {isOfficial ? "official" : "custom"}
              </Badge>
              {startingKey === key && (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              )}
              <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
                {size}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The rows for `setup`, once both bot lists are here; nothing before that. */
export function OtherBots({
  setup,
  starter,
}: {
  setup: BotGameSetup;
  starter: BotGameStarter;
}) {
  const matching = useBotsQuery(setup);
  const recommended = useRecommendedBotsQuery(setup.variant, setup.randomStart);
  if (!starter.ready || matching.isLoading || recommended.isLoading) {
    return null;
  }
  return (
    <OtherBotRows
      offers={otherBotOffers(
        matching.data?.bots ?? [],
        recommended.data?.bots ?? [],
        setup,
        appBuild() !== undefined,
      )}
      startingKey={starter.startingKey}
      onPlay={(offer) => starter.start(offer, setup)}
    />
  );
}
