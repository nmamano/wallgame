/**
 * The meme sounds of the daily look, by key (Nil, 2026-10-25: the trending
 * ones, the "FUAHHH" and the famous shotgun, as the WallzGame Short does).
 *
 * THEY ARE NOT IN THE REPOSITORY. They are other people's clips from public
 * sound sites, and this repository is public; the files live in the
 * gitignored assets/meme-sounds/<key>.mp3, and the page each came from is in
 * scripts/game-video/meme-sounds.md. Agents cannot hear, so there are several
 * candidates per sound and Nil picks by ear, on the app's /daily/sounds page
 * (daily/sounds.mjs). The key without its number is the family.
 *
 * Each entry is the clip's own level as uploaded, measured 2026-10-26 with
 * ffmpeg ebur128=peak=true: `lufs` is its loudest 400 ms (momentary max) and
 * `truePeak` its true peak in dBTP. A clip shorter than 400 ms is measured
 * with silence after it, so the window holds all of it. The uploads differ by
 * 29 dB, so the gain
 * is DERIVED from these and one target: memeGain brings a clip to
 * MEME_TARGET_LUFS, or lower when that would put its true peak over
 * MEME_TRUE_PEAK_CEILING, then takes off the clip's trim (MEME_TRIMS_DB, by
 * Nil's ear) if it has one.
 *
 * WHY THESE TARGETS. Nil, 2026-10-26, on the Director's N42PHQnw video: some
 * sounds were "too loud and annoying". Measured in the eeFSMEmL render the
 * same day, the bed (music and move clicks) sat near -22 LUFS momentary and
 * every meme sound, levelled to -16 LUFS, landed near -15: 7 dB over it. At
 * -21 a meme sound lands about 2 dB over the bed: heard, not jumping out.
 *
 * The renderer mixes from this table and the edit decision list (edl.mjs)
 * accepts exactly its keys, so a sound the director names always exists.
 */
