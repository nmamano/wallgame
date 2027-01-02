import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef, useMemo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Clock3, Eye, Users, Loader2 } from "lucide-react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { formatTimeSince } from "@/lib/live-games";
import { useLocalStorageState } from "@/hooks/use-local-storage";
import type { LiveGameSummary } from "../../../shared/contracts/games";
import type { LiveGamesServerMessage } from "../../../shared/contracts/websocket-messages";
import { getBoardSizeBucket } from "../../../shared/domain/past-games";
import { useShownName, type NamedSeat } from "@/lib/shown-name";
import { variantDisplayName } from "../../../shared/domain/game-types";
import { PAGE_HEADINGS } from "../../../shared/domain/page-metadata";
import { openSiteSocket } from "@/lib/site-socket";

export const Route = createFileRoute("/live-games")({
  component: LiveGames,
});

interface LiveGamesFilters {
  variant: string;
  rated: string;
  timeControl: string;
  boardSize: string;
  eloMin: string;
  eloMax: string;
}

const DEFAULT_FILTERS: LiveGamesFilters = {
  variant: "all",
  rated: "all",
  timeControl: "all",
  boardSize: "all",
  eloMin: "",
  eloMax: "",
};

const FILTERS_STORAGE_KEY = "live_games_filters";

function formatTimeControl(game: LiveGameSummary): string {
  const preset = game.timeControl.preset ?? "custom";
  const initial = Math.floor(game.timeControl.initialSeconds / 60);
  const increment = game.timeControl.incrementSeconds;
  return `${preset} (${initial}+${increment})`;
}

function formatBoardSize(game: LiveGameSummary): string {
  const bucket = getBoardSizeBucket(game.boardWidth, game.boardHeight);
  return `${bucket} (${game.boardWidth}x${game.boardHeight})`;
}

function formatPlayers(
  game: LiveGameSummary,
  shownName: (seat: NamedSeat) => string,
): string {
  return game.players
    .map((p) => `${shownName(p)} (${p.elo != null ? Math.round(p.elo) : "?"})`)
    .join(" vs ");
}

function getDisplayedMoveCount(game: LiveGameSummary): number {
  return game.moveCount;
}

