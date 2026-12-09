import { describe, expect, it } from "bun:test";
import { resolveOfficialToken } from "./official-token";

describe("resolveOfficialToken", () => {
  it("takes the environment and warns about nothing when no flag is given", () => {
    expect(resolveOfficialToken("env-tok", undefined)).toEqual({
      token: "env-tok",
      warning: null,
    });
  });

  it("has no token when neither is set, or both are empty", () => {
    expect(resolveOfficialToken(undefined, undefined).token).toBeUndefined();
    expect(resolveOfficialToken("", "")).toEqual({
      token: undefined,
      warning: null,
    });
  });

  it("prefers the environment over the flag and warns that the flag is ignored", () => {
    const choice = resolveOfficialToken("env-tok", "flag-tok");
    expect(choice.token).toBe("env-tok");
    expect(choice.warning).toContain("ignored");
  });

  it("falls back to the flag when the environment has none, with a warning", () => {
    for (const env of [undefined, ""]) {
      const choice = resolveOfficialToken(env, "flag-tok");
      expect(choice.token).toBe("flag-tok");
      expect(choice.warning).toContain("set OFFICIAL_BOT_TOKEN instead");
    }
  });

  it("never puts a token in the warning", () => {
    for (const [env, flag] of [
      ["env-tok", "flag-tok"],
      [undefined, "flag-tok"],
    ] as const) {
      const { warning } = resolveOfficialToken(env, flag);
      expect(warning).not.toContain("env-tok");
      expect(warning).not.toContain("flag-tok");
    }
  });
});
