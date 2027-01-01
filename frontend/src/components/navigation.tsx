import { Link, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { Menu, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useTheme } from "./theme-provider";
import { useQuery } from "@tanstack/react-query";
import { userQueryOptions } from "@/lib/api";
import { assetUrl } from "@/lib/asset-url";
import { countAuthLinkClick } from "@/lib/auth-links";
import { isEmbedded } from "@/lib/embedded-mode";

export function Navigation() {
  const [isOpen, setIsOpen] = useState(false);
  const router = useRouterState();
  const pathname = router.location.pathname;
  const { theme, setTheme } = useTheme();
  const { data } = useQuery(userQueryOptions);
  const isLoggedIn = !!data?.user;

  const navItems = [
    { label: "Play", href: "/play" },
    { label: "Puzzles", href: "/puzzles" },
    { label: "Ranking", href: "/ranking" },
    { label: "Past Games", href: "/past-games" },
    { label: "Live Games", href: "/live-games" },
    { label: "Learn", href: "/learn" },
    { label: "About", href: "/about" },
    { label: "Settings", href: "/settings" },
    // A portal frame cannot log anyone in - Kinde's cookies are sameSite Lax
    // and never reach a third-party frame - so the entry point is absent there
    // rather than dead. See lib/embedded-mode.ts.
    ...(isEmbedded()
      ? []
      : [{ label: isLoggedIn ? "Profile" : "Login", href: "/profile" }]),
  ];
  const countClick = (href: string) => {
    // `data` is there only when we know who this is.
    if (href === "/profile" && data && !isLoggedIn) countAuthLinkClick("menu");
  };

  // The icon buttons show no text, so a screen reader needs their name
  // (task 42c3ae3a, Lighthouse "buttons have no accessible name").
  const themeToggleLabel =
    theme === "dark" ? "Switch to light theme" : "Switch to dark theme";

  return (
    <nav className="sticky top-0 z-50 pt-[env(safe-area-inset-top)] border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container mx-auto px-4">
        <div className="flex h-10 lg:h-16 items-center justify-between">
          <Link to="/" className="flex items-center space-x-2">
            {/* Shown 24-32 px tall: a 96 px copy is sharp on a 3x screen, and
                the WebP is 4 KB where logo.png is 137 KB (task 42c3ae3a).
                width/height give the box its shape before the file arrives. */}
            <picture>
              <source srcSet={assetUrl("/logo-96.webp")} type="image/webp" />
              <img
                src={assetUrl("/logo-96.png")}
                alt="WallGame Logo"
                width={131}
                height={96}
                className="h-6 lg:h-8 w-auto object-contain mix-blend-multiply dark:mix-blend-screen"
              />
            </picture>
            <div className="text-xl lg:text-2xl font-serif font-bold tracking-tight text-foreground">
              Wall<span className="text-primary">Game</span>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center space-x-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                to={item.href}
                onClick={() => countClick(item.href)}
              >
                <Button
                  variant={pathname === item.href ? "secondary" : "ghost"}
                  className="text-sm font-medium cursor-pointer"
                >
                  {item.label}
                </Button>
              </Link>
            ))}
            <Button
              variant="ghost"
              size="icon"
              className="cursor-pointer"
              aria-label={themeToggleLabel}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? (
                <Sun className="h-5 w-5" />
              ) : (
                <Moon className="h-5 w-5" />
              )}
            </Button>
          </div>

          {/* Mobile Navigation */}
          <div className="flex lg:hidden items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="cursor-pointer"
              aria-label={themeToggleLabel}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? (
                <Sun className="h-5 w-5" />
              ) : (
                <Moon className="h-5 w-5" />
              )}
            </Button>
            <Sheet open={isOpen} onOpenChange={setIsOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="cursor-pointer"
                  aria-label="Open menu"
                >
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-64">
                <nav className="flex flex-col space-y-2 mt-8">
                  {navItems.map((item) => (
                    <Link
                      key={item.href}
                      to={item.href}
                      onClick={() => countClick(item.href)}
                    >
                      <Button
                        variant={pathname === item.href ? "secondary" : "ghost"}
                        className="w-full justify-start text-base cursor-pointer"
                        onClick={() => setIsOpen(false)}
                      >
                        {item.label}
                      </Button>
                    </Link>
                  ))}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </nav>
  );
}
