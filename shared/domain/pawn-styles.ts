/**
 * What a pawn on the site can look like. There is one drawing for each piece,
 * and five more cats, drawn for the official bots; the colour is the player's.
 * The files are frontend/public/pawns/<kind>-<colour>.svg (scripts/pawns/).
 */
export type PawnStyleType = "dog" | "cat" | "mouse" | "elephant" | "home";

export const PAWN_TYPES = [
  "cat",
  "mouse",
  "dog",
  "elephant",
  "home",
] as const satisfies readonly PawnStyleType[];

/**
 * The five cats drawn for the official bots. A person cannot have one; any bot
 * whose config names one can.
 */
export const BOT_COATS = [
  "easy",
  "normal",
  "ruthless",
  "superhuman",
  "puzzle",
] as const;
export type BotCoat = (typeof BOT_COATS)[number];

/**
 * The coats of the official bots in the sticker files that their configs and
 * their games before 2027 name. Read it for a BOT only: a person could choose
 * the same stickers.
 */
const COAT_OF_OLD_STICKER: ReadonlyMap<string, BotCoat> = new Map([
  ["cat9.svg", "easy"],
  ["cat59.svg", "normal"],
  ["cat69.svg", "ruthless"],
  ["cat82.svg", "superhuman"],
  ["cat293.svg", "puzzle"],
]);

/**
 * The coat that a bot's stored or configured cat style names, or undefined for
 * the plain cat. The style is free text from outside, so any other value is
 * the plain cat too: it never becomes a path or a URL.
 */
export const botCoatOf = (
  catStyle: string | null | undefined,
): BotCoat | undefined => {
  const style = catStyle?.trim();
  if (!style) return undefined;
  return (
    BOT_COATS.find((coat) => coat === style) ?? COAT_OF_OLD_STICKER.get(style)
  );
};

/** The faces that react to the game (pawn-faces.ts). The others stay calm. */
export const CAT_FACES = ["hunting", "happy"] as const;
export const MOUSE_FACES = ["scared", "caught"] as const;
export type CatFace = (typeof CAT_FACES)[number];
export type MouseFace = (typeof MOUSE_FACES)[number];
export type PawnFace = CatFace | MouseFace;

export const facesOf = (type: PawnStyleType): readonly PawnFace[] =>
  type === "cat" ? CAT_FACES : type === "mouse" ? MOUSE_FACES : [];

/** What picks a pawn's drawing: the piece, and for a cat a bot's coat. */
export interface PawnLook {
  type: PawnStyleType;
  coat?: BotCoat;
}

/**
 * The drawing's file in frontend/public/pawns/. The face is apart from the look:
 * a board's pawn also goes to name plates, and those stay calm.
 */
export const pawnFileName = (
  { type, coat }: PawnLook,
  color: string,
  face: PawnFace | null = null,
): string =>
  [type, type === "cat" && coat, face, color].filter(Boolean).join("-") +
  ".svg";
