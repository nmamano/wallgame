/**
 * Who can reach the dev server (`bun run dev`) and `vite preview`.
 *
 * Vite serves files of this machine and runs code on it, so a dev server that
 * listens on every network is a way in (GHSA-p4f5-76q4-ffq7). The default is
 * this machine only. DEV_SERVER_ADDRESS moves it to one trusted network, for
 * example a VPN; README.md has the steps.
 */
import { isIP } from "node:net";
import type { Plugin, ServerOptions } from "vite";

/** "Every network", as `new URL().hostname` writes it. */
const EVERY_NETWORK = new Set(["0.0.0.0", "[::]", "[::ffff:0:0]"]);

/** One IP address of one network. URL gives each address one spelling. */
const isOneAddress = (value: string): boolean => {
  const version = isIP(value);
  if (version === 0) return false;
  const url = `http://${version === 6 ? `[${value}]` : value}`;
  return URL.canParse(url) && !EVERY_NETWORK.has(new URL(url).hostname);
};

const HOST_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i;

/** The `server` options that the environment asks for: localhost without it. */
export const devServerAccess = (
  env: Record<string, string | undefined>,
): Pick<ServerOptions, "host" | "allowedHosts"> => {
  const address = env.DEV_SERVER_ADDRESS;
  const name = env.DEV_SERVER_NAME;
  if (address !== undefined && !isOneAddress(address)) {
    throw new Error(
      `DEV_SERVER_ADDRESS must be one IP address of this machine, not "${address}"`,
    );
  }
  if (name !== undefined && !HOST_NAME.test(name)) {
    throw new Error(
      `DEV_SERVER_NAME must be one host name without a port, not "${name}"`,
    );
  }
  return { host: address, allowedHosts: name === undefined ? [] : [name] };
};

/** Throws when `host`, as Vite resolved it, is not localhost or one address. */
export const assertNotEveryNetwork = (host: string | boolean | undefined) => {
  if (host === undefined || host === false || host === "localhost") return;
  if (typeof host === "string" && isOneAddress(host)) return;
  throw new Error(
    `The dev server does not start on host ${JSON.stringify(host)}: use localhost, or set DEV_SERVER_ADDRESS to one IP address (README.md)`,
  );
};

/** Checks the final host, so `--host` on the command line is covered too. */
export const refuseEveryNetwork = (): Plugin => ({
  name: "refuse-every-network",
  apply: "serve",
  configResolved: (config) => {
    assertNotEveryNetwork(config.server.host);
    assertNotEveryNetwork(config.preview.host);
  },
});