export const MEME_SOUNDS = {
  "fuahhh-1": { lufs: -22.7, truePeak: -15.1 },
  "fuahhh-2": { lufs: -15.8, truePeak: -9.4 },
  "fuahhh-3": { lufs: -9.0, truePeak: -1.5 },
  "shotgun-1": { lufs: -0.3, truePeak: 6.9 },
  "shotgun-2": { lufs: -12.9, truePeak: -3.2 },
  "shotgun-3": { lufs: -18.8, truePeak: -3.3 },
  "shotgun-4": { lufs: -14.0, truePeak: -6.7 },
  "win-1": { lufs: -6.8, truePeak: -0.7 },
  "win-2": { lufs: -14.4, truePeak: -4.3 },
  "scared-1": { lufs: -11.7, truePeak: -5.0 },
  "scared-2": { lufs: -11.3, truePeak: -6.4 },
  "scared-3": { lufs: -8.9, truePeak: -0.9 },
  "laugh-1": { lufs: -8.6, truePeak: -1.4 },
  "laugh-2": { lufs: 0.4, truePeak: 2.3 },
  "laugh-3": { lufs: -12.3, truePeak: 0.2 },
  // Original sound effects, CC0 on freesound.org (meme-sounds.md).
  "boom-1": { lufs: -19.8, truePeak: -10.6 },
  "boom-2": { lufs: -10.1, truePeak: -0.1 },
  "boom-3": { lufs: -27.2, truePeak: -14.1 },
  "oof-1": { lufs: -18.5, truePeak: -1.2 },
  "oof-2": { lufs: -17.4, truePeak: -7.8 },
  "bruh-1": { lufs: -16.9, truePeak: -9.3 },
  "bruh-2": { lufs: -12.6, truePeak: -0.3 },
  "scratch-1": { lufs: -10.6, truePeak: -1.2 },
  "scratch-2": { lufs: -7.3, truePeak: 0.8 },
  "scratch-3": { lufs: -28.7, truePeak: -18.2 },
  "airhorn-1": { lufs: -13.7, truePeak: -4.8 },
  "airhorn-2": { lufs: -4.0, truePeak: -0.2 },
  "airhorn-3": { lufs: -11.9, truePeak: -4.5 },
  "letsgo-1": { lufs: -14.7, truePeak: -1.3 },
  "letsgo-2": { lufs: -13.8, truePeak: -5.7 },
  "trombone-1": { lufs: -10.2, truePeak: -3.2 },
  "trombone-2": { lufs: -17.4, truePeak: -8.7 },
  "trombone-3": { lufs: -10.8, truePeak: -0.8 },
  "sting-1": { lufs: -12.6, truePeak: -1.1 },
  "sting-2": { lufs: -11.6, truePeak: -0.2 },
  "sting-3": { lufs: -27.4, truePeak: -17.1 },
  "ding-1": { lufs: -14.3, truePeak: -1.2 },
  "ding-2": { lufs: -17.5, truePeak: -5.6 },
  "ding-3": { lufs: -18.9, truePeak: -9.8 },
  "ooh-1": { lufs: -10.0, truePeak: -0.3 },
  "ooh-2": { lufs: -9.5, truePeak: -0.6 },
  "ooh-3": { lufs: -19.5, truePeak: -11.7 },
  // Get-away voices, CC0 on freesound.org (meme-sounds.md), measured 2026-10-26.
  "seeya-1": { lufs: -15.4, truePeak: -3.8 },
  "seeya-2": { lufs: -19.7, truePeak: -3.3 },
  "seeya-3": { lufs: -13.4, truePeak: -3.3 },
  // The famous meme bites, the most-played uploads on myinstants.com
  // (meme-sounds.md), measured 2026-10-28. Most have an owner: see
  // MEME_SOURCE_NOTES. bell-2 and pointing-2 are our short cuts of bell-1
  // and pointing-1, for a short video (meme-sounds.md).
  "boom-4": { lufs: -8.0, truePeak: -0.4 },
  "bruh-3": { lufs: -8.5, truePeak: -2.7 },
  "alert-1": { lufs: -11.3, truePeak: -2.7 },
  "clang-1": { lufs: -1.0, truePeak: 1.9 },
  "bell-1": { lufs: -12.1, truePeak: -5.1 },
  "bell-2": { lufs: -12.5, truePeak: -5.5 },
  "dundun-1": { lufs: -7.2, truePeak: 0.4 },
  "dundun-2": { lufs: -12.9, truePeak: -3.4 },
  "reveal-1": { lufs: -16.3, truePeak: -3.9 },
  "wow-1": { lufs: -11.6, truePeak: -4.5 },
  "wow-2": { lufs: -29.5, truePeak: -24.8 },
  "fail-1": { lufs: -6.3, truePeak: -0.1 },
  "horn-1": { lufs: -5.8, truePeak: -1.2 },
  "getout-1": { lufs: -12.5, truePeak: -5.0 },
  "pointing-1": { lufs: -9.3, truePeak: -0.7 },
  "pointing-2": { lufs: -10.1, truePeak: -1.2 },
  "violin-1": { lufs: -6.8, truePeak: 0.0 },
  "ambulance-1": { lufs: -13.2, truePeak: -4.5 },
  // Meme list, cycle 1 (Director Rewriter, 2026-10-30), measured that day.
  "buzzer-1": { lufs: -4.0, truePeak: -0.2 },
  "levelwin-1": { lufs: -17.0, truePeak: -7.8 },
  "accomplished-1": { lufs: -24.1, truePeak: -13.7 },
  "whistle-1": { lufs: -25.8, truePeak: -19.4 },
  // Meme list, cycle 2 (Director Rewriter, 2026-10-30), measured that day.
  // buzzer-2 is our own (ffmpeg); the rest are CC0 on freesound.org.
  // tick-1, whoosh-1, chomp-1 and hit-1 are limited (meme-sounds.md).
  "buzzer-2": { lufs: -7.6, truePeak: -4.8 },
  "slam-1": { lufs: -15.2, truePeak: -3.3 },
  "tada-1": { lufs: -8.5, truePeak: -0.8 },
  "tick-1": { lufs: -21.2, truePeak: -10.7 },
  "wind-1": { lufs: -32.0, truePeak: -21.2 },
  "whoosh-1": { lufs: -25.0, truePeak: -12.0 },
  "chomp-1": { lufs: -22.5, truePeak: -12.2 },
  "hit-1": { lufs: -24.8, truePeak: -15.1 },
  "uhoh-1": { lufs: -16.7, truePeak: -6.7 },
  "fall-1": { lufs: -6.5, truePeak: -7.3 },
  "fightbell-1": { lufs: -12.8, truePeak: -4.4 },
  // For -15 v4 (Nil's revise, C39), measured 2026-11-01: the narrator's
  // "one eternity later" (a SpongeBob time card) and our own tape-rewind
  // whir for the flashback (meme-sounds.md).
  "eternity-1": { lufs: -17.5, truePeak: -4.8 },
  "rewind-1": { lufs: -13.8, truePeak: -8.1 },
  // Its fast-forward (Wall Game Director, 2026-11-01), ours, measured that
  // day (meme-sounds.md).
  "forward-1": { lufs: -13.3, truePeak: -7.5 },
  // The sounds of the two silent green-screen clips (Wall Game Director,
  // 2026-11-01, meme-list c23bb8e), ours, measured that day.
  "crickets-1": { lufs: -18.9, truePeak: -7.8 },
  "sneak-1": { lufs: -24.9, truePeak: -13.4 },
  // Nil, 2026-11-01: "this sound effect is funny" (meme-sounds.md),
  // measured that day.
  "nono-1": { lufs: -10.9, truePeak: -4.3 },
  // Laughs and fear sounds for more variety (Nil, C33: "you reuse the same
  // laugh effect and the same 'oh no' a lot. try more variety"): voices
  // the uploaders recorded themselves, CC0 on freesound.org (Director
  // Rewriter, meme-pack bfdfc22; meme-sounds.md), measured 2026-11-01.
  "haha-1": { lufs: -20.8, truePeak: -12.3 },
  "giggle-1": { lufs: -20.7, truePeak: -11.2 },
  "crowdlaugh-2": { lufs: -18.1, truePeak: -7.4 },
  "evillaugh-2": { lufs: -23.4, truePeak: -11.5 },
  "gasp-2": { lufs: -24.4, truePeak: -14.1 },
  "uhoh-3": { lufs: -21.1, truePeak: -12.0 },
  "scream-1": { lufs: -11.0, truePeak: -3.7 },
  "scream-2": { lufs: -8.3, truePeak: -0.8 },
  "nooo-1": { lufs: -20.9, truePeak: -12.0 },
  // A second sound for a detour of 3-4 steps, next to boom-3 (Director
  // Rewriter, meme list step 2 cycle 4, 2026-11-06): a drum hit the
  // uploader recorded, CC0 on freesound.org (meme-sounds.md), measured
  // 2026-11-06.
  "bonk-1": { lufs: -14.2, truePeak: -0.3 },
  // Yoshi's eating sound, for a cat that catches a mouse, in some videos
  // only, for variety (Nil, 2026-11-09 and 2026-11-10). Nintendo game
  // audio from myinstants.com (meme-sounds.md), measured 2026-11-11.
  "yoshi-1": { lufs: -22.4, truePeak: -8.9 },
  "yoshi-2": { lufs: -25.8, truePeak: -10.1 },
  "yoshi-3": { lufs: -33.8, truePeak: -25.9 },
  // A second finish sound for a loser that had a turn against it or made a
  // save and still lost, next to horn-1 and violin-1 (Director Rewriter,
  // meme list step 2 cycle 5, director repo 4b81802): an 8-bit death tune
  // the uploader made in BeepBox, CC0 on freesound.org (meme-sounds.md),
  // our cut, measured 2026-11-14.
  "gameover-1": { lufs: -17.1, truePeak: -7.3 },
  // A stand-off: the cat knocks on the wall between it and the mouse, with
  // the knock visual (Director Rewriter, 2026-11-23; meme list C31/C32: the
  // sound only with a visual of its idea). Three knocks on a wooden door
  // the uploader recorded, CC0 on freesound.org (meme-sounds.md), our cut
  // of the first group, measured 2026-11-23.
  "knock-1": { lufs: -16.5, truePeak: -1.5 },
  // A threat that a save answers on the next move, the ooh-1 line, on the
  // threatened mouse (Director Rewriter, meme cycle 8, 2026-11-23): a
  // string tremolo crescendo the uploader made, CC0 on freesound.org
  // (meme-sounds.md), the upload as is, measured 2026-11-23.
  "tremolo-1": { lufs: -26.3, truePeak: -17.4 },
  // The capture, on the catching cat, the chomp-1 line (Director Rewriter,
  // meme cycle 11, 2026-12-03): a cartoon gulp the uploader recorded, CC0
  // on freesound.org (meme-sounds.md), the upload as is, measured
  // 2026-12-03.
  "gulp-1": { lufs: -12.3, truePeak: 0.3 },
  // The VS card (Director Rewriter, C95, 2026-12-07: no shotgun there; meme
  // list da21ddc): a gong, a sword drawn, a punch, CC0 on freesound.org
  // (meme-sounds.md); gong-1 and punch-1 the uploads as is, sword-1 our cut
  // from 0.25 s; measured 2026-12-07.
  "gong-1": { lufs: -9.5, truePeak: -0.5 },
  "sword-1": { lufs: -4.8, truePeak: 2.3 },
  "punch-1": { lufs: -16.2, truePeak: -0.6 },
  // The walk-away (C90), on the laugh mark of the cat that walked away,
  // only when its side wins, as haha-1 (Director Rewriter, meme cycle 12,
  // 2026-12-06): an "innocent" whistle the uploader recorded, CC0 on
  // freesound.org (meme-sounds.md), the upload as is, measured 2026-12-06.
  "whistle-2": { lufs: -19.5, truePeak: -9.5 },
  // A save, on the saved mouse, the laugh-2 / giggle-1 line (Director
  // Rewriter, meme cycle 16, 2026-12-18): a relieved "phew" from an
  // unnamed performer, CC0 on freesound.org (meme-sounds.md), our cut
  // 1.62-2.36 s of the upload, measured 2026-12-18.
  "phew-1": { lufs: -19.7, truePeak: -7.3 },
  // A threat or a box-in, on that mouse, the scared-1 line; the mouse steps
  // away, the whoosh-1 line; the finish of a loser that turned it round or
  // saved, only with a puzzle ending (Director Rewriter, meme cycle 18,
  // 2026-12-24): a mouse squeak, a slide whistle and a muted trumpet, CC0
  // on freesound.org (meme-sounds.md), our cuts, measured 2026-12-24.
  "squeak-1": { lufs: -22.4, truePeak: -14.1 },
  "swanee-1": { lufs: -8.8, truePeak: 1.5 },
  "trumpetcry-1": { lufs: -14.6, truePeak: -4.0 },
  // The options with a low claim risk of a stand-off's knock (knock-1's line)
  // and of the sad violin of a loser (violin-1's line); each counts as one
  // sound with the older one (ONE_SOUND_PAIRS) (Director Rewriter, meme cycle 19,
  // 2026-12-27): four bangs on an apartment door, and a phrase of "Hearts
  // and Flowers", CC0 on freesound.org (meme-sounds.md), our cuts, measured
  // 2026-12-27.
  "knock-2": { lufs: -19.1, truePeak: -5.8 },
  "violin-2": { lufs: -13.6, truePeak: -5.7 },
  // The finish when bro wins, two options with a low claim risk (Director
  // Rewriter, meme cycle 20, 2026-12-30): a small audience cheers and claps,
  // and a silly brass fanfare, CC0 on freesound.org (meme-sounds.md), our
  // cuts, measured 2026-12-30.
  "cheer-1": { lufs: -11.2, truePeak: -2.5 },
  "fanfare-1": { lufs: -13.4, truePeak: -2.9 },
};

