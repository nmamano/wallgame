/**
 * The pawn art the renderer composes, kept to the site's own files (board
 * task b2a19d62, Wall Game PM, 2026-11-06).
 *
 * The render reads each pawn's image from the page and draws it again, larger,
 * in a Chromium with no sandbox on Nil's desktop. Until 2027 a player's skin
 * was free text that could name any host; now a page draws only
 * /pawns/<look>-<colour>.svg. Nil's rule (2026-10-27) stays: no untrusted
 * public code on his desktop. So:
 * - pawnOf reads an image's URL as one of the site's own pawns, or not at all.
 * - inlinePawn fetches only such a file, with no redirect, and keeps only an
 *   SVG reply of a pawn's size.
 * - composePawn builds the image with DOM properties, not HTML text, so no
 *   value can add an attribute, on a page with no network (newComposePage).
 */
import { PLAYER_COLORS } from "../../frontend/src/lib/player-colors.ts";
import {
  BOT_COATS,
  PAWN_TYPES,
  facesOf,
  pawnFileName,
} from "../../shared/domain/pawn-styles.ts";

const LOOKS = [
  ...PAWN_TYPES.map((type) => ({ type })),
  ...BOT_COATS.map((coat) => ({ type: "cat", coat })),
];

/** Every calm pawn file of the site: what it draws, by its path. */
const PAWN_BY_PATH = new Map(
  LOOKS.flatMap((look) =>
    PLAYER_COLORS.map((color) => [
      `/pawns/${pawnFileName(look, color)}`,
      { ...look, color },
    ]),
  ),
);

/** Every file of a pawn with a face. The capture blocks them (pawn-faces.mjs). */
export const FACE_PATHS = LOOKS.flatMap((look) =>
  facesOf(look.type).flatMap((face) =>
    PLAYER_COLORS.map((color) => `/pawns/${pawnFileName(look, color, face)}`),
  ),
);
/** @param {URL} url */
export const isFaceFile = (url) => FACE_PATHS.includes(url.pathname);

/**
 * The spot of a pawn among the spots of its cell. A spot of a capture since
 * 2027 names its picture's piece and colour. An older one does not, and that page
 * drew the pawns of a cell in the order of the state's list: `n` is the pawn's
 * place in it. (The site draws the pair that wins in its own order.)
 * @template {{ type?: string, color?: string }} S
 * @param {S[]} here
 * @param {{ type: string, color: string | undefined }} pawn
 * @param {number} n
 * @returns {S | undefined}
 */
export const spotOf = (here, { type, color }, n) =>
  here.some((s) => s.type !== undefined)
    ? here.find((s) => s.type === type && s.color === color)
    : here[n];

/**
 * The pawn that an image of `origin` draws ({type, coat?, color}), or null when the
 * URL is not exactly one of the site's pawn files (another host, a query,
 * another folder).
 */
export const pawnOf = (src, origin) => {
  let url;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin) return null;
  if (url.search || url.username || url.password) return null;
  return PAWN_BY_PATH.get(url.pathname) ?? null;
};

const PAWN_MEDIA_TYPE = "image/svg+xml";
/** About 10 times the largest pawn file (8 KB, 2026-12-25). */
export const MAX_PAWN_BYTES = 80 * 1024;

/** A Content-Type header's media type, lower case, with no parameters. */
export const mediaType = (header) =>
  String(header ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

/**
 * Inline a pawn as a data url.
 *
 * The bytes still come from the origin - this is the same read the browser
 * would do - but inlining keeps the canvas untainted, so the colour can be
 * sampled from the pixels the product paints.
 *
 * @param {string} src
 * @param {string} origin
 * @param {(url: string, init: RequestInit) => Promise<Response>} [fetchImpl]
 * @param {((svg: string) => string) | null} [redraw] another drawing made
 *   from the file's text (pawn-faces.mjs)
 */
export const inlinePawn = async (
  src,
  origin,
  fetchImpl = fetch,
  redraw = null,
) => {
  if (!pawnOf(src, origin)) {
    throw new Error(
      `refused an image that is not a pawn file of ${origin}: ${String(src).slice(0, 120)}`,
    );
  }
  const res = await fetchImpl(src, { redirect: "error" });
  if (!res.ok) throw new Error(`could not read ${src}: HTTP ${res.status}`);
  const type = mediaType(res.headers.get("content-type"));
  if (type !== PAWN_MEDIA_TYPE) {
    throw new Error(`refused ${src}: its type is not ${PAWN_MEDIA_TYPE}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_PAWN_BYTES) {
    throw new Error(`refused ${src}: ${bytes.length} bytes`);
  }
  const drawn = redraw ? Buffer.from(redraw(bytes.toString("utf8"))) : bytes;
  return `data:${type};base64,${drawn.toString("base64")}`;
};

/**
 * A page to compose pawns on, with no network at all: its pawn comes in as
 * a data: URL (inlinePawn), so any request it makes is aborted (b2a19d62, Video Reviewer 1's N2).
 *
 * @param {import("playwright-core").Browser} browser
 * @param {Parameters<import("playwright-core").Browser["newPage"]>[0]} options
 */
export const newComposePage = async (browser, options) => {
  const page = await browser.newPage(options);
  await page.route("**/*", (route) => route.abort());
  return page;
};

/**
 * Compose a pawn, by the `src` the page drew it from, into a `size` px square
 * PNG at `file`, on `page` (`size` px square). The seat cards, a reactor's
 * prey (REACTOR_ART) and the capture picture's pawns are composed the same way.
 *
 * @param {import("playwright-core").Page} page
 * @param {string} src
 * @param {string} file
 * @param {{ origin: string, size: number, fetchImpl?: (url: string, init: RequestInit) => Promise<Response>, redraw?: ((svg: string) => string) | null }} options
 */
export const composePawn = async (
  page,
  src,
  file,
  { origin, size, fetchImpl = fetch, redraw = null },
) => {
  const data = await inlinePawn(src, origin, fetchImpl, redraw);
  await page.setContent(
    `<html><body style="margin:0;width:${Number(size)}px;height:${Number(size)}px;background:transparent"></body></html>`,
  );
  await page.evaluate(async (url) => {
    const img = document.createElement("img");
    img.style.cssText =
      "display:block;width:100%;height:100%;object-fit:contain";
    img.src = url;
    document.body.append(img);
    await img.decode();
  }, data);
  await page.screenshot({ path: file, omitBackground: true });
};
