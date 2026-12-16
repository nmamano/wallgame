/**
 * Per-move detail on the game and bot paths: every socket broadcast, every
 * eval-bar update, every timer that was scheduled. Off by default because
 * under bot load it was most of the log (task 0e0087af, 2026-11-03: 97,768
 * lines in 30 minutes for 56 bot games) and it hid the real events. Set it to
 * true in a local tree to trace one game step by step.
 */
export const LOG_MOVE_DETAIL = false;

const formatValue = (value: unknown): string =>
  typeof value === "string" && /^[^\s"=]+$/.test(value)
    ? value
    : JSON.stringify(value);

/**
 * One log line: the tag, then key=value for each field that is not undefined.
 * console.info with an object prints one line per field, which is what made a
 * routine event cost five to fifteen lines.
 */
export const logLine = (tag: string, fields: Record<string, unknown>): void => {
  const pairs = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${formatValue(value)}`);
  console.info([tag, ...pairs].join(" "));
};

/** A detail line: printed only when LOG_MOVE_DETAIL is on. */
export const logDetail = (
  tag: string,
  fields: Record<string, unknown>,
): void => {
  if (LOG_MOVE_DETAIL) console.debug(tag, fields);
};

/**
 * Query parameters whose value is a credential: `token` is the seat token on
 * GET /api/games/:id and the socket token on /ws/games/:id; `code` and
 * `state` come back on the OAuth callback. Hono's request logger prints the
 * whole URL, query included (task 3cd7627d, 2026-12-16: 245 token lines in
 * 22 hours of the production log). The VPS log archive (task b69bb246)
 * applies the same list again; keep both in step.
 */
export const REDACTED_QUERY_PARAMS = ["token", "code", "state"] as const;

const REDACTED_QUERY_VALUE = new RegExp(
  `([?&](?:${REDACTED_QUERY_PARAMS.join("|")})=)[^&#\\s]*`,
  "g",
);

/** The line with the value of each credential query parameter replaced. */
export const redactRequestLine = (line: string): string =>
  line.replace(REDACTED_QUERY_VALUE, "$1<redacted>");

/** The print function for Hono's `logger()`. */
export const printRequestLine = (line: string): void => {
  console.log(redactRequestLine(line));
};
