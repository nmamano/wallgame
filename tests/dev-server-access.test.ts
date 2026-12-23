/**
 * The dev server listens on this machine only, unless a person names one
 * address (frontend/dev-server-access.ts). It never listens on every network.
 */
import { describe, expect, it } from "bun:test";
import {
  assertNotEveryNetwork,
  devServerAccess,
} from "../frontend/dev-server-access";

/** Values that open every network, or that are not an IP address. */
const REFUSED = [
  "",
  " ",
  "0.0.0.0",
  "::",
  "::0",
  "0:0:0:0:0:0:0:0",
  "::ffff:0.0.0.0",
  // Node looks this name up and gets 0.0.0.0.
  "0",
  "true",
  "example.test",
];

describe("devServerAccess", () => {
  it("stays on localhost without the variables", () => {
    expect(devServerAccess({})).toEqual({ host: undefined, allowedHosts: [] });
  });

  it("opens the one address and allows the one name", () => {
    expect(
      devServerAccess({
        DEV_SERVER_ADDRESS: "192.0.2.7",
        DEV_SERVER_NAME: "dev-box",
      }),
    ).toEqual({ host: "192.0.2.7", allowedHosts: ["dev-box"] });
  });

  it.each(REFUSED)("refuses the address %p", (address) => {
    expect(() => devServerAccess({ DEV_SERVER_ADDRESS: address })).toThrow(
      "DEV_SERVER_ADDRESS",
    );
  });

  // Vite reads a leading dot as "every name under this domain".
  it.each(["", " ", ".example.test", "*", "dev-box:5173"])(
    "refuses the name %p",
    (name) => {
      expect(() => devServerAccess({ DEV_SERVER_NAME: name })).toThrow(
        "DEV_SERVER_NAME",
      );
    },
  );
});

describe("assertNotEveryNetwork", () => {
  it.each([undefined, false, "localhost", "127.0.0.1", "::1", "2001:db8::7"])(
    "accepts %p",
    (host) => {
      expect(() => assertNotEveryNetwork(host)).not.toThrow();
    },
  );

  // `vite --host` without a value resolves to true.
  it.each([true, ...REFUSED])("refuses %p", (host) => {
    expect(() => assertNotEveryNetwork(host)).toThrow("does not start");
  });
});