/**
 * The moment of the game that each family is for: the Director's guide and
 * the listening page's headings. Every key's family is here
 * (daily/sounds.test.ts).
 */
export const MEME_FAMILIES = {
  fuahhh: "a big save or a big blunder",
  shotgun: "a hard hit: the finish (never the VS card: Nil, 2026-12-07)",
  win: "the win",
  scared: "the mouse is scared: danger",
  laugh: "the mouse laughs: relief after the save",
  boom: "a reveal (the vine boom)",
  oof: "a blunder",
  bruh: "a blunder",
  scratch: "freeze: stop and look at this",
  airhorn: "the win",
  letsgo: "the win",
  trombone: "the loss",
  sting: "the trap closes",
  ding: "a good move",
  ooh: "a close call",
  seeya: "the prey gets away",
  alert: "danger: the hunter sees the prey (the ! alert)",
  clang: "a wall drops",
  bell: "danger: the hunter closes in",
  dundun: "danger, or the trap is revealed",
  reveal: "the trap is revealed",
  wow: "a brilliant move",
  fail: "a blunder",
  horn: "a blunder, or the loss",
  getout: "the capture",
  pointing: "a stand-off: face to face",
  violin: "the loser, at the end",
  ambulance: "the reversal: the saved side wins",
  buzzer: "a chance missed",
  levelwin: "home reached",
  accomplished: "home reached",
  whistle:
    "a stand-off (whistle-1); an innocent 'nothing to see here' on a walk-away (whistle-2)",
  slam: "the trap closes",
  tada: "the trick works: the trap closes",
  tick: "a stand-off",
  wind: "a stand-off",
  whoosh: "the prey gets away",
  chomp: "the capture",
  hit: "a hit that lands: the punish",
  uhoh: "a mistake, or trouble coming (uhoh-3, a voice)",
  fall: "a fall: the self-trap",
  fightbell: "the VS card",
  eternity: "the eternity-later card's own voice",
  rewind: "the flashback: the board plays back",
  forward: "the flashback: the board plays forward to now",
  crickets:
    "an awkward quiet: a move nobody can explain (with Travolta), or a stand-off (with the tumbleweed)",
  sneak: "got away with it: a blunder nobody punished (with Terio)",
  nono: "oh no no no no: a voice that sees the disaster coming",
  haha: "a short mocking laugh: the other side profits, or a cat that trolls on a walk-away",
  giggle: "a relieved giggle: after the save",
  phew: "relief after a save: that was close",
  crowdlaugh: "an audience laughs at it: a self-trap or a punished blunder",
  evillaugh: "the villain's plan worked: the trap closes",
  gasp: "a sudden gasp: a threat out of a quiet move",
  scream: "a scream of fear: a strong threat (a woman, a man)",
  nooo: "a dramatic nooo: the lead is lost",
  bonk: "a detour: the walk bumps longer",
  yoshi:
    "a cat eats the mouse: Yoshi's tongue and gulp (Nil's pick; some captures only, for variety)",
  gameover:
    "the finish: a loser that turned it round or saved, and still lost (an 8-bit game-over tune)",
  knock:
    "a stand-off: the cat knocks on the wall between it and the mouse (only on a knock event)",
  tremolo:
    "a threat that a save answers on the next move, on the threatened mouse: strings swell (as ooh)",
  gulp: "the capture: the cat swallows the mouse whole (a gulp, on the catching cat)",
  gong: "the VS card (only there)",
  sword: "the VS card (only there)",
  punch: "the VS card (only there)",
  squeak:
    "a threat or a box-in, on that mouse, with a visual on it: the mouse squeaks in fright (at most 1 video of any 3 in a row)",
  swanee: "the prey gets away: a slide whistle zips up as the mouse steps",
  trumpetcry:
    "the finish, only with a puzzle ending: a loser that turned it round or saved, and still lost (a muted trumpet cries, the trombone's wah-wah joke)",
  cheer: "the finish, when bro wins: a small audience cheers and claps",
  fanfare: "the finish, when bro wins: a silly brass fanfare",
};

