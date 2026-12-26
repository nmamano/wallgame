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

/** key=value for each field that is not undefined. */
export const formatFields = (fields: Record<string, unknown>): string =>
  Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${formatValue(value)}`)
    .join(" ");

/**
 * One log line: the tag, then key=value for each field that is not undefined.
 * console.info with an object prints one line per field, which is what made a
 * routine event cost five to fifteen lines.
 */
export const logLine = (tag: string, fields: Record<string, unknown>): void => {
  console.info([tag, formatFields(fields)].filter(Boolean).join(" "));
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
 * GET /api/games/:id and the socket token on /ws/games/:id; `ticket` is the
 * phone app's sign-in on that socket; `code` and
 * `state` come back on the OAuth callback. Hono's request logger prints the
 * whole URL, query included (task 3cd7627d, 2026-12-16: 245 token lines in
 * 22 hours of the production log). The VPS log archive (task b69bb246)
 * applies the same list again; keep both in step.
 */
export const REDACTED_QUERY_PARAMS = [
  "token",
  "ticket",
  "code",
  "state",
] as const;

const REDACTED_NAMES: ReadonlySet<string> = new Set(REDACTED_QUERY_PARAMS);

/** One query pair: separator, key, value. A value ends at & # or whitespace. */
const QUERY_PAIR = /([?&])([^=&#\s]*)=[^&#\s]*/g;

/**
 * The key as Hono reads it: Hono decodes an encoded key, so `?%74oken=` is a
 * working `token` (Reviewer 1 on 30d4f122). A key that does not decode stays
 * raw, as in Hono, and then cannot equal a credential name.
 */
const decodeQueryKey = (key: string): string => {
  try {
    return decodeURIComponent(key.replace(/\+/g, " "));
  } catch {
    return key;
  }
};

/** The line with the value of each credential query parameter replaced. */
export const redactRequestLine = (line: string): string =>
  line.replace(QUERY_PAIR, (pair: string, separator: string, key: string) =>
    REDACTED_NAMES.has(decodeQueryKey(key))
      ? `${separator}${key}=<redacted>`
      : pair,
  );

/** The print function for Hono's `logger()`. */
export const printRequestLine = (line: string): void => {
  console.log(redactRequestLine(line));
};
