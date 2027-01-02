/**
 * The form of a name that a player chooses: one rule for the page and the server.
 * The word list is only on the server (server/name-words.ts), as it is large.
 * It applies to new names; nobody loses a name that they have.
 */
export const NAME_MIN = 3;
/** A longer text is a message, not a name. */
export const NAME_MAX = 24;

/** What a past game shows in place of a name that we replaced. */
export const REMOVED_NAME = "Name removed";
/** What a device shows in place of a name that its player blocked. */
export const BLOCKED_NAME = "Blocked player";

/** We show these ourselves, so no player can have them in a name. */
const RESERVED = [REMOVED_NAME, BLOCKED_NAME].map((name) => name.toLowerCase());

/**
 * Control signs, signs that turn the direction of the text, and signs that draw
 * nothing: with one of these, two names can look the same. They go away, without a
 * word: a phone's keyboard puts two of them into many emoji.
 */
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;

export type NameCheck =
  | { name: string; error?: undefined }
  | { name?: undefined; error: string };

/** The name as we store it, or why it cannot be one. */
export const checkPlayerName = (typed: string): NameCheck => {
  const name = typed
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(UNSEEN, "")
    // Again: a hidden sign can keep a letter and its accent apart.
    .normalize("NFKC")
    .replace(/ +/g, " ")
    .trim();
  const lower = name.toLowerCase();
  if (["guest", "deleted", "bot"].some((word) => lower.includes(word)))
    return {
      error: "Names including 'guest', 'deleted', or 'bot' are not allowed.",
    };
  const length = [...name].length;
  if (length < NAME_MIN)
    return {
      error: `Display name must be at least ${NAME_MIN} characters long.`,
    };
  if (length > NAME_MAX)
    return {
      error: `Display name must be at most ${NAME_MAX} characters long.`,
    };
  if (RESERVED.some((word) => lower.includes(word)))
    return { error: "Please choose another name." };
  return { name };
};
