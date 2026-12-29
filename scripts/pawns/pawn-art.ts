/**
 * The site's own pawns: ten drawings (five pieces, and a cat for each official
 * bot) as SVG text in one player colour, and the faces of the cats and the mouse
 * that react to the game. Nil approved the look on 2026-12-25, so a change to a
 * drawing needs his yes.
 *
 * `bun run pawns:files` writes each drawing in each colour to
 * frontend/public/pawns/. Only that script draws: everything else uses the
 * files. A colour is mixed into about six tones, so a file per colour stands in
 * for the CSS filter that a one-colour drawing could take.
 */
import type {
  BotCoat,
  CatFace,
  MouseFace,
  PawnFace,
  PawnLook,
  PawnStyleType,
} from "../../shared/domain/pawn-styles";

/** The dark that every shade mixes toward, and that draws eyes and mouths. */
const INK = "#0d1326";
const WHITE = "#ffffff";
const GOLD = "#fbbf24";
const GOLD_DARK = "#d97706";
const CREAM = "#fff7e0";

const channels = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** `from` moved toward `to` by `share` (0 to 1). */
const mix = (from: string, to: string, share: number): string => {
  const target = channels(to);
  return `#${channels(from)
    .map((v, i) =>
      Math.round(v + (target[i] - v) * share)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

const tonesOf = (c: string) => ({
  /** The body. */
  c,
  /** Marks: stripes, brows, ears. */
  d: mix(c, INK, 0.42),
  /** Belly and inner ears. */
  l: mix(c, WHITE, 0.8),
  /** The elephant's trunk. */
  h: mix(c, WHITE, 0.22),
  /** An eyelid. */
  lid: mix(c, INK, 0.26),
  /** The body's shaded side. */
  s: mix(c, INK, 0.2),
  ink: INK,
  w: WHITE,
});
type Tones = ReturnType<typeof tonesOf>;

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
/** A filled path. */
const P = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
/** A stroked line with round ends. */
const S = (d: string, stroke: string, width: number, attrs = "") =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${attrs}/>`;
const E = (x: number, y: number, rx: number, ry: number, fill: string) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;

/** `inner`, cut to the shape `d`. drawPawn numbers the ids. */
const clip = (d: string, inner: string) =>
  `<clipPath id="ID"><path d="${d}"/></clipPath><g clip-path="url(#ID)">${inner}</g>`;

interface EyeLook {
  /** The pupil's centre and half size, in parts of the eye's radius. */
  px: number;
  py: number;
  pw: number;
  ph: number;
  /** A lid: its height at the outer and inner corner, -1 (top) to 1. */
  lid?: { outer: number; inner: number; side: -1 | 1; glint: number };
}

const eye = (
  x: number,
  y: number,
  r: number,
  { px, py, pw, ph, lid }: EyeLook,
  t: Tones,
) => {
  const R = r * 1.06;
  const glintY = lid ? lid.glint * r * 0.35 : py * r - ph * r * 0.42;
  const ball =
    E(x, y, r, R, t.w) +
    E(x + px * r, y + py * r, pw * r, ph * r, t.ink) +
    E(x + px * r + pw * r * 0.35, y + glintY, r * 0.15, r * 0.15, t.w);
  if (!lid) return ball;
  const xo = x + lid.side * (r + 2);
  const xi = x - lid.side * (r + 2);
  const yo = y + lid.outer * R;
  const yi = y + lid.inner * R;
  const below = `M${xo} ${yo} L${xi} ${yi} L${xi} ${y + R + 2} L${xo} ${y + R + 2} Z`;
  const whole = `M${x - r} ${y} a${r} ${R} 0 1 1 ${2 * r} 0 a${r} ${R} 0 1 1 ${-2 * r} 0`;
  return (
    E(x, y, r, R, t.lid) +
    clip(below, ball) +
    clip(whole, S(`M${xo} ${yo} L${xi} ${yi}`, t.ink, 2.2))
  );
};

/** The shaded right side of a body. */
const shade = (t: Tones) => P("M84 14 C 79 50 82 82 58 97 L 95 100 Z", t.s);
/** The mark on a shape that gets no edge (see withEdge). */
const NO_EDGE = ' data-n=""';
/** For a face with parts at the body's edge: it must not change the outline. */
const faceOnly = (shapes: string) => shapes.replaceAll("/>", `${NO_EDGE}/>`);
const whiskers = (t: Tones) =>
  S(
    "M24 57 L7.4 53.4 M24 64 L8.4 66.4 M76 57 L92.6 53.4",
    mix(t.c, WHITE, 0.66),
    2.5,
    NO_EDGE,
  );

type Draw = (c: string, t: Tones) => string;

const PIECES: Record<Exclude<PawnStyleType, "cat" | "mouse">, Draw> = {
  dog: (c, t) => {
    const b =
      "M19.5 86 L22 42 C 22.6 24 34 13 50 13 C 66 13 77.4 24 78 42 L80.5 86 C 80.8 92 78 95 72.4 95 L27.6 95 C 22 95 19.2 92 19.5 86 Z";
    return svg(
      S("M76 87 C 86 85 91 77 91.6 67.5", t.c, 8) +
        P(b, t.c) +
        clip(
          b,
          shade(t) + E(50, 96, 16.5, 15, t.l) + E(64.5, 42, 17, 18, t.l),
        ) +
        P(
          "M32 14.5 C 20 11.5 9.4 19 7.6 33 C 6.4 43 8 53 13 58 C 16.6 61.6 22.4 59.4 24 53.4 C 27 42 27.4 31 33.6 22.6 C 35.8 19.6 35.4 15.4 32 14.5 Z",
          t.d,
        ) +
        P(
          "M68 14.5 C 80 11.5 90.6 19 92.4 33 C 93.6 43 92 53 87 58 C 83.4 61.6 77.6 59.4 76 53.4 C 73 42 72.6 31 66.4 22.6 C 64.2 19.6 64.6 15.4 68 14.5 Z",
          t.d,
        ) +
        eye(37, 42, 9.6, { px: 0.12, py: -0.1, pw: 0.5, ph: 0.58 }, t) +
        eye(63, 42, 9.6, { px: -0.12, py: -0.1, pw: 0.5, ph: 0.58 }, t) +
        E(50, 62, 16.5, 11.5, t.w) +
        P(
          "M43.6 53.6 C 47 52.2 53 52.2 56.4 53.6 C 58.8 54.8 58.4 57.6 56.4 59.4 L 52.6 62.4 C 51 63.6 49 63.6 47.4 62.4 L 43.6 59.4 C 41.6 57.6 41.2 54.8 43.6 53.6 Z",
          t.ink,
        ) +
        S(
          "M50 63 C 49.4 67.6 44.4 68.8 41 66 M50 63 C 50.6 67.6 55.6 68.8 59 66",
          t.ink,
          2.4,
        ) +
        P(
          "M45.8 69 C 48.6 69.6 51.4 69.6 54.2 69 V74 C 54.2 79 45.8 79 45.8 74 Z",
          mix(c, WHITE, 0.42),
        ),
    );
  },
  elephant: (c, t) => {
    const b =
      "M20 87 C 20 70 21 56 24 44 C 28 27 37 18 50 18 C 63 18 72 27 76 44 C 79 56 80 70 80 87 C 80 92 77 95 72 95 L28 95 C 23 95 20 92 20 87 Z";
    return svg(
      P(
        "M30 28 C 20 18 5 20 3 36 C 1.6 50 9 64 21 66 C 28 67 31 60 31 52 Z",
        t.c,
      ) +
        P(
          "M70 28 C 80 18 95 20 97 36 C 98.4 50 91 64 79 66 C 72 67 69 60 69 52 Z",
          t.s,
        ) +
        P(
          "M27 34 C 20 27 10.6 29 9.6 38.6 C 8.8 48 14 57 21.4 58.6 C 26 59.4 27.6 54 27.6 49 Z",
          t.l,
        ) +
        P(
          "M73 34 C 80 27 89.4 29 90.4 38.6 C 91.2 48 86 57 78.6 58.6 C 74 59.4 72.4 54 72.4 49 Z",
          t.l,
        ) +
        P(b, t.c) +
        clip(b, shade(t)) +
        eye(35.2, 42.5, 8.8, { px: 0.12, py: 0.02, pw: 0.52, ph: 0.58 }, t) +
        eye(64.8, 42.5, 8.8, { px: -0.12, py: 0.02, pw: 0.52, ph: 0.58 }, t) +
        S(
          "M28.6 30.4 C 31 28.6 34.4 28 37.4 28.8 M71.4 30.4 C 69 28.6 65.6 28 62.6 28.8",
          t.d,
          2.6,
        ) +
        P(
          "M34.4 60 C 33 67 35.4 73.4 40.4 74.6 C 42.4 75 43 73 42 71.6 C 40 68.6 40 64.6 40.6 61 Z",
          t.w,
        ) +
        P(
          "M65.6 60 C 67 67 64.6 73.4 59.6 74.6 C 57.6 75 57 73 58 71.6 C 60 68.6 60 64.6 59.4 61 Z",
          t.w,
        ) +
        S("M50 53 V76 C 50 85.5 60 87.4 63.4 80.4", t.s, 16) +
        S("M50 50 V76 C 50 85.5 60 87.4 63.4 80.4", t.h, 12) +
        S("M45.6 61 H54.4 M45.6 68 H54.4 M45.8 75 H54.2", t.s, 2.6),
    );
  },
  home: (c, t) => {
    const b =
      "M22 88 L22 44 L50 21 L78 44 L78 88 C 78 92.6 75.6 95 71 95 L29 95 C 24.4 95 22 92.6 22 88 Z";
    return svg(
      P(
        "M64 12.6 C 64 10.6 65.4 9.2 67.4 9.2 H74.6 C 76.6 9.2 78 10.6 78 12.6 V38 H64 Z",
        t.d,
      ) +
        P(b, t.c) +
        clip(b, P("M84 14 L70 40 C 74 60 74 84 60 97 L 95 100 Z", t.s)) +
        P("M38.6 95 V74 C 38.6 58.6 61.4 58.6 61.4 74 V95 Z", t.ink) +
        P("M42.6 95 V74 C 42.6 64 57.4 64 57.4 74 V95 Z", t.l) +
        E(53.6, 81, 1.9, 1.9, t.ink) +
        E(50, 46.5, 8, 8, t.l) +
        S("M50 39.5 V53.5 M43 46.5 H57", t.d, 2.4) +
        S(
          "M12.6 48.4 L45.8 19.4 C 48.4 17.2 51.6 17.2 54.2 19.4 L87.4 48.4",
          t.d,
          10.5,
        ),
    );
  },
};

type Coat = "stripes" | "tuxedo" | "tabby" | "siamese" | "patch" | "plain";
interface CatParts {
  coat: Coat;
  eyes: string;
  mouth: string;
  /** What the cat wears, on top of all. */
  over?: string;
}

/** Every cat: one body, with its own coat, eyes, mouth and prop. */
const catWith = (t: Tones, { coat, eyes, mouth, over = "" }: CatParts) => {
  const b =
    "M22.5 86 L19.6 50 C 18.4 38 16.6 27 17.4 14.4 C 17.7 10 22.2 8.2 25.6 10.6 L 42 21.6 C 47.4 20.6 52.6 20.6 58 21.6 L 74.4 10.6 C 77.8 8.2 82.3 10 82.6 14.4 C 83.4 27 81.6 38 80.4 50 L77.5 86 C 77 92 74.4 95 69 95 L31 95 C 25.6 95 23 92 22.5 86 Z";
  const coats: Record<Coat, string> = {
    stripes: S("M50 16 V30 M41 17 L42.8 28.4 M59 17 L57.2 28.4", t.d, 3.8),
    tabby:
      S("M50 16 V30 M41 17 L42.8 28.4 M59 17 L57.2 28.4", t.d, 3.8) +
      S("M16 66 H25 M16 75 H27 M84 66 H75 M84 75 H73", t.d, 3.8),
    tuxedo: P(
      "M50 52 C 34 52 28 62 30 74 L 34 97 H66 L70 74 C 72 62 66 52 50 52 Z",
      t.l,
    ),
    siamese: E(50, 56, 27, 22, t.d),
    patch: E(66, 42, 21, 22, t.l) + E(26, 76, 13, 12, t.d),
    plain: "",
  };
  return svg(
    S(
      "M72 89.5 C 86 90.5 93.4 82.5 89.6 73.5 C 87.6 68.6 89 64.6 92.4 64.4",
      t.c,
      8.4,
    ) +
      whiskers(t) +
      P(b, t.c) +
      clip(
        b,
        shade(t) +
          P(
            "M23.6 30.4 C 22.6 24.6 22.4 20 22.9 15.8 L 37.4 25.4 C 32 26 27.6 27.8 23.6 30.4 Z",
            t.l,
          ) +
          P(
            "M76.4 30.4 C 77.4 24.6 77.6 20 77.1 15.8 L 62.6 25.4 C 68 26 72.4 27.8 76.4 30.4 Z",
            t.l,
          ) +
          coats[coat] +
          (coat === "tuxedo" ? "" : E(50, 95, 16.5, 18, t.l)),
      ) +
      eyes +
      P(
        "M46.2 58 L53.8 58 C 55 58 55.6 59.4 54.7 60.2 L51.2 63.5 C 50.5 64.1 49.5 64.1 48.8 63.5 L45.3 60.2 C 44.4 59.4 45 58 46.2 58 Z",
        t.ink,
      ) +
      mouth +
      over,
  );
};

const smile = (t: Tones) =>
  S(
    "M50 64 C 49.4 68 45 69 42 66.4 M50 64 C 50.6 68 55 69 58 66.4",
    t.ink,
    2.4,
  );

type CatKind = "plain" | BotCoat;
/** The plain cat, and the official bots': another coat and one prop. */
const CATS: Record<CatKind, (c: string, t: Tones) => CatParts> = {
  plain: (_, t) => ({
    coat: "stripes",
    eyes:
      eye(
        35.8,
        45,
        11.4,
        {
          px: 0.24,
          py: 0.2,
          pw: 0.33,
          ph: 0.7,
          lid: { outer: -0.42, inner: -0.12, side: -1, glint: 0.34 },
        },
        t,
      ) +
      eye(
        64.2,
        45,
        11.4,
        {
          px: -0.24,
          py: 0.2,
          pw: 0.33,
          ph: 0.7,
          lid: { outer: -0.42, inner: -0.12, side: 1, glint: 0.34 },
        },
        t,
      ),
    mouth: S(
      "M50 64 C 49.6 67.8 45.6 69 42 67 M50 64 C 50.6 68.6 57 69.4 61 63.4",
      t.ink,
      2.4,
    ),
  }),
  easy: (c, t) => ({
    coat: "patch",
    eyes:
      eye(36, 46, 11, { px: 0.1, py: -0.05, pw: 0.5, ph: 0.58 }, t) +
      eye(64, 46, 11, { px: -0.1, py: -0.05, pw: 0.5, ph: 0.58 }, t),
    mouth:
      P(
        "M42 66 C 46 68 54 68 58 66 C 58 73 54 76 50 76 C 46 76 42 73 42 66 Z",
        t.ink,
      ) +
      P(
        "M45.6 72.6 C 48 70.8 52 70.8 54.4 72.6 C 53 75 51.6 76 50 76 C 48.4 76 47 75 45.6 72.6 Z",
        mix(c, WHITE, 0.5),
      ),
    over:
      P(
        "M31 24 C 32 12 40 7.6 50 7.6 C 60 7.6 68 12 69 24 C 58 20.6 42 20.6 31 24 Z",
        GOLD,
      ) +
      P(
        "M43.6 21.7 C 43.6 14 46 9 50 7.6 C 54 9 56.4 14 56.4 21.7 C 52 21.2 48 21.2 43.6 21.7 Z",
        CREAM,
      ) +
      S("M50 7.6 V4.6", t.ink, 2) +
      E(41.6, 3.6, 8.4, 2.5, GOLD) +
      E(58.4, 3.6, 8.4, 2.5, CREAM),
  }),
  normal: (c, t) => ({
    coat: "tuxedo",
    eyes:
      eye(
        36,
        46,
        10.6,
        {
          px: 0.16,
          py: 0.1,
          pw: 0.42,
          ph: 0.62,
          lid: { outer: -0.62, inner: -0.5, side: -1, glint: 0.1 },
        },
        t,
      ) +
      eye(
        64,
        46,
        10.6,
        {
          px: -0.16,
          py: 0.1,
          pw: 0.42,
          ph: 0.62,
          lid: { outer: -0.62, inner: -0.5, side: 1, glint: 0.1 },
        },
        t,
      ),
    mouth: smile(t),
    over:
      P(
        "M50 82 L36.5 75.4 C 35 74.6 33.6 75.6 33.6 77.2 V88.6 C 33.6 90.2 35 91.2 36.5 90.4 L50 84 L63.5 90.4 C 65 91.2 66.4 90.2 66.4 88.6 V77.2 C 66.4 75.6 65 74.6 63.5 75.4 Z",
        GOLD,
      ) + E(50, 83, 4.2, 4.6, GOLD_DARK),
  }),
  ruthless: (c, t) => ({
    coat: "tabby",
    eyes:
      eye(
        35.8,
        45,
        11.4,
        {
          px: 0.26,
          py: 0.24,
          pw: 0.3,
          ph: 0.66,
          lid: { outer: -0.5, inner: 0.12, side: -1, glint: 0.7 },
        },
        t,
      ) +
      S("M20 33 L80 51", t.ink, 3.4) +
      P(
        "M53 38 C 60 34.6 70 36 76 42 C 78 50 73.4 57.6 65.6 57.6 C 57.6 57.6 52.6 50 53 38 Z",
        t.ink,
      ),
    mouth:
      S("M39 67.4 C 44 71.4 56 71 62 63.6", t.ink, 2.4) +
      P(
        "M43.4 69.4 L47.6 70.6 L45 75.4 Z M55.4 69.4 L58.6 67 L58.6 72.6 Z",
        t.w,
      ),
  }),
  superhuman: (c, t) => ({
    coat: "plain",
    eyes:
      P(
        "M20 40 C 20 35.4 23 33.6 27 33.6 H73 C 77 33.6 80 35.4 80 40 V47 C 80 53 76 55.4 71 55.4 H62 C 56 55.4 54.6 50 50 50 C 45.4 50 44 55.4 38 55.4 H29 C 24 55.4 20 53 20 47 Z",
        t.ink,
      ) +
      S("M27 44 H42 M58 44 H73", GOLD, 4.4) +
      S("M27 44 H42 M58 44 H73", CREAM, 1.6),
    mouth: S("M42.6 66.6 C 47 68.6 55 68.6 59.6 64.6", t.ink, 2.4),
    over:
      P(
        "M33 21.4 L30.6 5.4 C 30.4 3.6 32 3 33.2 4.2 L40.6 11.2 L48.2 1.8 C 49.2 .6 50.8 .6 51.8 1.8 L59.4 11.2 L66.8 4.2 C 68 3 69.6 3.6 69.4 5.4 L67 21.4 C 56 18.4 44 18.4 33 21.4 Z",
        GOLD,
      ) + E(50, 12.4, 2.8, 3.2, GOLD_DARK),
  }),
  puzzle: (c, t) => ({
    coat: "siamese",
    eyes:
      eye(36, 46, 11, { px: 0.14, py: 0.0, pw: 0.4, ph: 0.6 }, t) +
      eye(64, 46, 11, { px: -0.14, py: 0.0, pw: 0.4, ph: 0.6 }, t) +
      `<circle cx="64" cy="46" r="13" fill="none" stroke="${GOLD}" stroke-width="3.2"/>` +
      S("M76.4 50 C 79 60 78 70 74 78", GOLD, 2.2),
    mouth: S(
      "M50 64 C 49.4 67.6 45.6 68.4 43 66.4 M50 64 C 50.6 67.6 54.4 68.4 57 66.4",
      t.l,
      2.4,
    ),
    over: P(
      "M46.2 58 L53.8 58 C 55 58 55.6 59.4 54.7 60.2 L51.2 63.5 C 50.5 64.1 49.5 64.1 48.8 63.5 L45.3 60.2 C 44.4 59.4 45 58 46.2 58 Z",
      t.ink,
    ),
  }),
};

/** Big eyes and an open mouth with its fangs: one move from the mouse. */
const wideEye = (x: number, side: -1 | 1, t: Tones) =>
  eye(x, 46, 12.4, { px: -0.08 * side, py: 0.04, pw: 0.62, ph: 0.72 }, t);
const fangs = (t: Tones, lips = "") =>
  P(
    "M37 66 C 44 69.4 56 69.4 63 66 C 62.6 74 57 77.6 50 77.6 C 43 77.6 37.4 74 37 66 Z",
    t.ink,
  ) +
  lips +
  P("M41 67.6 L46.4 68.8 L43.4 73.6 Z M59 67.6 L53.6 68.8 L56.6 73.6 Z", t.w);
/** Closed, happy eyes and a laugh: the cat has won. */
const HAPPY_LEFT = "M25.6 48.6 C 29 39.6 41 39.6 44.4 48.6";
const HAPPY_RIGHT = "M55.6 48.6 C 59 39.6 71 39.6 74.4 48.6";
const laugh = (t: Tones) =>
  P(
    "M38 65.6 C 45 68.8 55 68.8 62 65.6 C 61.6 74.6 56.6 78.4 50 78.4 C 43.4 78.4 38.4 74.6 38 65.6 Z",
    t.ink,
  ) +
  P(
    "M43 74.6 C 46 71.4 54 71.4 57 74.6 C 55 77.4 53 78.4 50 78.4 C 47 78.4 45 77.4 43 74.6 Z",
    t.l,
  );

const CAT_LOOKS: Record<
  CatFace,
  (t: Tones) => Pick<CatParts, "eyes" | "mouth">
> = {
  hunting: (t) => ({
    eyes: wideEye(35.8, -1, t) + wideEye(64.2, 1, t),
    mouth: fangs(t),
  }),
  happy: (t) => ({
    eyes: S(`${HAPPY_LEFT} ${HAPPY_RIGHT}`, t.ink, 4.2),
    mouth: laugh(t),
  }),
};

/** The eye patch and its strap, over whatever the other eye does. */
const eyePatch = (t: Tones) =>
  S("M20 33 L80 51", t.ink, 3.4) +
  P(
    "M53 38 C 60 34.6 70 36 76 42 C 78 50 73.4 57.6 65.6 57.6 C 57.6 57.6 52.6 50 53 38 Z",
    t.ink,
  );
const VISOR =
  "M20 40 C 20 35.4 23 33.6 27 33.6 H73 C 77 33.6 80 35.4 80 40 V47 C 80 53 76 55.4 71 55.4 H62 C 56 55.4 54.6 50 50 50 C 45.4 50 44 55.4 38 55.4 H29 C 24 55.4 20 53 20 47 Z";
const monocle =
  `<circle cx="64" cy="46" r="13" fill="none" stroke="${GOLD}" stroke-width="3.2"/>` +
  S("M76.4 50 C 79 60 78 70 74 78", GOLD, 2.2);

/** The bots whose prop hides an eye, or whose dark mask hides dark lines. */
const BOT_LOOKS: Partial<
  Record<BotCoat, Record<CatFace, (t: Tones) => Partial<CatParts>>>
> = {
  ruthless: {
    hunting: (t) => ({ eyes: wideEye(35.8, -1, t) + eyePatch(t) }),
    // Lower than the others' eyes: it stays clear of the strap.
    happy: (t) => ({
      eyes: S("M25.6 52 C 29 43.4 41 43.4 44.4 52", t.ink, 4.2) + eyePatch(t),
    }),
  },
  // The lights of the visor are its eyes.
  superhuman: {
    hunting: (t) => ({
      eyes:
        P(VISOR, t.ink) +
        E(35.6, 44.4, 8.6, 8.6, GOLD) +
        E(64.4, 44.4, 8.6, 8.6, GOLD) +
        E(35.6, 44.4, 4.8, 4.8, CREAM) +
        E(64.4, 44.4, 4.8, 4.8, CREAM),
    }),
    happy: (t) => ({
      eyes:
        P(VISOR, t.ink) +
        S(
          "M27.6 48 C 30 39.4 40 39.4 42.4 48 M57.6 48 C 60 39.4 70 39.4 72.4 48",
          GOLD,
          4.4,
        ),
    }),
  },
  puzzle: {
    hunting: (t) => ({
      eyes: wideEye(36, -1, t) + wideEye(64, 1, t) + monocle,
    }),
    happy: (t) => ({
      eyes: S(`${HAPPY_LEFT} ${HAPPY_RIGHT}`, t.l, 4.2) + monocle,
    }),
  },
};

const cat = (c: string, t: Tones, kind: CatKind, face: CatFace | null) => {
  const calm = CATS[kind](c, t);
  if (!face) return catWith(t, calm);
  const own = kind === "plain" ? undefined : BOT_LOOKS[kind]?.[face](t);
  const { eyes, mouth } = { ...CAT_LOOKS[face](t), ...own };
  return catWith(t, {
    ...calm,
    eyes,
    mouth,
  });
};

const MOUSE_BODY =
  "M13.6 83 C 13.6 60 27 39.4 50 39.4 C 73 39.4 86.4 60 86.4 83 C 86.4 91.6 82 95 74 95 L26 95 C 18 95 13.6 91.6 13.6 83 Z";
/** An ear, turned by `turn` when the mouse is scared. */
const ear = (x: number, fill: string, t: Tones, turn?: string) =>
  [E(x, 30, 20, 20, fill), E(x, 30.5, 12.4, 12.4, t.l)].map((shape) =>
    turn ? shape.replace("/>", ` transform="${turn}"/>`) : shape,
  );

const mouse = (t: Tones, face: MouseFace | null) => {
  const back = face === "scared";
  const [left, leftInner] = ear(
    23.2,
    t.c,
    t,
    back ? "translate(-0.6 6) rotate(-24 23.2 30) scale(1 .86)" : undefined,
  );
  const [right, rightInner] = ear(
    76.8,
    t.s,
    t,
    back ? "translate(0.6 6) rotate(24 76.8 30) scale(1 .86)" : undefined,
  );
  return svg(
    S("M24 91.6 C 6 93.4 1.6 82 6 73.6 C 9 67.6 7.4 62.4 4.6 62.6", t.c, 4.8) +
      left +
      right +
      leftInner +
      rightInner +
      P(MOUSE_BODY, t.c) +
      clip(MOUSE_BODY, shade(t) + E(50, 99, 20, 13, t.l)) +
      (face ? faceOnly(MOUSE_LOOKS[face](t)) : calmMouse(t)),
  );
};

const calmMouse = (t: Tones) =>
  eye(36.4, 59, 11, { px: 0.06, py: -0.06, pw: 0.4, ph: 0.46 }, t) +
  eye(63.6, 59, 11, { px: -0.06, py: -0.06, pw: 0.4, ph: 0.46 }, t) +
  S(
    "M27.4 45.8 C 30.4 42.8 34.4 41.6 38 42.4 M72.6 45.8 C 69.6 42.8 65.6 41.6 62 42.4",
    t.d,
    2.6,
  ) +
  E(50, 71.4, 5, 3.9, t.ink) +
  P(
    "M45.8 77 h8.4 v4.2 a2.4 2.4 0 0 1 -2.4 2.4 h-3.6 a2.4 2.4 0 0 1 -2.4 -2.4 Z",
    t.w,
  ) +
  S("M43 76.8 H57", t.ink, 2.4) +
  S("M50 77.6 V82.6", t.ink, 1.2);

const MOUSE_LOOKS: Record<MouseFace, (t: Tones) => string> = {
  /**
   * Big round eyes with tiny pupils, brows up in the middle, and a wide, wavy
   * mouth with its teeth showing: the face of the videos since 2026-12-27. A
   * pink tongue in the mouth read as a laugh.
   */
  scared: (t) => {
    const wideEye = (x: number) =>
      `<circle cx="${x}" cy="57.4" r="13.6" fill="${t.w}" stroke="${t.ink}" stroke-width="1.4"/>` +
      `<circle cx="${x}" cy="58" r="3" fill="${t.ink}"/>`;
    const lips =
      "M26 81 C 26 74.6 31.6 73 36.4 75.4 C 41 77.6 45.4 77.6 50 75.4 C 54.6 73 59 73 63.6 75.4 C 68.4 73 74 74.6 74 81 C 74 91 69 94 63.6 91.6 C 59 89.6 54.6 89.6 50 91.6 C 45.4 94 41 94 36.4 91.6 C 31 94 26 91 26 81 Z";
    const teeth =
      "M28 80 C 28 76 32 75 36.4 77.2 C 41 79.4 45.4 79.4 50 77.2 C 54.6 75 59 75 63.6 77.2 C 68 75 72 76 72 80 V81.4 C 66 82.6 60 80.4 54 81.4 C 46 83.2 40 83 28 81.4 Z " +
      "M29.6 88.4 C 36 86.6 42 88.8 50 87.6 C 58 86.4 64 88 70.4 87.4 C 69 91.4 66 91.4 63.6 90 C 59 88 54.6 88 50 90 C 45.4 92.2 41 92.2 36.4 90 C 33 91.6 30.6 91 29.6 88.4 Z";
    return (
      wideEye(34.4) +
      wideEye(65.6) +
      S(
        "M20.6 44.6 C 26 41.4 34 37.6 42.6 36.4 M79.4 44.6 C 74 41.4 66 37.6 57.4 36.4",
        t.d,
        4.2,
      ) +
      E(50, 70.4, 4, 3, t.ink) +
      `<path d="${lips}" fill="${t.ink}" stroke="${t.ink}" stroke-width="2.6" stroke-linejoin="round"/>` +
      P(teeth, t.w) +
      `<path d="M37 77 V83 M46 78.6 V84 M54.6 75.6 V82 M63.6 76.6 V82.6" fill="none" stroke="${t.ink}" stroke-width="1.5"/>`
    );
  },
  caught: (t) =>
    S(
      "M29.6 52.4 L42.4 65.2 M42.4 52.4 L29.6 65.2 M57.6 52.4 L70.4 65.2 M70.4 52.4 L57.6 65.2",
      t.ink,
      4.4,
    ) +
    E(50, 71.4, 5, 3.9, t.ink) +
    E(50, 81.4, 4.6, 3.6, t.ink),
};

const EDGE = 2.3;

/**
 * The drawing on top of its own outline, thickened by EDGE in `colour`: a
 * light edge that keeps the pawn apart from the dark and the light board.
 * Shapes inside a clip never reach the outline, so they get no edge.
 */
const withEdge = (drawing: string, colour: string): string => {
  const inner = drawing.replace(/^<svg[^>]*>|<\/svg>$/g, "");
  const outline = inner
    .replace(/<clipPath[\s\S]*?<\/clipPath>/g, "")
    .replace(/<g clip-path[\s\S]*?<\/g>/g, "")
    .replace(/<(?:path|ellipse|circle)[^>]*data-n=""[^>]*\/>/g, "")
    .replace(
      /<(path|ellipse|circle)([^>]*)\/>/g,
      (_, tag: string, attrs: string) => {
        const fill = attrs.includes('fill="none"') ? "none" : colour;
        const width = Number(/stroke-width="([\d.]+)"/.exec(attrs)?.[1] ?? 0);
        const shape = attrs.replace(
          / (fill|stroke|stroke-width|stroke-linejoin|stroke-linecap)="[^"]*"/g,
          "",
        );
        return `<${tag}${shape} fill="${fill}" stroke="${colour}" stroke-width="${(width + 2 * EDGE).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      },
    );
  return svg(
    `<g transform="translate(2.6 2.4) scale(.95)">${outline}${inner.replaceAll(NO_EDGE, "")}</g>`,
  );
};

/** Blue is the darkest player colour on the dark board, so it is lifted more. */
const BLUE = "#2563eb";

const isCatFace = (face: PawnFace | null): face is CatFace =>
  face === "hunting" || face === "happy";
const isMouseFace = (face: PawnFace | null): face is MouseFace =>
  face === "scared" || face === "caught";

const drawingOf = (
  { type, coat }: PawnLook,
  face: PawnFace | null,
  c: string,
  t: Tones,
): string => {
  if (type === "cat" && (!face || isCatFace(face)))
    return cat(c, t, coat ?? "plain", face);
  if (type === "mouse" && (!face || isMouseFace(face))) return mouse(t, face);
  if (type === "cat" || type === "mouse" || face)
    throw new Error(`a ${type} has no ${face} face`);
  return PIECES[type](c, t);
};

/** One pawn as an SVG file's text. `colour` is a player colour, as #rrggbb. */
export const drawPawn = (
  look: PawnLook,
  colour: string,
  face: PawnFace | null = null,
): string => {
  const body = mix(colour, WHITE, colour === BLUE ? 0.13 : 0.06);
  let id = 0;
  return withEdge(
    drawingOf(look, face, body, tonesOf(body)),
    mix(colour, WHITE, 0.6),
  ).replace(
    /<clipPath id="ID">([\s\S]*?)<\/clipPath><g clip-path="url\(#ID\)">/g,
    (_, shape: string) => {
      id += 1;
      return `<clipPath id="c${id}">${shape}</clipPath><g clip-path="url(#c${id})">`;
    },
  );
};
