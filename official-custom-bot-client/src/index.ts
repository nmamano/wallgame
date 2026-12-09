#!/usr/bin/env bun
/**
 * Wall Game Official Custom Bot Client - V3 Bot Game Session Protocol
 *
 * This CLI connects proactively to the Wall Game server and registers
 * one or more bots that can serve game requests via Bot Game Sessions (BGS).
 *
 * V3 Key Changes:
 * - Engine processes are long-lived (started once at startup)
 * - Communication via JSON-lines over stdin/stdout
 * - Engine maintains state across messages (game sessions, MCTS trees)
 *
 * Usage:
 *   wallgame-bot-client --client-id <id> --config <path> [OPTIONS]
 *
 * An official client reads its official token from the environment variable
 * OFFICIAL_BOT_TOKEN. The --official-token flag still works for one release
 * (deprecated: any user of the box can read it in the process list).
 */

import { parseArgs } from "util";
import { BotClient } from "./ws-client";
import { setLogLevel, logger, type LogLevel } from "./logger";
import type { BotConfig } from "../../shared/contracts/custom-bot-protocol";
import { configFileSchema, type ConfigFile } from "./config-schema";
import { resolveOfficialToken } from "./official-token";

const VERSION = "3.0.0";

function printUsage(): void {
  console.log(`
Wall Game Custom Bot Client v${VERSION} (Protocol V3 - Bot Game Sessions)

USAGE:
  wallgame-bot-client --client-id <id> --config <path> [OPTIONS]

REQUIRED:
  --client-id <id>     Unique identifier for this client connection

OPTIONS:
  --config <path>      Path to JSON config file (for multi-bot setups)
  --official-token <token> Deprecated: set OFFICIAL_BOT_TOKEN instead
  --log-level <level>  Log level: debug, info, warn, error (default: info)
  --help               Show this help message
  --version            Show version

CONFIG FILE FORMAT:
  {
    "server": "http://localhost:5173",
    "bots": [
      {
        "botId": "bot-1",
        "name": "My First Bot",
        "official": false,
        "username": null,
        "appearance": {
          "color": "#ff6b6b",
          "dogStyle": "dog-one-line-02.svg",
          "catStyle": "cat1",
          "mouseStyle": "mouse1",
          "elephantStyle": "elephant-01.svg",
          "homeStyle": "home1"
        },
        "variants": {
          "classic": {
            "boardWidth": { "min": 5, "max": 12 },
            "boardHeight": { "min": 5, "max": 12 },
            "recommended": [
              { "boardWidth": 8, "boardHeight": 8 }
            ]
          }
        }
      }
    ],
    "engineCommands": {
      "bot-1": "./my_engine",
      "bot-2": "./another_engine --model path/to/model"
    }
  }

  Optional per-bot field "naiveMoveRate" (0-1, default 0): the chance that any
  given move comes from the built-in naive policy instead of the engine. Use it
  to make a strong engine beatable without weakening the engine itself.

EXAMPLES:
  # Multi-bot setup from config file
  wallgame-bot-client --client-id my-client --config bots.json

  # Official bot (the token comes from the environment)
  OFFICIAL_BOT_TOKEN=... wallgame-bot-client --client-id my-client --config bots.json

ENGINE INTERFACE (V3 - JSON-Lines Protocol):
  Your engine is started ONCE at startup and communicates via stdin/stdout.
  Each message is a single line of JSON.

  Messages from client to engine:
  - start_game_session: Create a new game session
  - evaluate_position:  Evaluate current position and return best move
  - apply_move:         Apply a move to the game state
  - end_game_session:   End a game session

  Engine maintains game state and MCTS trees across moves within each session.
  See the Wall Game documentation for the full V3 engine API specification.

PROTOCOL V3 CHANGES (from V2):
  - Engine is long-lived (started once, not per-move)
  - JSON-lines communication (one JSON per line on stdin/stdout)
  - Bot games have no time control (unlimited thinking time)
  - Draw offers are auto-rejected by server (no message to bot)
  - Engine maintains MCTS trees for tree reuse across moves
`);
}

function printVersion(): void {
  console.log(`wallgame-bot-client v${VERSION}`);
}

async function loadConfig(path: string): Promise<ConfigFile> {
  const file = Bun.file(path);
  const text = await file.text();
  const parsed = configFileSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => {
      const pathLabel = issue.path.length > 0 ? issue.path.join(".") : "config";
      return `${pathLabel}: ${issue.message}`;
    });
    throw new Error(details.join("; "));
  }
  return parsed.data;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      "client-id": { type: "string" },
      config: { type: "string" },
      "official-token": { type: "string" },
      "log-level": { type: "string", default: "info" },
      help: { type: "boolean", default: false },
      version: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    printUsage();
    process.exit(0);
  }

  if (values.version) {
    printVersion();
    process.exit(0);
  }

  // Set log level
  const logLevel = values["log-level"] as LogLevel;
  if (!["debug", "info", "warn", "error"].includes(logLevel)) {
    console.error(`Error: Invalid log level: ${logLevel}`);
    process.exit(1);
  }
  setLogLevel(logLevel);

  let clientId: string;
  let serverUrl: string;
  let bots: BotConfig[];
  let officialToken: string | undefined;
  let engineCommands: Map<string, string>;
  let naiveMoveRates: Map<string, number>;

  // Load from config file (required)
  if (!values.config) {
    console.error("Error: --config is required");
    console.error("Use --help for usage information");
    process.exit(1);
  }

  if (!values["client-id"]) {
    console.error("Error: --client-id is required");
    console.error("Use --help for usage information");
    process.exit(1);
  }

  try {
    const config = await loadConfig(values.config);
    clientId = values["client-id"]!;
    serverUrl = config.server ?? "http://localhost:5173";
    const tokenChoice = resolveOfficialToken(
      process.env.OFFICIAL_BOT_TOKEN,
      values["official-token"],
    );
    if (tokenChoice.warning) logger.warn(tokenChoice.warning);
    officialToken = tokenChoice.token;

    engineCommands = new Map(Object.entries(config.engineCommands));

    naiveMoveRates = new Map(
      config.bots
        .filter((bot) => (bot.naiveMoveRate ?? 0) > 0)
        .map((bot) => [bot.botId, bot.naiveMoveRate!] as const),
    );

    // `official` and `naiveMoveRate` are config-file-only: destructured out
    // here so the attach payload stays exactly the wire shape the server
    // validates. Binding naiveMoveRate and never reading it IS the mechanism -
    // it is how the property is kept out of `...bot`.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    bots = config.bots.map(({ official, naiveMoveRate, ...bot }) => ({
      ...bot,
      officialToken: official !== false ? officialToken : undefined,
    }));
  } catch (error) {
    console.error(`Error loading config file: ${String(error)}`);
    process.exit(1);
  }

  logger.info(`Wall Game Custom Bot Client v${VERSION}`);
  logger.info(`Client ID: ${clientId}`);
  logger.info(`Server: ${serverUrl}`);
  logger.info(`Bots: ${bots.map((b) => b.name).join(", ")}`);

  const client = new BotClient({
    serverUrl,
    clientId,
    bots,
    engineCommands,
    naiveMoveRates,
  });

  // Handle graceful shutdown
  const shutdown = () => {
    logger.info("Shutting down...");
    client.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    await client.run();
    logger.info("Client disconnected");
  } catch (error) {
    logger.error("Fatal error:", error);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("Unhandled error:", error);
  process.exit(1);
});