/**
 * The sounds that are a voice: a sound with spoken words (Wall Game PM,
 * 2026-10-29), so a viewer must see who says it (Nil, 2026-10-29: "zoom on
 * the mouse so it's clear who is talking"). The renderer's lint warns of
 * one with no speaker shown (voice-no-speaker). VOICE_FAMILIES are the
 * families whose every clip is a voice (laugh stays one, with no word: a
 * laugh has a speaker too); VOICE_KEYS are the single clips with words in
 * a family whose other clips have none. Not a voice, from each clip's
 * source line (meme-sounds.md): ooh (a crowd off screen, with no speaker
 * to show: Director, 2026-10-29), win-2 (the GTA jingle), scared-2 (a
 * scream, no word), shotgun-1..3, boom, scratch, airhorn, trombone, sting,
 * ding (an instrument "correct"), alert, clang, bell, dundun, reveal (a
 * "shhh", then a sting), fail, horn, violin, buzzer, levelwin and
 * accomplished (made with synths), whistle (a whistled tune, and
 * whistle-2 an innocent whistle, no word), and the
 * cycle 2 effects slam, tada, tick, wind, whoosh, hit, uhoh-1 (a sting),
 * fall and fightbell, chomp (a mouth's bite, no word), crowdlaugh (an
 * audience off screen, as ooh), and gasp and scream (no word,
 * as scared-2), bonk-1 (a drum hit), yoshi (game sound effects, no
 * word), gameover-1 (an 8-bit tune), knock-1 and -2 (a door), tremolo-1
 * (strings), gulp-1 (a throat's gulp, no word), and the VS sounds
 * gong-1, sword-1 and punch-1 (a gong, a blade, a punch: no word), and
 * squeak-1 (a mouse's squeak made with the lip and teeth, no word: as
 * chomp-1, not a vocal one either), swanee-1 (a slide whistle) and
 * trumpetcry-1 (a trumpet), cheer (an audience off screen, as ooh) and
 * fanfare (brass). uhoh-3 is a voiced "uh oh" (a VOICE_KEY in the family of
 * uhoh-1's sting). Not known (no source line says, and agents cannot hear): scared-3 ("Shocked sound") and pointing
 * (a part of a Spider-Man theme song). nono ("Oh no no no no") is a voice: it was
 * missing here until 2026-12-19 (the HLRQ vet). The narrator also keeps off the
 * voices with no word: VOCAL_FAMILIES, VOCAL_KEYS below.
 */
