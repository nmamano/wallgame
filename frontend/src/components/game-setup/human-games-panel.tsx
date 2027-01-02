import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Hourglass,
  RefreshCw,
  Rocket,
  Timer,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type {
  TimeControlConfig,
  TimeControlPreset,
} from "../../../../shared/domain/game-types";
import type { LobbyGame } from "../../../../shared/contracts/games";
import { NameFlag } from "@/components/name-flag";
import { useBlockedNames } from "@/lib/shown-name";
import { variantDisplayName } from "../../../../shared/domain/game-types";
import { formatTimeControl as formatTimeControlUtil } from "../../../../shared/domain/game-utils";

interface GameMatchStatus {
  variant: boolean;
  rated: boolean;
  timeControl: boolean;
  boardSize: boolean;
  allMatch: boolean;
}

export type GameWithMatchStatus = LobbyGame & {
  matchStatus: GameMatchStatus;
};

function formatTimeControl(timeControl: TimeControlConfig): string {
  if (timeControl.preset) {
    const formats: Record<TimeControlPreset, string> = {
      bullet: "bullet (1+0)",
      blitz: "blitz (3+2)",
      rapid: "rapid (10+2)",
      classical: "classical (30+0)",
      unlimited: "unlimited",
    };
    return formats[timeControl.preset];
  }
  return formatTimeControlUtil(timeControl);
}

/** From Lucide (ISC license); "unlimited" and a custom time have no icon. */
const TIME_CONTROL_ICONS: Partial<Record<TimeControlPreset, LucideIcon>> = {
  bullet: Rocket,
  blitz: Zap,
  rapid: Timer,
  classical: Hourglass,
};

function TimeControlIcon({ timeControl }: { timeControl: TimeControlConfig }) {
  const Icon = timeControl.preset && TIME_CONTROL_ICONS[timeControl.preset];
  // The name of the time control stands beside it.
  return Icon ? <Icon aria-hidden className="w-5 h-5 shrink-0" /> : null;
}

const formatBoardSizeFull = (width: number, height: number): string => {
  const totalCells = width * height;
  let sizeName = "custom";
  if (totalCells <= 36) sizeName = "small";
  else if (totalCells <= 81) sizeName = "medium";
  else if (totalCells <= 144) sizeName = "large";
  return `${sizeName} (${width}x${height})`;
};

interface HumanGamesPanelProps {
  matchmakingGames: GameWithMatchStatus[];
  isLoadingGames: boolean;
  isJoiningGame: string | null;
  onJoinGame: (gameId: string) => void;
}

export function HumanGamesPanel({
  matchmakingGames,
  isLoadingGames,
  isJoiningGame,
  onJoinGame,
}: HumanGamesPanelProps) {
  const [blocked] = useBlockedNames();
  const openGames = matchmakingGames.filter(
    ({ players }) =>
      !players.some((p) => blocked.includes(p.displayName.toLowerCase())),
  );
  const seated = (game: GameWithMatchStatus) =>
    game.players.filter((p) => p.ready || p.role === "host");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">Games waiting for players</h3>
        {isLoadingGames && (
          <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
        )}
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center">Player</TableHead>
              <TableHead className="text-center">Variant</TableHead>
              <TableHead className="text-center">Rated</TableHead>
              <TableHead className="text-center">Time control</TableHead>
              <TableHead className="text-center">Board size</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {openGames.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="py-6 text-center text-muted-foreground"
                >
                  {isLoadingGames
                    ? "Loading available games..."
                    : "No players waiting. Create a game above and wait for an opponent."}
                </TableCell>
              </TableRow>
            ) : (
              openGames.map((game) => (
                <TableRow
                  key={game.id}
                  onClick={() => onJoinGame(game.id)}
                  className={`cursor-pointer hover:bg-muted/50 transition-colors ${
                    isJoiningGame === game.id ? "opacity-50" : ""
                  }`}
                >
                  <TableCell className="text-center">
                    {seated(game).map((p, index) => (
                      <span
                        key={p.playerId}
                        className="inline-flex items-center gap-1"
                      >
                        {index > 0 && "& "}
                        {p.displayName}
                        <NameFlag
                          seat={{
                            displayName: p.displayName,
                            isBot: p.configType === "bot",
                            where: { game: game.id, seat: p.playerId },
                          }}
                        />
                      </span>
                    ))}
                  </TableCell>
                  <TableCell className="capitalize text-center">
                    <span
                      className={`inline-block px-2 py-1 ${
                        !game.matchStatus.variant
                          ? "bg-red-100 dark:bg-red-900/50 rounded-md"
                          : ""
                      }`}
                    >
                      {variantDisplayName(
                        game.config.variant,
                        game.config.randomStart,
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="text-center">
                    <span
                      className={`inline-block px-2 py-1 ${
                        !game.matchStatus.rated
                          ? "bg-red-100 dark:bg-red-900/50 rounded-md"
                          : ""
                      }`}
                    >
                      {game.config.rated ? "Yes" : "No"}
                    </span>
                  </TableCell>
                  <TableCell className="capitalize text-center">
                    <span
                      className={`inline-flex items-center gap-2 px-2 py-1 ${
                        !game.matchStatus.timeControl
                          ? "bg-red-100 dark:bg-red-900/50 rounded-md"
                          : ""
                      }`}
                    >
                      <TimeControlIcon timeControl={game.config.timeControl} />
                      {formatTimeControl(game.config.timeControl)}
                    </span>
                  </TableCell>
                  <TableCell className="text-center">
                    <span
                      className={`inline-block px-2 py-1 ${
                        !game.matchStatus.boardSize
                          ? "bg-red-100 dark:bg-red-900/50 rounded-md"
                          : ""
                      }`}
                    >
                      {formatBoardSizeFull(
                        game.config.boardWidth,
                        game.config.boardHeight,
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
