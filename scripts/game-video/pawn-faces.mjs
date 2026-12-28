/**
 * The scared mouse: a second drawing of the site's own mouse (Nil,
 * 2026-12-26: "in the game i think the mouse looks scared when the cat gets
 * close. keep that", and 2026-12-27: "i still don't see mouse faces being
 * scared near cat"; the look and the rule: Wall Game Director, 2026-12-27).
 *
 * It is made from the mouse file that the page drew
 * (frontend/public/pawns/mouse-<colour>.svg), so the body, the tail, the
 * colours, the size and the outline are the same: only the ears and the face
 * change. A mouse file with other parts is refused (scaredMouse), so a new
 * drawing on the site stops the render and never gets half a face.
 */

/**
 * A mouse is scared while the cat that hunts it needs this many steps or
 * fewer to it, through the walls: the number on the race counter. So it is
 * calm right beside a cat behind a wall.
 */
export const SCARED_STEPS = 3;

/**
 * The players whose mouse is scared on board `i` of a replayed game
 * (race-replay.ts replayDistances), also on the board of the catch (0 steps).
 * @param {{ hunter: { type: string }, target: { player: number, type: string }, walks: number[] }[]} tracks
 * @param {number} i
 * @returns {Set<number>}
 */
export const scaredMice = (tracks, i) =>
  new Set(
    tracks
      .filter(
        (t) =>
          t.hunter.type === "cat" &&
          t.target.type === "mouse" &&
          t.walks[i] <= SCARED_STEPS,
      )
      .map((t) => t.target.player),
  );

/**
 * The players whose mouse a list calls scared on this board: a "scared" event
 * stands on its cell, however far the cat is (a box-in can come from far:
 * Wall Game Director, 2026-12-28).
 * @param {{ kind: string, ply: number, cell?: string }[]} events
 * @param {number} i the board: an event on ply i - 1 plays on it
 * @param {{ player: number, type: string, cell: string }[]} pawns on it
 * @returns {number[]}
 */
export const calledScared = (events, i, pawns) =>
  pawns
    .filter(
      (p) =>
        p.type === "mouse" &&
        events.some(
          (e) => e.kind === "scared" && e.ply === i - 1 && e.cell === p.cell,
        ),
    )
    .map((p) => p.player);

/**
 * The ears, in the file's outline pass and in its fill pass: down a little
 * and turned back, away from the face.
 */
const EARS = [
  { cx: "23.2", turn: "translate(-0.6 6) rotate(-24 23.2 30) scale(1 .86)" },
  { cx: "76.8", turn: "translate(0.6 6) rotate(24 76.8 30) scale(1 .86)" },
];
/** An ear is two ellipses in each of the two passes. */
const EAR_PARTS = 4;

/** Where the file's face starts: the white of its left eye, after the body. */
const FACE_START =
  '</g><ellipse cx="36.4" cy="59" rx="11" ry="11.66" fill="#ffffff"/>';
const FACE_END = "</g></svg>";
/** The file's eyebrows, in the dark shade of the mouse's colour. */
const BROWS =
  /<path d="M27\.4 45\.8 [^"]*" fill="none" stroke="(#[0-9a-f]{6})" stroke-width="2\.6"/;

const INK = "#0d1326";

/**
 * The scared face, in the file's units: big round eyes with tiny pupils,
 * eyebrows up in the middle, and a wide, wavy mouth with its teeth showing.
 * @param {string} brow the eyebrows' colour
 */
const scaredFace = (brow) => {
  const eye = (cx) =>
    `<circle cx="${cx}" cy="57.4" r="13.6" fill="#ffffff" stroke="${INK}" stroke-width="1.4"/>` +
    `<circle cx="${cx}" cy="58" r="3" fill="${INK}"/>`;
  // Two rows of teeth in a dark, open mouth: a pink tongue in it read as a
  // laugh (seen on the drafts, 2026-12-27).
  const lips =
    "M26 81 C 26 74.6 31.6 73 36.4 75.4 C 41 77.6 45.4 77.6 50 75.4 C 54.6 73 59 73 63.6 75.4 C 68.4 73 74 74.6 74 81 C 74 91 69 94 63.6 91.6 C 59 89.6 54.6 89.6 50 91.6 C 45.4 94 41 94 36.4 91.6 C 31 94 26 91 26 81 Z";
  const teeth =
    "M28 80 C 28 76 32 75 36.4 77.2 C 41 79.4 45.4 79.4 50 77.2 C 54.6 75 59 75 63.6 77.2 C 68 75 72 76 72 80 V81.4 C 66 82.6 60 80.4 54 81.4 C 46 83.2 40 83 28 81.4 Z " +
    "M29.6 88.4 C 36 86.6 42 88.8 50 87.6 C 58 86.4 64 88 70.4 87.4 C 69 91.4 66 91.4 63.6 90 C 59 88 54.6 88 50 90 C 45.4 92.2 41 92.2 36.4 90 C 33 91.6 30.6 91 29.6 88.4 Z";
  return (
    eye(34.4) +
    eye(65.6) +
    `<path d="M20.6 44.6 C 26 41.4 34 37.6 42.6 36.4 M79.4 44.6 C 74 41.4 66 37.6 57.4 36.4" fill="none" stroke="${brow}" stroke-width="4.2" stroke-linecap="round"/>` +
    `<ellipse cx="50" cy="70.4" rx="4" ry="3" fill="${INK}"/>` +
    `<path d="${lips}" fill="${INK}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="${teeth}" fill="#ffffff"/>` +
    `<path d="M37 77 V83 M46 78.6 V84 M54.6 75.6 V82 M63.6 76.6 V82.6" fill="none" stroke="${INK}" stroke-width="1.5"/>`
  );
};

/**
 * The scared drawing of a mouse file.
 * @param {string} svg the text of a mouse file of the site
 * @returns {string}
 */
export const scaredMouse = (svg) => {
  const parts = svg.split(FACE_START);
  const brow = svg.match(BROWS)?.[1];
  const ears = EARS.map(
    ({ cx }) => svg.split(`<ellipse cx="${cx}" `).length - 1,
  );
  if (
    parts.length !== 2 ||
    !brow ||
    !svg.trimEnd().endsWith(FACE_END) ||
    ears.some((n) => n !== EAR_PARTS)
  ) {
    throw new Error(
      "the site's mouse has a new drawing: draw its scared face again (scripts/game-video/pawn-faces.mjs)",
    );
  }
  const body = EARS.reduce(
    (s, { cx, turn }) =>
      s.replaceAll(
        `<ellipse cx="${cx}" `,
        `<ellipse transform="${turn}" cx="${cx}" `,
      ),
    parts[0],
  );
  return `${body}</g>${scaredFace(brow)}${FACE_END}`;
};