export const VOICE_FAMILIES = [
  "seeya",
  "laugh",
  "bruh",
  "getout",
  "letsgo",
  "oof",
  "wow",
  "fuahhh",
  "ambulance",
  "eternity",
  "haha",
  "giggle",
  "evillaugh",
  "nooo",
  "nono",
  "phew",
];
export const VOICE_KEYS = ["win-1", "scared-1", "shotgun-4", "uhoh-3"];

/** Whether the sound `key` is a voice (VOICE_FAMILIES, VOICE_KEYS). */
export const isVoice = (key) =>
  VOICE_KEYS.includes(key) || VOICE_FAMILIES.includes(memeFamily(key));

/**
 * The sounds of a human voice with no words: a gasp, a scream, a shocked
 * cry. The narrator must not talk over them either (C103; Wall Game
 * Director, 2026-12-19: the HLRQ vet heard n4 start under nono-1, and
 * scared-3 and gasp-2 count). Not for the speaker rule (voice-no-speaker),
 * which stays with the sounds with words (isVoice).
 */
export const VOCAL_FAMILIES = ["gasp", "scream"];
export const VOCAL_KEYS = ["scared-2", "scared-3"];

/** Whether the sound `key` is a voice the narrator must not talk over. */
export const isNarrationClash = (key) =>
  isVoice(key) ||
  VOCAL_KEYS.includes(key) ||
  VOCAL_FAMILIES.includes(memeFamily(key));

/**
 * What a listener should weigh besides the sound: the clips that
 * meme-sounds.md rates as a high claim risk, and the WEAKER rows, whose page
 * does not say how the sound was made. The listening page and `crew.mjs
 * sounds` show these.
 * @type {Record<string, string>}
 */
