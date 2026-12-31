/**
 * Is the game's song silent while the app is off the screen, and does it go on at
 * the same place after? The page notes it itself, because no test can hold the
 * page in that time (leaveAndComeBack in android-app.ts).
 */
import type { Page } from "playwright";

/** What the page says about the screen, and the place in the song in seconds. */
type Note = [state: DocumentVisibilityState, at: number];
type WithNotes = typeof window & { songNotes: Note[] };

/** Call this before the game starts: the song is not in the page's tree. */
export const noteSong = (page: Page) =>
  page.evaluate(() => {
    const notes: Note[] = [];
    (window as WithNotes).songNotes = notes;
    const songs = new Set<HTMLMediaElement>();
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.includes("/songs/")) songs.add(this);
      return play.call(this);
    };
    setInterval(() => {
      const song = [...songs].at(-1);
      if (song) notes.push([document.visibilityState, song.currentTime]);
    }, 500);
  });

export const songLog = (page: Page) =>
  page.evaluate(() => (window as WithNotes).songNotes);

/** Prints the notes around the time away, and throws when the song was wrong. */
export const checkSongLog = (notes: Note[]) => {
  const first = notes.findIndex(([state]) => state === "hidden");
  const last = notes.findLastIndex(([state]) => state === "hidden");
  const near = notes.slice(Math.max(first - 4, 0));
  console.log(
    "the song:",
    near.map(([state, at]) => `${state} ${at.toFixed(2)}`).join(", "),
  );
  const places = (from: number, to: number) =>
    notes.slice(from, to).map(([, at]) => at);
  const before = places(0, Math.max(first, 0));
  // At the first note the pause can be under way.
  const away = places(first + 1, last + 1);
  const after = places(last + 1, notes.length);

  // Without these, the test would pass with nothing measured.
  if (first < 0 || away.length < 2)
    throw new Error("the page noted fewer than 3 times that it was hidden");
  if (before.length < 2 || before[before.length - 1] <= before[0])
    throw new Error("no song played in the game");
  if (after.length < 2) throw new Error("no notes after the app was back");

  const stop = away[0];
  if (away.some((at) => at !== stop))
    throw new Error("the song played while the app was off the screen");
  if (after[0] < stop) throw new Error("the song began again");
  if (after[after.length - 1] <= stop)
    throw new Error("the song did not go on");
};
