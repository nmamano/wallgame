/** @jsxImportSource react */
import { useId, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { PawnImage } from "@/components/pawn-image";
import { Skeleton } from "@/components/ui/skeleton";
import { useBotsQuery } from "@/hooks/use-bots";
import type { BotGameStarter } from "@/hooks/use-start-bot-game";
import {
  botOfferKey,
  noOfficialBotMessage,
  officialBotOffers,
  type BotGameSetup,
  type BotOffer,
} from "@/lib/bot-offers";
import { resolvePawnStyleSrc } from "@/lib/pawn-style";
import { colorFilterMap, resolvePlayerColor } from "@/lib/player-colors";
import { cn } from "@/lib/utils";

// Three cards fill a row; one or two stand in its middle.
const ROW = "flex flex-wrap justify-center gap-2.5 sm:gap-5";
const CARD =
  "relative flex w-[calc((100%-1.25rem)/3)] flex-col items-center rounded-[14px] border-2 bg-card px-1.5 pt-3.5 pb-3 text-center text-card-foreground sm:w-[calc((100%-2.5rem)/3)] sm:px-3 sm:pt-6 sm:pb-5";
const CAT = "mb-2 size-[78px] sm:mb-3.5 sm:size-[132px]";
// Two lines on a phone, where the longest name needs them.
const NAME =
  "flex min-h-[2.2em] items-center font-serif text-[17px] leading-[1.1] font-bold sm:min-h-[1.1em] sm:text-[23px]";
const PLAY =
  "mt-2 flex w-[88%] items-center justify-center rounded-[9px] border py-2 text-sm leading-normal font-semibold sm:mt-3.5 sm:w-[70%] sm:py-2.5 sm:text-base";

function BotCard({
  offer,
  highlighted,
  startingKey,
  onPlay,
}: {
  offer: BotOffer;
  highlighted: boolean;
  startingKey: string | null;
  onPlay: () => void;
}) {
  const tagId = useId();
  const { name, appearance } = offer.bot;
  const isStarting = startingKey === botOfferKey(offer);
  return (
    <button
      type="button"
      onClick={onPlay}
      // Not `disabled`: that takes the focus away, and after a failed start a
      // keyboard player would be at the top of the page.
      aria-disabled={startingKey !== null}
      aria-label={`Play ${name}`}
      aria-describedby={highlighted ? tagId : undefined}
      aria-busy={isStarting}
      className={cn(
        CARD,
        "cursor-pointer transition-all duration-300 outline-none focus-visible:ring-[3px] focus-visible:ring-ring aria-disabled:cursor-default",
        highlighted
          ? "border-primary shadow-[0_0_26px_color-mix(in_srgb,var(--primary)_28%,transparent)]"
          : "border-border not-aria-disabled:hover:border-primary",
        startingKey !== null && !isStarting && "opacity-50",
      )}
    >
      {highlighted && (
        <span
          id={tagId}
          className="absolute -top-3 rounded-full bg-primary px-[11px] py-[3px] text-[11px] leading-normal font-bold whitespace-nowrap text-primary-foreground sm:text-[13px]"
        >
          Start here
        </span>
      )}
      <PawnImage
        src={resolvePawnStyleSrc(appearance.catStyle, "cat")}
        alt=""
        className={CAT}
        imageStyle={{
          filter: colorFilterMap[resolvePlayerColor(appearance.color)],
        }}
        draggable={false}
      />
      <span className={NAME}>{name}</span>
      <span
        className={cn(
          PLAY,
          highlighted
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border",
        )}
      >
        {isStarting ? (
          // As tall as the word that it replaces.
          <Loader2 className="h-[1lh] animate-spin" aria-hidden="true" />
        ) : (
          "Play"
        )}
      </span>
    </button>
  );
}

/** A card's own boxes, empty, so that nothing moves when the bots arrive. */
function BotCardPlaceholder() {
  return (
    <div className={cn(CARD, "border-border")} aria-hidden="true">
      <Skeleton className={CAT} />
      <span className={cn(NAME, "w-[70%]")}>
        <Skeleton className="h-[1em] w-full" />
      </span>
      <Skeleton className={cn(PLAY, "border-transparent")}>&nbsp;</Skeleton>
    </div>
  );
}

/**
 * The site's own bots, one card each; a tap starts the game. `offers` is null
 * while they load. The home page and /play both show this.
 */
export function BotCards({
  offers,
  unavailable,
  startingKey,
  error,
  onPlay,
}: {
  offers: BotOffer[] | null;
  /** Shown in place of the cards when there is no bot. */
  unavailable: string;
  startingKey: string | null;
  error: string | null;
  onPlay: (offer: BotOffer) => void;
}) {
  let content: ReactNode;
  if (offers === null) {
    content = (
      <div className={ROW} aria-busy="true">
        <BotCardPlaceholder />
        <BotCardPlaceholder />
        <BotCardPlaceholder />
      </div>
    );
  } else if (offers.length === 0) {
    content = (
      <p className="rounded-[14px] border-2 border-border bg-card px-4 py-6 text-center text-muted-foreground">
        {unavailable}
      </p>
    );
  } else {
    content = (
      <div className={ROW}>
        {offers.map((offer, index) => (
          <BotCard
            key={botOfferKey(offer)}
            offer={offer}
            // The server lists the gentlest bot first. Among several, a new
            // player starts there; a bot that is alone needs no such advice.
            highlighted={index === 0 && offers.length > 1}
            startingKey={startingKey}
            onPlay={() => onPlay(offer)}
          />
        ))}
      </div>
    );
  }
  return (
    <div>
      {content}
      {error && (
        <p role="alert" className="mt-3 text-center text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** The cards of the official bots that play `setup`. */
export function OfficialBotCards({
  setup,
  starter,
}: {
  setup: BotGameSetup;
  starter: BotGameStarter;
}) {
  const { data, isLoading } = useBotsQuery(setup);
  return (
    <BotCards
      offers={
        isLoading || !starter.ready
          ? null
          : officialBotOffers(data?.bots ?? [], setup)
      }
      unavailable={noOfficialBotMessage(data?.officialBots)}
      startingKey={starter.startingKey}
      // It is about the setup that was tried, not about a later choice.
      error={starter.error?.setup === setup ? starter.error.message : null}
      onPlay={(offer) => starter.start(offer, setup)}
    />
  );
}