export const MEME_SOURCE_NOTES = {
  "win-2": "high claim risk: a Rockstar Games music sting",
  "shotgun-1": "high claim risk: names Fortnite (Epic Games)",
  "shotgun-4": "high claim risk: probably the Fortnite blast",
  "laugh-1": "high claim risk: a clip of The Simpsons",
  "boom-2": "weaker source: the page does not say how it was made",
  "bruh-1": "weaker source: may copy the famous bruh clip",
  "bruh-2": "weaker source: the page does not say how it was made",
  "scratch-3": "weaker source: built from sounds the page does not name",
  "airhorn-1": "weaker source: the page does not say how it was made",
  "airhorn-2": "weaker source: the page does not say how it was made",
  "ooh-2": "weaker source: the page does not say how it was made",
  "ooh-3": "weaker source: the page does not say how it was made",
  "seeya-1": 'weaker source: the page says only "ending a phone call"',
  "alert-1": "high claim risk: Metal Gear Solid game audio (Konami)",
  "bell-1": "high claim risk: the Undertaker's WWE entrance theme",
  "bell-2":
    "high claim risk: the Undertaker's WWE entrance theme; bell-1's first 2.2 s",
  "eternity-1":
    "high claim risk: SpongeBob SquarePants (Nickelodeon), the narrator of a time card",
  "reveal-1": "high claim risk: Among Us game audio (Innersloth)",
  "wow-1": "high claim risk: a Konami game and anime voice",
  "wow-2": "high claim risk: a Konami game and anime voice",
  "fail-1": "high claim risk: a SpongeBob (Nickelodeon) music cue",
  "horn-1": "high claim risk: The Price Is Right losing horn (TV)",
  "pointing-1":
    "high claim risk: a Spider-Man theme song (Marvel); 12.4 s long",
  "pointing-2":
    "high claim risk: a Spider-Man theme song (Marvel); pointing-1's first 2.8 s, may end mid-word",
  "violin-1": "high claim risk: a TV drama theme, or a Team Fortress 2 sound",
  "boom-4": "medium claim risk: a Bluezone library effect (the real vine boom)",
  "nono-1":
    "medium claim risk: a voice from a recording of unknown origin (Nil's file, no credit in it)",
  "bruh-3": "medium claim risk: a creator's voice (the real bruh clip)",
  "dundun-1": "medium claim risk: may be the KPM library sting",
  "dundun-2": "medium claim risk: may be the KPM library sting",
  "getout-1": "medium claim risk: a GTA roleplay streamer, not Breaking Bad",
  "ambulance-1": "medium claim risk: a small company's 2018 ad",
  "clang-1": "low claim risk: no known owner",
  "yoshi-1":
    "high claim risk: Super Mario World game audio (Nintendo); Nil's own pick",
  "yoshi-2":
    "high claim risk: Super Mario World game audio (Nintendo); Nil's own pick",
  "yoshi-3":
    "high claim risk: Super Mario World game audio (Nintendo); Nil's own pick",
  "whistle-1":
    'low claim risk, unheard: a "Morricone-inspired" tune, so a claim if it quotes a film theme; a 3.5 s cut of a 42 s whistle, not used until Nil hears it',
  "whistle-2":
    "low claim risk: the uploader's own whistle, five notes with no tune we know (A6 G6 E6 C6 Bb5), no word, CC0",
  "gulp-1":
    "low claim risk: the uploader's own voice recording, a cartoon gulp with no word, CC0",
  "gong-1":
    "low claim risk: an uploader's gong made as a game frag sound, CC0; how it was made is not said",
  "sword-1":
    "low claim risk: the uploader's own machete recording, a sword drawn, CC0",
  "punch-1":
    "low claim risk: the uploader's own glove whip layered on a kick drum, CC0; the kick's source is not named",
  "squeak-1":
    "low claim risk: the uploader's own mouth sound, made to imitate a mouse, CC0",
  "swanee-1":
    "low claim risk: the uploader's own recording of a slide whistle, CC0",
  "trumpetcry-1": "low claim risk: the uploader's own muted trumpet, CC0",
  "knock-2":
    "low claim risk: the uploader's own recording, bangs on their apartment door, CC0",
  "violin-2":
    'low claim risk: "Hearts and Flowers" (published 1893), played for the uploader by their partner, CC0',
  "cheer-1": "low claim risk: a small crowd cheers, CC0",
  "fanfare-1":
    "low claim risk: a fanfare that the page says was made for theatre and film, CC0",
  "phew-1":
    'low claim risk, weaker source: a man\'s "Phew!" made for a training video, CC0; the page does not name the performer',
};

/**
 * Our own cuts of an upload: every row of a Made-from table in
 * meme-sounds.md that is made from a file (the test reads them, so a new
 * cut must come here). With how the upload sounds just past each cut's end
 * (ffmpeg volumedetect, measured 2026-11-05 and 2026-11-06). Where the
 * upload is not on the box (uhoh-1, fightbell-1, tada-1, tick-1, wind-1,
 * whoosh-1, chomp-1, whistle-1), the cut itself is measured just before its
 * fade, and the notes in meme-sounds.md say what the upload does next. A
 * cut that stops inside a word cuts it off:
 *
 *   silence   the upload is quiet just past the cut's end
 *   file-end  the cut ends where the upload ends
 *   fade      the upload goes on loud; the cut fades out over it, and only
 *             a sound in KNOWN_FADE_OUTS may
 */
