import {
  createRootRouteWithContext,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
// import { TanStackRouterDevtools } from "@tanstack/router-devtools";
import { type QueryClient } from "@tanstack/react-query";
import { ThemeProvider } from "@/components/theme-provider";
import { BoardThemeProvider } from "@/components/board-theme-provider";
import { SoundProvider } from "@/components/sound-provider";
import { Navigation } from "@/components/navigation";
import { Toaster } from "@/components/ui/toaster";
import { UsernamePickerGate } from "@/components/username-picker";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useLinkGuestGamesAfterSignup } from "@/hooks/use-link-guest-games";

interface MyRouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  component: Root,
});

function Root() {
  const router = useRouterState();
  const pathname = router.location.pathname;
  const isSmallScreen = useMediaQuery("(max-width: 1023px)");
  const isGamePage = pathname.startsWith("/game/");
  // Hide nav on mobile game pages to maximize board space
  const hideChrome = isSmallScreen && isGamePage;
  useLinkGuestGamesAfterSignup();

  return (
    <ThemeProvider defaultTheme="dark">
      <BoardThemeProvider>
        <SoundProvider>
          <div
            className={`min-h-screen bg-background ${hideChrome ? "" : "pb-[env(safe-area-inset-bottom)]"}`}
          >
            {!hideChrome && <Navigation />}
            {/* Outlet loads the other routes in the routes/ dir. */}
            <Outlet />
          </div>
          <Toaster />
          <UsernamePickerGate />
          {/* Can help with debugging -- don't need it right now. */}
          {/* <TanStackRouterDevtools /> */}
        </SoundProvider>
      </BoardThemeProvider>
    </ThemeProvider>
  );
}
