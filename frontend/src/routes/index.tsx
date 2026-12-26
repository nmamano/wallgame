import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { OfficialBotCards } from "@/components/bot-cards";
import { GameShowcase } from "@/components/game-showcase";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSettings } from "@/hooks/use-settings";
import { useStartBotGame } from "@/hooks/use-start-bot-game";
import { userQueryOptions } from "@/lib/api";
import { HOME_BOT_GAME } from "@/lib/bot-offers";
import { DISCORD_INVITE_URL, SOCIAL_ACCOUNTS } from "@/lib/external-links";
import { SocialLogo } from "@/components/social-logo";
import { isEmbedded } from "@/lib/embedded-mode";

export const Route = createFileRoute("/")({
  component: Index,
});

const SMALL_LINK =
  "flex items-center justify-center rounded-xl border-2 border-border bg-card px-0.5 py-[11px] text-center font-serif text-[15px] font-semibold text-card-foreground transition-colors outline-none hover:border-primary focus-visible:ring-[3px] focus-visible:ring-ring sm:px-1.5 sm:py-[17px] sm:text-[19px]";

function Index() {
  const embedded = isEmbedded();
  const isSmallScreen = useMediaQuery("(max-width: 639px)");
  const showcaseContainerClass = isSmallScreen
    ? ""
    : "max-w-2xl mx-auto xl:max-w-none";
  // The player's own name and look go into a game that starts here; their saved
  // game setup does not.
  const { data: userData, isPending: userPending } = useQuery(userQueryOptions);
  const settings = useSettings(!!userData?.user, userPending);
  const starter = useStartBotGame(
    settings,
    !userPending && !settings.isLoadingSettings,
  );

  // The phone app starts here, and its start script trusts a new build only
  // when it finds this mark (mobile/web/app-start.ts). It must come from this
  // page's own code: the router hides a page file that is missing.
  useEffect(() => {
    document.documentElement.dataset.firstScreen = "drawn";
  }, []);

  return (
    <div className="bg-background">
      <div className="container mx-auto px-4 py-4 md:py-8 lg:py-12">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 lg:gap-12 xl:gap-16 items-start">
          {/* Left Column */}
          <div>
            {/* Play vs AI */}
            <section>
              <div className="text-center mb-6 lg:mb-12">
                <h2 className="font-serif text-2xl sm:text-4xl md:text-5xl font-bold text-foreground">
                  Play vs AI
                </h2>
              </div>

              <div className="max-w-2xl mx-auto">
                <OfficialBotCards setup={HOME_BOT_GAME} starter={starter} />

                <div className="mt-4 sm:mt-7 grid grid-cols-3 gap-2.5 sm:gap-5">
                  <Link to="/puzzles" className={SMALL_LINK}>
                    Puzzles
                  </Link>
                  <Link
                    to="/play"
                    onClick={() =>
                      sessionStorage.setItem("play-mode", "with-others")
                    }
                    className={SMALL_LINK}
                  >
                    Find Others
                  </Link>
                  <Link
                    to="/play"
                    onClick={() =>
                      sessionStorage.setItem("play-mode", "invite-friend")
                    }
                    className={SMALL_LINK}
                  >
                    Invite Friend
                  </Link>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column */}
          <div>
            {/* Game Showcase */}
            <section>
              <div className="text-center mb-3 lg:mb-12">
                <h2 className="font-serif text-2xl sm:text-4xl md:text-5xl font-bold text-foreground">
                  Watch & Learn
                </h2>
              </div>

              <div className={showcaseContainerClass}>
                <GameShowcase flush={isSmallScreen} />
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer className="border-t border-border mt-6 lg:mt-12">
        <div className="container mx-auto px-4 py-3 lg:py-5">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs lg:text-sm text-muted-foreground">
            {/* A portal frame must not send the player off-site, so embedded
                mode keeps the credit and drops every outbound link. See
                lib/embedded-mode.ts. */}
            <p>
              Created by{" "}
              {embedded ? (
                "Nil Mamano"
              ) : (
                <a
                  href="https://nilmamano.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-primary transition-colors"
                >
                  Nil Mamano
                </a>
              )}
            </p>
            {/* Each separator is bound to the link it precedes, so a wrap can
                never leave a dot stranded at the end of a line. */}
            {!embedded && (
              <>
                <span className="flex items-center gap-x-4">
                  <span aria-hidden="true">&middot;</span>
                  <a
                    href={DISCORD_INVITE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-primary transition-colors"
                  >
                    Join the Discord
                  </a>
                </span>
                <span className="flex items-center gap-x-4">
                  <span aria-hidden="true">&middot;</span>
                  <a
                    href="https://nilmamano.com/games"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-primary transition-colors"
                  >
                    More games by Nil
                  </a>
                </span>
              </>
            )}
          </div>
          {!embedded && (
            <ul className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-muted-foreground">
              {SOCIAL_ACCOUNTS.map(({ platform, url }) => (
                <li key={platform}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={platform}
                    title={platform}
                    className="block hover:text-primary transition-colors"
                  >
                    <SocialLogo platform={platform} className="size-5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </footer>
    </div>
  );
}