export const OUR_CUTS = {
  "knock-1": { end: "silence", measured: "-50 dB past 0.81 s" },
  "knock-2": {
    end: "silence",
    measured:
      "the dip between two bangs: -31 dB for 20 ms past 1.14 s, then a fifth",
  },
  "violin-2": {
    end: "silence",
    measured: "the dip between two phrases: -35 dB for 50 ms past 5.38 s",
  },
  "cheer-1": {
    end: "file-end",
    measured: "the upload ends at 5.02 s, 0.02 s past the cut",
  },
  "fanfare-1": {
    end: "fade",
    measured:
      "the last chord's ring: -26 dB past 5.36 s, 18 dB under the chord, a 0.16 s fade",
  },
  "nono-1": {
    end: "silence",
    measured: "the dip between words: -36 dB for 50 ms past 7.13 s",
  },
  "scream-1": { end: "silence", measured: "-48 dB past 2.22 s" },
  "scream-2": {
    end: "fade",
    measured: "one long scream to 6.3 s: -10 dB past 1.70 s, a 0.3 s fade",
  },
  "gasp-2": { end: "file-end", measured: "the upload ends at 1.02 s" },
  "sword-1": {
    end: "file-end",
    measured: "the upload ends at 3.08 s, in a noise floor at -70 to -90 dB",
  },
  "gameover-1": {
    end: "silence",
    measured: "-43 dB at 1.98 s, digital silence from 2.02 s to the end",
  },
  "crowdlaugh-2": { end: "silence", measured: "-43 dB past 10.75 s" },
  "uhoh-1": { end: "silence", measured: "the cut is at -46 dB by 2.4 s" },
  "fightbell-1": {
    end: "silence",
    measured: "the ring is at -39 dB as the fade starts, 21 dB under the hit",
  },
  "pointing-2": {
    end: "fade",
    measured: "sung music: -14 dB past 2.8 s, a 0.25 s fade",
  },
  "eternity-1": {
    end: "silence",
    measured: 'the edit\'s silence after "later": -82 dB at 200.55-200.59 s',
  },
  "bell-2": {
    end: "fade",
    measured: "the bell's decay: -23 dB past 2.2 s, a 0.8 s fade",
  },
  "whistle-1": {
    end: "fade",
    measured: "a 42 s whistle: the cut is at -40 dB before its 0.8 s fade",
  },
  "tada-1": {
    end: "silence",
    measured: "the cut is at -43 dB before its fade",
  },
  "tick-1": {
    end: "fade",
    measured: "even ticking: the cut is at -23 dB before its 0.3 s fade",
  },
  "wind-1": {
    end: "fade",
    measured: "one gust: the cut is at -39 dB before its 0.8 s fade",
  },
  "whoosh-1": {
    end: "fade",
    measured: "the cut is at -27 dB before its 40 ms fade",
  },
  "chomp-1": { end: "silence", measured: "the cut ends at -50 dB" },
  "haha-1": { end: "silence", measured: "-91 dB past 0.62 s" },
  "giggle-1": { end: "silence", measured: "-51 dB past 7.32 s" },
  "evillaugh-2": {
    end: "file-end",
    measured: "the upload ends at 2.33 s, 0.03 s past the cut",
  },
  "uhoh-3": { end: "silence", measured: "-50 dB past 0.58 s" },
  "nooo-1": { end: "silence", measured: "-62 dB past 1.12 s" },
  "phew-1": { end: "silence", measured: "-55 dB past 2.36 s" },
  "squeak-1": {
    end: "silence",
    measured: "under -80 dB for 0.1 s past 0.56 s",
  },
  "swanee-1": {
    end: "file-end",
    measured: "the upload ends at 1.23 s, 0.03 s past the cut",
  },
  "trumpetcry-1": { end: "silence", measured: "-72 dB past 3.70 s" },
};

/**
 * The cuts that may end in a fade over sound, each with why. A voice is
 * never cut mid-word: scream-2 is a scream with no word (Wall Game
 * Director, 2026-11-05: "a scream that fades is no cut word"); pointing-2
 * is not used until Nil hears it (meme-sounds.md); the rest have no voice.
 */
export const KNOWN_FADE_OUTS = {
  "scream-2": "a scream with no word (Wall Game Director, 2026-11-05)",
  "pointing-2": "not used until Nil hears it",
  "bell-2": "a bell's decay, no voice (Wall Game Director, 2026-10-28)",
  "whistle-1": "a whistled tune, no voice; not used until Nil hears it",
  "tick-1": "a clock's ticking, no voice",
  "wind-1": "a gust of wind, no voice",
  "whoosh-1": "a whoosh, no voice",
  "fanfare-1": "the ring of a last brass chord, no voice",
};

/**
 * The silence at the start of each clip, in seconds: how long the file stays
 * under -45 dB before its first sound. Measured 2026-11-19 on the 4090 kit
 * with ffmpeg silencedetect=n=-45dB:d=0.05, so a clip that is not here
 * starts within 50 ms. The finish slot starts this much early, so its first
 * note lands on the impact (board task 5bb4d518: trombone-1's 0.23 s added
 * to the quiet before a finish at the bar). The event sounds keep their
 * place: the director times them by the strips, lead-in included.
 */
export const LEAD_INS = {
  "airhorn-2": 0.24,
  "airhorn-3": 0.34,
  "alert-1": 0.26,
  "ambulance-1": 0.3,
  "bell-1": 0.16,
  "bell-2": 0.16,
  "boom-4": 0.08,
  "clang-1": 0.17,
  "ding-1": 0.08,
  "dundun-1": 0.06,
  "fuahhh-1": 0.12,
  "fuahhh-3": 0.1,
  "getout-1": 0.07,
  "horn-1": 0.49,
  "laugh-1": 0.27,
  "laugh-2": 0.26,
  "laugh-3": 0.28,
  "letsgo-1": 0.35,
  "ooh-2": 0.38,
  "ooh-3": 0.06,
  "phew-1": 0.07,
  "pointing-1": 0.13,
  "pointing-2": 0.13,
  "reveal-1": 0.2,
  "scared-1": 0.07,
  "scared-2": 0.23,
  "scared-3": 0.09,
  "scratch-3": 0.07,
  "shotgun-3": 0.17,
  "shotgun-4": 0.06,
  "sting-1": 0.16,
  "trombone-1": 0.23,
  "trombone-3": 0.12,
  "win-1": 0.07,
  "win-2": 0.25,
  "whistle-2": 0.11,
  "wind-1": 0.09,
  "wow-1": 0.18,
  "wow-2": 0.16,
};

/** Clip `key`'s silent lead-in in seconds (LEAD_INS), or 0. @type {(key: string) => number} */
export const leadInOf = (key) => LEAD_INS[key] ?? 0;

/**
 * The hits of a sound that a picture moves on, in seconds from the clip's
 * first sample: each hit's onset, its first 1 ms over -20 dBFS (measured
 * 2026-11-23 and 2026-12-27 on the mono mix at 48 kHz). A knock event's cat
 * taps the wall on each one (edl.mjs `knock`), so the picture keeps time
 * with the sound it plays. Every knock sound has its hits here
 * (meme-sounds.test).
 */
