/**
 * The music of a game, in playing order. Three places read this one list: the
 * player (lib/music.ts), the credits on the About page, and the choice of the
 * files that go into the phone app (mobile/public-files.ts, which is why this
 * file imports nothing). Where the files come from: credits.txt.
 */
export interface Track {
  /** Its name in frontend/public. */
  file: string;
  /** Its license covers the phone app too. The others are for the website. */
  inApp: boolean;
  title: string;
  artist: string;
  link: string;
  /** Uppbeat gives one for each track; it is part of the credit. */
  uppbeatCode?: string;
}

/** The licenses demand a credit for each track that a player can hear. */
export const TRACKS: Track[] = [
  {
    file: "audio/songs/song1.mp3",
    inApp: true,
    title: "Déjà Vus",
    artist: "YannZ",
    link: "https://yannz41.itch.io/contemplative-fantasy-music-pack",
  },
  {
    file: "audio/songs/song2.mp3",
    inApp: false,
    title: "Tea For Two",
    artist: "Aaron Paul Low",
    link: "https://uppbeat.io/t/aaron-paul-low/tea-for-two",
    uppbeatCode: "X0N7LOSHFEN7ASRE",
  },
  {
    file: "audio/songs/song3.mp3",
    inApp: false,
    title: "A Legend",
    artist: "Ian Aisling",
    link: "https://uppbeat.io/t/ian-aisling/a-legend",
    uppbeatCode: "W9XP9L3NUPBCYFBS",
  },
  {
    file: "audio/songs/song4.mp3",
    inApp: false,
    title: "Skippy Mr. Sunshine",
    artist: "Fernweh Goldfish",
    link: "https://uppbeat.io/t/fernweh-goldfish/skippy-mr-sunshine",
    uppbeatCode: "I49DJYJFOJILPLCJ",
  },
];