function LiveGames() {
  const navigate = useNavigate();
  const isSmallScreen = useMediaQuery("(max-width: 639px)");
  const Wrapper = isSmallScreen ? "div" : Card;
  const shownName = useShownName();

  const [filters, setFilters] = useLocalStorageState<LiveGamesFilters>(
    FILTERS_STORAGE_KEY,
    DEFAULT_FILTERS,
  );

  const [games, setGames] = useState<LiveGameSummary[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const ws = openSiteSocket("/ws/live-games");
    wsRef.current = ws;

    ws.addEventListener("open", () => {
      setIsConnected(true);
    });

    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(event.data as string) as LiveGamesServerMessage;

        if (msg.type === "snapshot") {
          setGames(msg.games);
        } else if (msg.type === "upsert") {
          setGames((prev) => {
            const idx = prev.findIndex((g) => g.id === msg.game.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = msg.game;
              return next;
            }
            return [...prev, msg.game];
          });
        } else if (msg.type === "remove") {
          setGames((prev) => prev.filter((g) => g.id !== msg.gameId));
        }
      } catch (err) {
        console.error("Failed to parse live games message", err);
      }
    });

    ws.addEventListener("close", () => {
      setIsConnected(false);
    });

    ws.addEventListener("error", () => {
      // Error handling is implicit - the connection will either
      // succeed (triggering "open") or fail (triggering "close")
    });

    // Ping to keep connection alive
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 30000);

    return () => {
      clearInterval(pingInterval);
      ws.close();
    };
  }, []);

  // Filter games client-side
  const filteredGames = useMemo(() => {
    return games
      .filter((game) => {
        if (filters.variant !== "all" && game.variant !== filters.variant)
          return false;
        if (filters.rated !== "all") {
          const wantRated = filters.rated === "yes";
          if (game.rated !== wantRated) return false;
        }
        if (
          filters.timeControl !== "all" &&
          game.timeControl.preset !== filters.timeControl
        )
          return false;
        if (filters.boardSize !== "all") {
          const bucket = getBoardSizeBucket(game.boardWidth, game.boardHeight);
          if (filters.boardSize !== bucket) return false;
        }
        if (filters.eloMin) {
          const min = parseInt(filters.eloMin, 10);
          if (!isNaN(min) && game.averageElo < min) return false;
        }
        if (filters.eloMax) {
          const max = parseInt(filters.eloMax, 10);
          if (!isNaN(max) && game.averageElo > max) return false;
        }
        return true;
      })
      .sort(
        (a, b) => b.averageElo - a.averageElo || b.lastMoveAt - a.lastMoveAt,
      );
  }, [games, filters]);

  const handleWatchGame = (gameId: string) => {
    void navigate({ to: `/game/${gameId}` });
  };

  return (
    <div className="min-h-screen bg-background">
      <div
        className={isSmallScreen ? "py-4 px-3" : "container mx-auto py-8 px-4"}
      >
        <h1 className="text-2xl sm:text-4xl font-serif font-bold tracking-tight text-foreground text-balance mb-4 sm:mb-8">
          {PAGE_HEADINGS["/live-games"]}
        </h1>

        {/* Filters */}
        <Wrapper
          className={
            isSmallScreen
              ? "mb-4"
              : "p-6 mb-6 border-border/50 bg-card/50 backdrop-blur"
          }
        >
          <h2 className="text-lg sm:text-2xl font-serif font-semibold mb-3 sm:mb-4 text-foreground">
            Filters
          </h2>

          <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-variant"
                className="text-foreground"
              >
                Variant
              </Label>
              <Select
                value={filters.variant}
                onValueChange={(value) =>
                  setFilters({ ...filters, variant: value })
                }
              >
                <SelectTrigger
                  id="live-games-filter-variant"
                  className="bg-background"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="animal-cycle">Animal Cycle</SelectItem>
                  <SelectItem value="classic">Classic</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-rated"
                className="text-foreground"
              >
                Rated
              </Label>
              <Select
                value={filters.rated}
                onValueChange={(value) =>
                  setFilters({ ...filters, rated: value })
                }
              >
                <SelectTrigger
                  id="live-games-filter-rated"
                  className="bg-background"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-time-control"
                className="text-foreground"
              >
                Time Control
              </Label>
              <Select
                value={filters.timeControl}
                onValueChange={(value) =>
                  setFilters({ ...filters, timeControl: value })
                }
              >
                <SelectTrigger
                  id="live-games-filter-time-control"
                  className="bg-background"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="bullet">Bullet</SelectItem>
                  <SelectItem value="blitz">Blitz</SelectItem>
                  <SelectItem value="rapid">Rapid</SelectItem>
                  <SelectItem value="classical">Classical</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-board-size"
                className="text-foreground"
              >
                Board Size
              </Label>
              <Select
                value={filters.boardSize}
                onValueChange={(value) =>
                  setFilters({ ...filters, boardSize: value })
                }
              >
                <SelectTrigger
                  id="live-games-filter-board-size"
                  className="bg-background"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="small">Small</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="large">Large</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-min-elo"
                className="text-foreground"
              >
                Min ELO
              </Label>
              <Input
                id="live-games-filter-min-elo"
                type="number"
                placeholder="e.g., 1200"
                value={filters.eloMin}
                onChange={(e) =>
                  setFilters({ ...filters, eloMin: e.target.value })
                }
                className="bg-background"
              />
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="live-games-filter-max-elo"
                className="text-foreground"
              >
                Max ELO
              </Label>
              <Input
                id="live-games-filter-max-elo"
                type="number"
                placeholder="e.g., 2000"
                value={filters.eloMax}
                onChange={(e) =>
                  setFilters({ ...filters, eloMax: e.target.value })
                }
                className="bg-background"
              />
            </div>
          </div>
        </Wrapper>

        {/* Games Table */}
        <Wrapper
          className={
            isSmallScreen
              ? "overflow-x-auto -mx-3"
              : "overflow-hidden border-border/50 bg-card/50 backdrop-blur"
          }
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Watch</TableHead>
                <TableHead>Viewers</TableHead>
                <TableHead>Variant</TableHead>
                <TableHead>Rated</TableHead>
                <TableHead>Time Control</TableHead>
                <TableHead>Board Size</TableHead>
                <TableHead>Players</TableHead>
                <TableHead>Moves</TableHead>
                <TableHead>Last Move</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!isConnected && games.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-12 text-center">
                    <div className="flex items-center justify-center text-muted-foreground">
                      <Loader2 className="w-6 h-6 animate-spin mr-2" />
                      Loading live games...
                    </div>
                  </TableCell>
                </TableRow>
              ) : filteredGames.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="py-12 text-center text-muted-foreground"
                  >
                    {games.length === 0
                      ? "No ongoing games at the moment. Check back later!"
                      : "No games match your filters."}
                  </TableCell>
                </TableRow>
              ) : (
                filteredGames.map((game) => (
                  <TableRow key={game.id} className="hover:bg-muted/30">
                    <TableCell>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleWatchGame(game.id)}
                      >
                        <Eye className="w-4 h-4" />
                      </Button>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-amber-700 dark:text-amber-300" />
                        <span className="font-semibold">
                          {game.spectatorCount}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="font-medium capitalize">
                      {variantDisplayName(game.variant)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={game.rated ? "default" : "secondary"}>
                        {game.rated ? "Yes" : "No"}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatTimeControl(game)}</TableCell>
                    <TableCell>{formatBoardSize(game)}</TableCell>
                    <TableCell>{formatPlayers(game, shownName)}</TableCell>
                    <TableCell>{getDisplayedMoveCount(game)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 whitespace-nowrap text-muted-foreground">
                        <Clock3 className="h-4 w-4" />
                        <span>{formatTimeSince(game.lastMoveAt, now)}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Wrapper>
      </div>
    </div>
  );
}