export const SOUND_HITS = {
  "knock-1": [0.009, 0.206, 0.404],
  "knock-2": [0.027, 0.245, 0.491, 0.715],
};

/** "boom-2" -> "boom". @type {(key: string) => string} */
export const memeFamily = (key) => key.replace(/-\d+$/, "");

/**
 * The pairs that count as one sound across videos (SCRIPT.md, "Sounds vary
 * ACROSS videos"): one crowd gasp, or one joke. Pairs, not groups: a
 * trombone is a fresh choice for another trombone, but trumpetcry-1 is not.
 */
export const ONE_SOUND_PAIRS = [
  ["ooh-1", "ooh-3"],
  ["trumpetcry-1", "trombone-1"],
  ["trumpetcry-1", "trombone-2"],
  ["trumpetcry-1", "trombone-3"],
  ["violin-1", "violin-2"],
  ["knock-1", "knock-2"],
  ["yoshi-1", "yoshi-2"],
  ["yoshi-1", "yoshi-3"],
  ["yoshi-2", "yoshi-3"],
];
/** The other sounds that count as the same one as `key`. */
export const oneSoundWith = (key) =>
  ONE_SOUND_PAIRS.filter((pair) => pair.includes(key)).map(([a, b]) =>
    a === key ? b : a,
  );

/** Where every meme sound sits on its own, before the mix. */
export const MEME_TARGET_LUFS = -21;
export const MEME_TRUE_PEAK_CEILING = -10;

/**
 * Sounds Nil heard as too loud at their derived level, in dB under it, by
 * key. Nil, 2026-11-28, on the Kqbe video: getout-1 and the wheezing laugh
 * laugh-2 "can be a bit too loud to the point where it's annoying rather
 * than funny", "lower ... by like 15%": 1.5 dB (15% less amplitude).
 * A trim is by ear and is the only gain set by hand.
 * Nil, 2026-12-21 (C106), on 4Q5C: '"get out" was a bit too loud' again
 * at -1.5. Measured that day (ebur128, at the video's gain): its whole clip
 * was -22.9 LUFS integrated, over the median of the 30 voice memes
 * (isVoice: -23.6 LUFS); at -3.0 it is -24.4 LUFS, a little under them.
 * @type {Partial<Record<keyof typeof MEME_SOUNDS, number>>}
 */
export const MEME_TRIMS_DB = {
  "getout-1": -3.0,
  "laugh-2": -1.5,
};

/** Clip `key`'s trim in dB (MEME_TRIMS_DB), or 0. @type {(key: string) => number} */
export const memeTrimDb = (key) =>
  MEME_TRIMS_DB[/** @type {keyof typeof MEME_SOUNDS} */ (key)] ?? 0;

/**
 * The linear gain that brings clip `key` to the target, within the ceiling,
 * then its trim (MEME_TRIMS_DB).
 */
export const memeGain = (key) =>
  levelGain(MEME_SOUNDS[key]) * 10 ** (memeTrimDb(key) / 20);

/**
 * Where a voice meme (isVoice) sits in a narrated video: under the narrator
 * (Nil, 2026-12-21, C106: '"get out" was a bit too loud' in 4Q5C and "the
 * laugh effect is too loud" in HLRQ, both narrated). Measured that day
 * (ebur128): the narrator's 25 lines, at NARRATION_GAIN_DB, have their
 * loudest 400 ms at -24.8 LUFS (median; -27.9 to -22.9), and a voice meme
 * at memeGain has its at MEME_TARGET_LUFS (-21) or a trim under it, so the
 * memes were about 4 dB over the voice. In a narrated video a voice meme
 * plays at most here, 1.2 dB under the narrator's median.
 */
export const NARRATED_VOICE_LUFS = -26;

/**
 * The linear gain of clip `key` in a video: memeGain, and in a narrated
 * video a voice meme no louder than NARRATED_VOICE_LUFS.
 * @type {(key: keyof typeof MEME_SOUNDS, video: { narrated: boolean }) => number}
 */
export const memeGainIn = (key, { narrated }) => {
  const over =
    narrated && isVoice(key) ? memeLevel(key) - NARRATED_VOICE_LUFS : 0;
  return memeGain(key) * 10 ** (-Math.max(0, over) / 20);
};

/**
 * The gain that brings a sound of this loudest 400 ms and true peak to
 * MEME_TARGET_LUFS, or lower where its true peak would pass
 * MEME_TRUE_PEAK_CEILING: a meme sound's (memeGain), and an overlay clip's
 * own sound (overlay-clips.mjs), measured the same way.
 * @param {{ lufs: number, truePeak: number }} level
 */
export const levelGain = ({ lufs, truePeak }) => {
  const db = Math.min(
    MEME_TARGET_LUFS - lufs,
    MEME_TRUE_PEAK_CEILING - truePeak,
  );
  return 10 ** (db / 20);
};

/**
 * The clip's loudest 400 ms after memeGain, in LUFS: what a video plays. The
 * renderer takes a further 3 dB off the scared events and the VS card.
 * @type {(key: keyof typeof MEME_SOUNDS) => number}
 */
export const memeLevel = (key) =>
  MEME_SOUNDS[key].lufs + 20 * Math.log10(memeGain(key));
