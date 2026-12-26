/**
 * Which files of frontend/public go into the phone app. Our server gives them to
 * phones, so only files that we may pass on, and only those that the app uses.
 * Each public file matches exactly one of the two lists
 * (tests/mobile-build.test.ts), so somebody decides about a new one.
 */
export const IN_APP = [
  /^pawns\//,
  /^audio\/(pawn|pawn_undo|wall|wall_undo|game_start|game_end)\.mp3$/,
  /^logo-96\.(png|webp)$/,
  /^(board-coordinates|starting-position)\.png$/,
];

export const NOT_IN_APP = [
  // Until the rights are clear (info/mobile-apps.md, section 6). Without them
  // the music switch does nothing.
  /^audio\/songs\//,
  // For the game videos.
  /^audio\/\w+\.wav$/,
  // For browsers, search engines and link previews.
  /^favicon\//,
  /^(logo|og-image)\.png$/,
];

/** `name` is the file's name in the built site, frontend/dist. */
export const goesIntoApp = (name: string): boolean =>
  name === "index.html" ||
  name.startsWith("assets/") ||
  IN_APP.some((form) => form.test(name));
