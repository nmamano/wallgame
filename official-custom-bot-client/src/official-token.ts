/**
 * Where the official token comes from (task 59ad2d0b).
 *
 * The environment variable OFFICIAL_BOT_TOKEN is the way in: a command-line
 * flag puts the token in every process list and, through systemd, in the
 * client log. The --official-token flag stays for one release, so that a
 * restart of a box whose unit still passes it keeps its bots online; it goes
 * when that unit has moved to the environment.
 *
 * An empty value (a blank line in an env file, an empty flag) means none.
 * The warning never contains the token.
 */
export interface OfficialTokenChoice {
  token: string | undefined;
  /** One log line for the operator, or null when the flag is not used. */
  warning: string | null;
}

export function resolveOfficialToken(
  fromEnv: string | undefined,
  fromFlag: string | undefined,
): OfficialTokenChoice {
  const env = fromEnv === "" ? undefined : fromEnv;
  const flag = fromFlag === "" ? undefined : fromFlag;
  if (flag === undefined) return { token: env, warning: null };
  if (env !== undefined) {
    return {
      token: env,
      warning:
        "--official-token is deprecated and ignored: OFFICIAL_BOT_TOKEN is set. " +
        "Remove the flag; it shows the token in the process list.",
    };
  }
  return {
    token: flag,
    warning:
      "--official-token is deprecated: set OFFICIAL_BOT_TOKEN instead. " +
      "The flag shows the token in the process list.",
  };
}
