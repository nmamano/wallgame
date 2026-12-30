# Meme sound candidates for the daily game video

Board task e8d26610, step 2. The daily look plays a meme sound over the VS
names (`vsMeme`), on each swing move (`swing`), on the impact of the ending
(`finish`), and in the close-call beat: as the mouse is scared (`scared`) and
as it laughs after the save (`laugh`).
The director names each cue by its key in the EDL (`edl.mjs`); every
candidate is a key in `MEME_SOUNDS` in `meme-sounds.mjs`. The VS and
finish sounds are one line each in `SOUNDS` in `render-game-video.mjs`.

The clips are not in this repository. They are other people's uploads, kept
in the gitignored `assets/meme-sounds/<key>.mp3` on the render boxes.
`sync-render-kit.sh` copies them to the 4090.

The first five families were all found 2026-10-26 on myinstants.com, the one site that shows play counts.
Views are the counts on that site on that day.

| Key       | What it is                                          | Length | Views     | Source page                                                             |
| --------- | --------------------------------------------------- | ------ | --------- | ----------------------------------------------------------------------- |
| fuahhh-1  | "Fahhh", the standard upload                        | 2.3 s  | 2,609,957 | https://www.myinstants.com/en/instant/fahhh-42300/                      |
| fuahhh-2  | "FAHHHHH", a longer yell                            | 1.7 s  | 344,051   | https://www.myinstants.com/en/instant/fahhhhh-89304/                    |
| fuahhh-3  | "ACTUALLY GOOD FAHHHH sfx", 320 kbps                | 2.3 s  | 52,583    | https://www.myinstants.com/en/instant/actually-good-fahhhh-sfx-34105/   |
| shotgun-1 | Fortnite pump shotgun blast, boosted until it clips | 3.5 s  | 474,860   | https://www.myinstants.com/en/instant/pump-shotgun-fortnite-loud-10601/ |
| shotgun-2 | "GunShottttt", one clean blast                      | 1.3 s  | 668,356   | https://www.myinstants.com/en/instant/gunshottttt-97863/                |
| shotgun-3 | Shotgun pump "cha-chk" only, no blast               | 1.1 s  | 72,606    | https://www.myinstants.com/en/instant/shotgun-reload-23461/             |
| shotgun-4 | "fahhh" and a pump shotgun in one clip              | 2.1 s  | 170,995   | https://www.myinstants.com/en/instant/fahhh-pump-sound-49422/           |
| win-1     | "Emotional damage" (Steven He)                      | 3.4 s  | 1,497,445 | https://www.myinstants.com/en/instant/emotional-damage-meme-74555/      |
| win-2     | GTA San Andreas "mission passed"                    | 7.5 s  | 290,252   | https://www.myinstants.com/en/instant/gta-sa-mission-passed/            |
| scared-1  | "Oh Noh Cartoon", a cartoon "oh no"                 | 1.7 s  | 90,581    | https://www.myinstants.com/en/instant/oh-noh-cartoon-75602/             |
| scared-2  | "Man screaming aaaah", a stock scream               | 2.1 s  | 165,650   | https://www.myinstants.com/en/instant/man-screaming-aaaah-32768/        |
| scared-3  | "Shocked sound"                                     | 1.5 s  | 1,738,965 | https://www.myinstants.com/en/instant/shocked-sound-37548/              |
| laugh-1   | The Simpsons, Nelson's "HA-HA!"                     | 1.9 s  | 355,945   | https://www.myinstants.com/en/instant/the-simpsons-nelsons-ha-ha/       |
| laugh-2   | "cat laugh meme 1", a wheezing cat laugh            | 3.6 s  | 1,502,670 | https://www.myinstants.com/en/instant/cat-laugh-meme-1-15761/           |
| laugh-3   | "Chipmunk Laugh"                                    | 2.6 s  | 463,141   | https://www.myinstants.com/en/instant/chipmunk-laugh-62540/             |

## Original sound effects (families boom to ooh)

Task e8d26610, 2026-10-26 (Nil: "more meme effects and sounds and animations,
to be used contextually by the director"). Ten families, 27 clips. Nil keeps
or drops each one by ear on the game-video app's `/daily/sounds` page. The
moment that each family is for is in `MEME_FAMILIES` in `meme-sounds.mjs`.

WHY THESE ARE SAFE FOR CONTENT ID. Content ID matches a video against
reference files that rights owners submit: songs, records, films and TV. So
the clips here are sound effects, not cuts from a film, TV show, song or
commercial record. Each one is on freesound.org under Creative Commons 0
(public domain: no credit needed, no claim kept). For 19 of the 27, the page
says how the uploader recorded or made the sound; the table gives that
reason. The 8 rows marked WEAKER have a CC0 licence but no page text that
says how the sound was made; prefer another candidate of the same family. The
listening page and `crew.mjs sounds` show these notes from
`MEME_SOURCE_NOTES` in `meme-sounds.mjs`.

Refused on the way: every candidate whose page named a film, a TV show or a
game (a Batman stab, a "Mission Impossible" recreation, a Roblox clip), a
digitized vintage film library (craigsmith's R07 series), and a scratch built
from another upload that is now missing. One exception: `oof-1` names a game
because it is an homage to the Roblox "oof" (first made for Interplay's
Messiah). It is not that clip: the uploader recorded it in their own voice
(the page names the microphone), so Content ID has no matching fingerprint. The task asked for a "dun-dun-dun"
for the trap: no CC0 three-note clip was found whose page shows it is
original, so the `sting` family has one-hit stings instead.

The files are Freesound's "HQ preview" mp3 (128 kbps); the original download
needs a login. Downloads are the counts on freesound.org on 2026-10-26. The
level of each clip is in `meme-sounds.mjs`, measured the same day.

| Key        | Freesound title             | Length | Downloads | Uploader              | Why it is safe                                                                                                             | Source page                                                       |
| ---------- | --------------------------- | ------ | --------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| boom-1     | Drama Boom 02               | 3.7 s  | 589       | modusmogulus          | Recorded by the uploader: a drawer hit with a glove on a stick                                                             | https://freesound.org/people/modusmogulus/sounds/802074/          |
| boom-2     | JM_FX_Boom 01a              | 4.8 s  | 5,079     | Julien_Matthey        | WEAKER: the page says only "Boom Hit with some reverb and atmospheric effect"                                              | https://freesound.org/people/Julien_Matthey/sounds/201571/        |
| boom-3     | Boom_C_06                   | 1.6 s  | 1,056     | cabled_mess           | Generated by the uploader with the ChipTone tool                                                                           | https://freesound.org/people/cabled_mess/sounds/350977/           |
| oof-1      | Oof (original)              | 0.3 s  | 2,028     | unfa                  | The uploader's own voice (Behringer B-1); an homage, not the Roblox clip                                                   | https://freesound.org/people/unfa/sounds/719053/                  |
| oof-2      | HomemadeOof.wav             | 0.5 s  | 3,037     | LucyTheDev            | The uploader's own voice                                                                                                   | https://freesound.org/people/LucyTheDev/sounds/438912/            |
| bruh-1     | Bruh Sound Effect #1        | 0.8 s  | 2,532     | Autellaem             | WEAKER: the page says only "Bruh sound effect by Autellaem" and has the tag "meme", so it may be a copy of the famous clip | https://freesound.org/people/Autellaem/sounds/534387/             |
| bruh-2     | bruh.m4a                    | 1.4 s  | 755       | ivar.nohre            | WEAKER: the page says only "bruh"                                                                                          | https://freesound.org/people/ivar.nohre/sounds/506582/            |
| scratch-1  | record_scratch.wav          | 0.5 s  | 19,342    | ludvique              | Recorded by the uploader: a cartridge pressed on a vinyl record                                                            | https://freesound.org/people/ludvique/sounds/71853/               |
| scratch-2  | Record Scratch #6           | 1.9 s  | 4,961     | musicvision31         | A needle on a vinyl record; no music under it                                                                              | https://freesound.org/people/musicvision31/sounds/431779/         |
| scratch-3  | Vinyl Scratch.wav           | 0.6 s  | 2,814     | Espinho123            | WEAKER: "made from 3 composite sounds", which are not named                                                                | https://freesound.org/people/Espinho123/sounds/647583/            |
| airhorn-1  | Airhorn                     | 1.7 s  | 17,790    | jacksonacademyashmore | WEAKER: "made in audacity", source not named; 64 kbps                                                                      | https://freesound.org/people/jacksonacademyashmore/sounds/414208/ |
| airhorn-2  | airhorn-short.wav           | 5.1 s  | 11,836    | guitarguy1985         | WEAKER: the page says only "Quick air horn with echo"                                                                      | https://freesound.org/people/guitarguy1985/sounds/68999/          |
| airhorn-3  | Industrial Air Horn         | 2.6 s  | 8,905     | mcpable               | A field recording: an air horn on an oil rig in Alberta                                                                    | https://freesound.org/people/mcpable/sounds/131930/               |
| letsgo-1   | Let's Go (male)             | 1.5 s  | 1,847     | dastudiospr           | The page says "Male voice says: Let's Go!" and names the speaker and the place (Daniel Alvarez, Ponce, Puerto Rico)        | https://freesound.org/people/dastudiospr/sounds/529817/           |
| letsgo-2   | lets go.wav                 | 1.2 s  | 2,175     | ashjenx               | The uploader's own voice ("me saying lets go")                                                                             | https://freesound.org/people/ashjenx/sounds/132685/               |
| trombone-1 | wah wah sad trombone.wav    | 5.3 s  | 22,895    | kirbydx               | The uploader plays the stock wah-wah figure on a trombone (Zoom H2next)                                                    | https://freesound.org/people/kirbydx/sounds/175409/               |
| trombone-2 | horn_fail_wahwah_1.wav      | 4.3 s  | 6,017     | TaranP                | The uploader plays a French horn (Zoom H4n); three notes                                                                   | https://freesound.org/people/TaranP/sounds/362206/                |
| trombone-3 | Fail.mp3                    | 2.2 s  | 11,931    | LittleRainySeasons    | Made by the uploader in 3ML Piano Editor for an animation                                                                  | https://freesound.org/people/LittleRainySeasons/sounds/335906/    |
| sting-1    | Shock Stab 12               | 3.7 s  | 781       | nomiqbomi             | An orchestral stab the uploader made (pack made in Logic Pro X)                                                            | https://freesound.org/people/nomiqbomi/sounds/578382/             |
| sting-2    | Dissonant Piano Stinger.mp3 | 3.5 s  | 1,367     | XfiXy8                | Recorded by the uploader: an out-of-tune piano, SM58                                                                       | https://freesound.org/people/XfiXy8/sounds/467289/                |
| sting-3    | Piano Cord.wav              | 1.8 s  | 1,642     | ecfike                | The uploader plays one minor piano chord                                                                                   | https://freesound.org/people/ecfike/sounds/183500/                |
| ding-1     | Correct.mp3                 | 1.1 s  | 34,079    | LittleRainySeasons    | Made by the uploader in 3ML Piano Editor                                                                                   | https://freesound.org/people/LittleRainySeasons/sounds/335908/    |
| ding-2     | correct                     | 0.4 s  | 13,705    | ertfelda              | The uploader plays a Yamaha PSS-270 keyboard                                                                               | https://freesound.org/people/ertfelda/sounds/243701/              |
| ding-3     | Correct Bell                | 1.6 s  | 2,824     | Fupicat               | Made by the uploader with BeepBox                                                                                          | https://freesound.org/people/Fupicat/sounds/538147/               |
| ooh-1      | Crowd gasp.wav              | 1.6 s  | 2,961     | RadioCounseling       | 14 voices, all the uploader's own                                                                                          | https://freesound.org/people/RadioCounseling/sounds/635110/       |
| ooh-2      | crowd `oh - - disappointed  | 5.0 s  | 1,928     | mrrap4food            | WEAKER: the page says only "crowd disappointed"                                                                            | https://freesound.org/people/mrrap4food/sounds/619007/            |
| ooh-3      | Gasp.wav                    | 1.5 s  | 12,933    | Dvideoguy             | WEAKER: the page says only "crowd gasping"                                                                                 | https://freesound.org/people/Dvideoguy/sounds/207779/             |

## Get-away voices (family seeya)

Wall Game Director, 2026-10-26, after Nil's review of ask ac64cf6d: "how
about some meme audio at that point, like, 'see ya' or smth?", for the
moment the prey gets away. The rules are the same as for the families above:
CC0 on freesound.org, a voice or an effect and not a cut from a film, TV
show, song or record, and the page says how the sound was made. The files
are Freesound's "HQ preview" mp3. Nil keeps or drops each one on
`/daily/sounds`.

| Key     | Freesound title                       | Length | Downloads | Uploader  | Why it is safe                                                                                    | Source page                                           |
| ------- | ------------------------------------- | ------ | --------- | --------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| seeya-1 | see ya bye.sesxfinal_mixdown.mp3final | 2.6 s  | 143       | 12062482p | WEAKER: the page says only "ending a phone call"; a voice says "see ya, bye"                      | https://freesound.org/people/12062482p/sounds/502456/ |
| seeya-2 | bye#1                                 | 1.0 s  | 0         | Ayetherah | The uploader's own voice for a voice pack (Shure SM58, M-Audio M-Track Duo)                       | https://freesound.org/people/Ayetherah/sounds/865466/ |
| seeya-3 | mmbye.wav                             | 0.9 s  | 1,061     | Reitanna  | The uploader's own voice: a sarcastic "mmbye"; her profile names the microphones she records with | https://freesound.org/people/Reitanna/sounds/343893/  |

Refused: a "whoosh away" (three CC0 candidates): each page says only "made
in audacity" or "a remix of a remix", so none says where its sound came
from.

## Famous meme bites (families alert to ambulance, and boom-4, bruh-3)

Wall Game Director, 2026-10-28, from its research for the model video
("UFC 333 in 6 Minutes"): the famous bites that meme editors use, one
moment each (`MEME_FAMILIES`). Unlike the families above, these are the
real meme clips, not CC0 sound-alikes, so most have an owner. Each is the
most-played upload on myinstants.com (views on 2026-10-28), or a cleaner
second upload. The files are those uploads; reveal-1 and violin-1 are
copied without their extra stream (cover art in reveal-1, an empty one in
violin-1), with the same audio bytes.
`boom-4` is the real vine boom and `bruh-3` the real bruh clip, next to the
CC0 sound-alikes of those families.

The app refuses a high claim risk sound in a list unless the director names
it in `claimRiskOk` (routes.mjs). None of the High ones goes in a video
without Nil's OK. A Medium or Low rating is not a promise: any upload can be
claimed.

| Key         | What it is                                                 | Length | Views      | Source page                                                                   | Origin                                                                                                                                                                                                                    | Claim risk                                           |
| ----------- | ---------------------------------------------------------- | ------ | ---------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| boom-4      | Vine Boom: one deep bass "boom" hit.                       | 1.3 s  | 11,789,848 | https://www.myinstants.com/en/instant/vine-boom-sound-70972/                  | Bluezone Corporation sound library, 2012 ("Cinematic Session", file Bluezone-Cimpact-sound-001). King Bach made it popular on Vine.                                                                                       | Medium (commercial library effect; Bluezone owns it) |
| alert-1     | Metal Gear Solid alert "!" sting.                          | 1.6 s  | 1,406,327  | https://www.myinstants.com/en/instant/metal-gear-solid-alert/                 | Metal Gear Solid game series, Konami.                                                                                                                                                                                     | High (Konami game audio)                             |
| clang-1     | Metal pipe falls and clangs on the floor.                  | 2.8 s  | 1,982,630  | https://www.myinstants.com/en/instant/metal-pipe-clang-80894/                 | YouTuber Jixaw used it first, 17 Sep 2020 (Know Your Meme). The source of the audio is not known. Some people say it is a Battlefield 4 asset. Nobody confirmed this.                                                     | Low (no known owner; game claim unconfirmed)         |
| bell-1      | Undertaker bell: one deep gong hit.                        | 4.2 s  | 938,728    | https://www.myinstants.com/en/instant/the-undertaker-bell-30938/              | The Undertaker entrance theme, WWE (music by Jim Johnston).                                                                                                                                                               | High (WWE entrance music, WWE claims actively)       |
| dundun-1    | "Dun dun dunnn" dramatic brass sting.                      | 5.1 s  | 1,645,106  | https://www.myinstants.com/en/instant/dun-dun-dunnnnnnnn-68584/               | Old stock sting. The meme version is usually "Shock Horror (a)" by Dick Walter, KPM music library, 1983. We did not confirm that this file is that cue.                                                                   | Medium (possibly KPM library cue; unconfirmed)       |
| dundun-2    | Shorter "dun dun duuun" sting.                             | 2.4 s  | 60,727     | https://www.myinstants.com/en/instant/dun-dun-duuun/                          | Same as dundun-1. Not confirmed.                                                                                                                                                                                          | Medium (possibly KPM library cue; unconfirmed)       |
| reveal-1    | Among Us role reveal ("shhh", then the reveal sting).      | 4.6 s  | 3,403,235  | https://www.myinstants.com/en/instant/among-us-role-reveal-sound-34956/       | Among Us game (Innersloth, 2018). The sound plays at the start of a round.                                                                                                                                                | High (Innersloth game audio)                         |
| wow-1       | Anime "Wow!" female voice, with echo and sparkle effects.  | 4.2 s  | 4,625,201  | https://www.myinstants.com/en/instant/anime-wow/                              | Konami arcade game Parodius Da! (1990). The echo version is from the Fairy Tail OVA 3 "Memory Days" (2012) (Know Your Meme).                                                                                              | High (Konami game and anime audio)                   |
| wow-2       | Anime "Wow!" voice only, with no background.               | 1.5 s  | 24,417     | https://www.myinstants.com/en/instant/anime-wow-no-background/                | Same as wow-1.                                                                                                                                                                                                            | High (Konami game and anime audio)                   |
| bruh-3      | A man says "Bruh."                                         | 0.9 s  | 5,797,106  | https://www.myinstants.com/en/instant/bruh/                                   | Voice of Viner Headgraphix, in a Vine by CallHimBzar, 1 May 2014 ("Bruh Sound Effect #2", Know Your Meme).                                                                                                                | Medium (voice clip of a known creator)               |
| fail-1      | SpongeBob "fail" / disappointed lap-steel sting.           | 3.4 s  | 2,871,115  | https://www.myinstants.com/en/instant/spongebob-fail-11236/                   | SpongeBob SquarePants (Nickelodeon). The cue is usually called "Steel Sting". It is possibly a production-library cue. Not confirmed.                                                                                     | High (Nickelodeon TV show music cue)                 |
| horn-1      | The Price Is Right losing horn ("wah wah wah wahhh").      | 5.1 s  | 505,792    | https://www.myinstants.com/en/instant/the-price-is-right-losing-horn/         | The Price Is Right (CBS / Fremantle) game show. Cue "The Lose" by Edd Kalehoff.                                                                                                                                           | High (TV game show music cue)                        |
| getout-1    | A man screams "GET OUT!"                                   | 1.0 s  | 3,040,298  | https://www.myinstants.com/en/instant/tuco-get-out-30566/                     | NOT from Breaking Bad. Know Your Meme: the voice only sounds like Tuco. It is an unknown streamer in a GTA 5 roleplay server (Paradise State RP). First known post 10 May 2023.                                           | Medium (unknown streamer's clip; not AMC audio)      |
| pointing-1  | Spider-Man meme song (a short part of a Spider-Man theme). | 12.4 s | 1,966,609  | https://www.myinstants.com/en/instant/spiderman-meme-song-37638/              | Most likely the 1967 Spider-Man TV theme (Bob Harris and Paul Francis Webster). The pointing image is from the 1967 episode "Double Identity". We did not confirm which recording this file uses.                         | High (Marvel / Disney theme song)                    |
| violin-1    | Sad violin phrase ("the meme one").                        | 4.6 s  | 3,423,188  | https://www.myinstants.com/en/instant/sad-violin-the-meme-one/                | Know Your Meme: "Sad Violin" is "Sad Romance" by Ji Pyeong-keyon, from the 2003 Korean TV drama "Over the Green Fields". The file name is "tf_nemesis.mp3". This can mean a Team Fortress 2 (Valve) asset. Not confirmed. | High (TV drama soundtrack or game audio)             |
| ambulance-1 | "Call an ambulance! ... But not for me."                   | 5.0 s  | 15,287     | https://www.myinstants.com/en/instant/call-an-ambulance-but-not-for-me-55557/ | 2018 ad for Silver Series Self-Defense (a Las Vegas class for people 65 and older). Facebook page "Las Vegas Gunfights" posted it on 30 Aug 2018 (Know Your Meme).                                                        | Medium (ad of a small company)                       |

Nil rated the 16 clips by ear on the numbered reel `sound-reel-3.mp4`
(through the Wall Game Director's ask 26bdf770, 2026-10-28): "all the sound
reel are good". He keeps all 16, so each is "ok" on `/daily/sounds` (a sound
with no choice). His keep does not change the claim risk: a High one still
needs `claimRiskOk` in its list.

### Short cuts (bell-2, pointing-2)

pointing-1 is 12.4 s and bell-1 is 4.2 s, too long for a video of about
27 s, and an edit list cannot shorten a sound. Wall Game Director,
2026-10-28: cut a short one of each. The cuts are ours, made from the same
upload, so they keep their source's claim risk (High). The cut points come
from the clip's loudness per 100 ms, not from listening:

- bell-2 keeps the hit and the start of its natural decay, about 10 dB
  under the hit at 2.2 s, then a fade. Wall Game Director, 2026-10-28: OK
  to use.
- pointing-2 is NOT a clean cut. pointing-1 has no gap between words:
  nowhere in its first 8 s is it under -30 dB for 0.1 s (measured
  2026-10-28; its quietest 100 ms after the start, at 4.18 s, peaks at
  -23.5 dB). At 2.5 to 2.8 s it is -15 to -14 dB, so pointing-2 is a
  0.25 s fade over sung music and may cut a word. Wall Game Director,
  2026-10-28: not used until Nil hears it.

| Key        | Made from  | Length | Command (ffmpeg, from `assets/meme-sounds`)                                                                |
| ---------- | ---------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| pointing-2 | pointing-1 | 2.8 s  | `-i pointing-1.mp3 -af "atrim=0:2.8,afade=t=out:st=2.55:d=0.25" -c:a libmp3lame -b:a 128k -ar 44100 -ac 2` |
| bell-2     | bell-1     | 2.2 s  | `-i bell-1.mp3 -af "atrim=0:2.2,afade=t=out:st=1.4:d=0.8" -c:a libmp3lame -b:a 128k -ar 44100 -ac 2`       |

Findings that change the research file: the "GET OUT" voice is not from
Breaking Bad (Know Your Meme: a GTA 5 roleplay streamer who sounds like
Tuco, 2023); the vine boom comes from a commercial sound library (Bluezone,
2012); the metal pipe has no known owner.

## Meme list, cycle 1 (buzzer, levelwin, accomplished, whistle)

Director Rewriter, 2026-10-30 (improvement loop step 2): eight sounds for
the moments of the director's meme list. The rules are those of the
families above: CC0 on freesound.org, and the page says how the sound was
made; a myinstants bite needs a known origin. Four passed and four were
refused (below). None is a voice. The files are Freesound's "HQ preview"
mp3 (128 kbps), fetched 2026-10-30; the levels in `meme-sounds.mjs` were
measured the same day.

| Key            | Freesound title          | Length | Uploader                | Why it is safe                                                                     | Claim risk     | Source page                                                         |
| -------------- | ------------------------ | ------ | ----------------------- | ---------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------- |
| buzzer-1       | Wrong Buzzer             | 0.5 s  | KevinVG207              | "Generated in Audacity" by the uploader                                            | Low            | https://freesound.org/people/KevinVG207/sounds/331912/              |
| levelwin-1     | Level win.wav            | 3.5 s  | Tuudurt                 | Made by the uploader with Reason 4.0 and an M-Audio MIDI controller, Estonia, 2014 | Low            | https://freesound.org/people/Tuudurt/sounds/258142/                 |
| accomplished-1 | Retro "Accomplished" SFX | 0.4 s  | suntemple               | Made by the uploader for their own game, Element Puzzle                            | Low            | https://freesound.org/people/suntemple/sounds/253177/               |
| whistle-1      | THE WHISTLE.wav          | 3.5 s  | beautifuldaymonster1968 | Whistled by the uploader, "for a TV series titled After Sundown"; a cut, see below | Low; see below | https://freesound.org/people/beautifuldaymonster1968/sounds/699254/ |

whistle-1 is a cut of the 42 s upload. The cut point comes from the
upload's level per 100 ms, not from listening: the first phrase is about
-28 to -36 dB from 0 to 2.5 s, and from 3.1 to 3.7 s only its reverb
remains (-47 to -52 dB), about 20 dB under the phrase. The cut ends there,
at 3.5 s, after a 0.8 s fade. It is not used until Nil hears it. Two
points for his ear: the page calls the tune "Morricone-inspired", so a
music publisher could claim it if it quotes a film theme (for example
"The Good, the Bad and the Ugly"); and no TV series "After Sundown" was
found on 2026-10-30 (only a 2023 Thai film and a 2006 US film, which are
other works), so no released soundtrack of it was found.

| Key       | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                         |
| --------- | ---------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| whistle-1 | Freesound 699254 | 3.5 s  | `-i whistle.mp3 -af "atrim=0:3.5,afade=t=out:st=2.7:d=0.8" -c:a libmp3lame -b:a 128k -ar 44100 -ac 2` |

Refused on 2026-10-30:

- jaildoor-1 (TurtleLG, Freesound 80449): CC0 on its page, but the page
  says it is "a cut from hugeSlidingDoorSlamECM800.wav with added sounds".
  That recording is UATaudio's Freesound 31154, under CC BY 3.0, which
  needs a credit; the added sounds are not named.
- coconut-1 ("CUFFEM COCONUT", myinstants): no known origin. Know Your Meme
  has no entry, and the streamer stories are not confirmed. The hit may be
  the Sound Ideas library effect "COCONUT HIT 01".
- rizz-1 ("rizz sound effect", myinstants): no known origin. Fan videos say
  it comes from the film Kill Bill (2003); not confirmed.
- bonecrack-1 ("Bone Crack", myinstants): no known origin. No page names a
  library, a creator or a first video.

## Meme list, cycle 2 (slam, tada, tick, wind, whoosh, chomp, hit, uhoh, fall, fightbell, buzzer-2)

Director Rewriter, 2026-10-30, after Nil's C26 ("more variety of memes and
sound effects"): eleven sounds for the moments of the director's meme list.
Ten are CC0 on freesound.org, and each page says how the sound was made
(the Director Rewriter read each page on 2026-10-30; the renderer checked
the CC0 licence on each page the same day). buzzer-2 is our own, made with
ffmpeg. None is a voice: chomp-1 is a mouth's bite, with no word. The files
are Freesound's "HQ preview" mp3 (128 kbps), fetched 2026-10-30; the levels
in `meme-sounds.mjs` were measured the same day.

| Key         | Freesound title                     | Length | Uploader      | Why it is safe                                                          | Claim risk | Source page                                               |
| ----------- | ----------------------------------- | ------ | ------------- | ----------------------------------------------------------------------- | ---------- | --------------------------------------------------------- |
| slam-1      | Metal Door Slam_SoundSmith.wav      | 1.2 s  | Lunardrive    | A metal industrial door, recorded, "no effects"                         | Low        | https://freesound.org/people/Lunardrive/sounds/48980/     |
| tada-1      | TaDa!.wav                           | 4.2 s  | jimhancock    | A brass sting made in GarageBand; a cut, see below                      | Low        | https://freesound.org/people/jimhancock/sounds/376318/    |
| tick-1      | Clock ticking                       | 3.0 s  | Mortifreshman | A large mechanical clock (a MIG cockpit clock), recorded; a cut         | Low        | https://freesound.org/people/Mortifreshman/sounds/237210/ |
| wind-1      | Wind blowing into some cactus spine | 3.5 s  | felix.blume   | A field recording, Atacama desert (Schoeps + Sound Devices 744T); a cut | Low        | https://freesound.org/people/felix.blume/sounds/156414/   |
| whoosh-1    | Cartoony whooshes                   | 0.3 s  | BranRainey    | Recorded by the uploader for his web series; one whoosh of several      | Low        | https://freesound.org/people/BranRainey/sounds/142348/    |
| chomp-1     | Open Mouth Chomp.wav                | 1.4 s  | princessemilu | The uploader's own mouth, recorded; a cut                               | Low        | https://freesound.org/people/princessemilu/sounds/457475/ |
| hit-1       | Damage sound effect                 | 0.3 s  | Raclure       | "Created using Audacity"                                                | Low        | https://freesound.org/people/Raclure/sounds/458867/       |
| uhoh-1      | uh oh.mp3                           | 2.8 s  | nomiqbomi     | A sting made with organ and modulated guitar; a cut                     | Low        | https://freesound.org/people/nomiqbomi/sounds/578797/     |
| fall-1      | Cartoon Fall                        | 2.1 s  | plasterbrain  | "Made in Hybrid3"; the page says it "evokes" a game, not that it is one | Low        | https://freesound.org/people/plasterbrain/sounds/395443/  |
| fightbell-1 | Boxing Bell Signals                 | 2.0 s  | Mateusz_Chenc | A bicycle bell, recorded with a Zoom H1; the first signal only          | Low        | https://freesound.org/people/Mateusz_Chenc/sounds/520998/ |
| buzzer-2    | (our own)                           | 0.7 s  | renderer      | Two square waves, made with ffmpeg                                      | None       | none                                                      |

The cut points come from each upload's level per 100 ms (per 10 ms for the
short ones), not from listening:

- tada-1: the upload starts with 0.38 s of silence; the cut starts after it,
  so the sting hits on its event. Its tail is under -58 dB after 4.5 s.
- tick-1: the ticking is even from the start (about -48 dB, a tick each
  0.2 s); the first 3 s.
- wind-1: one gust, from 109.3 s: about -40 dB, then -32 dB at 110 s, then
  -42 dB at 112.5 s.
- whoosh-1: the upload is about ten short whooshes, each 0.1 to 0.2 s, with
  silence between; the cut is the fourth (0.59 to 0.83 s), the longest of
  the first five.
- chomp-1: the first 0.4 s is quiet mouth noise (about -47 dB); the bite is
  at 0.8 to 1.0 s of the upload.
- uhoh-1: the sting is at -16 to -19 dB for 0.8 s and falls to -41 dB by
  2.7 s; the cut ends at 2.8 s after a 0.8 s fade.
- fightbell-1: the upload has three bell signals (at 0.08, 9.3 and 17.8 s);
  the cut is the first one and its ring, faded out by 2.0 s. Whether that
  signal is one strike or a "ding ding" pair is not clear from the level.
- buzzer-2: 110 Hz and 116 Hz square waves together (they beat 6 times a
  second), 0.7 s; buzzer-1 is a different, higher buzz.

Four of them were limited in the file (Wall Game Director, 2026-10-30:
"bring them to the level of our usual hits"). Their peaks are high for
their loudness, so the true-peak ceiling (-10 dBTP) held them near -29
LUFS (tick-1, whoosh-1) and -25 (chomp-1, hit-1), against -21 for the
others. Each cut is raised, then limited at -12 dBFS (`alimiter`, 1 ms
attack, 50 ms release), so memeGain can bring it up: tick-1, chomp-1 and
hit-1 now play at -21 LUFS, whoosh-1 at -23. whoosh-1 is 0.24 s, shorter
than the 400 ms loudness window, so it reads low; to get it to -23 the
limiter cuts its peak by about 16 dB, more than the others; a listener
should check that it still sounds like a whoosh.

| Key         | Made from         | Length | Command (ffmpeg, from the downloaded preview)                                                                                                |
| ----------- | ----------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| tada-1      | Freesound 376318  | 4.2 s  | `-af "atrim=0.38:4.5,asetpts=PTS-STARTPTS,afade=t=out:st=3.32:d=0.8"`                                                                        |
| tick-1      | Freesound 237210  | 3.0 s  | `-af "atrim=0:3,afade=t=in:d=0.02,afade=t=out:st=2.7:d=0.3"`                                                                                 |
| wind-1      | Freesound 156414  | 3.5 s  | `-af "atrim=109.3:112.8,asetpts=PTS-STARTPTS,afade=t=in:d=0.3,afade=t=out:st=2.7:d=0.8"`                                                     |
| whoosh-1    | Freesound 142348  | 0.3 s  | `-af "atrim=0.59:0.83,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.2:d=0.04"`                                                     |
| chomp-1     | Freesound 457475  | 1.4 s  | `-af "atrim=0.4:1.75,asetpts=PTS-STARTPTS,afade=t=in:d=0.02"`                                                                                |
| uhoh-1      | Freesound 578797  | 2.8 s  | `-af "atrim=0:2.8,afade=t=out:st=2.0:d=0.8"`                                                                                                 |
| fightbell-1 | Freesound 520998  | 2.0 s  | `-af "atrim=0.05:2.0,asetpts=PTS-STARTPTS,afade=t=out:st=1.4:d=0.55"`                                                                        |
| buzzer-2    | ffmpeg (no input) | 0.7 s  | `-f lavfi -i "aevalsrc='0.35*(sgn(sin(2*PI*110*t))+sgn(sin(2*PI*116*t)))':s=44100:d=0.7" -af "afade=t=in:d=0.01,afade=t=out:st=0.55:d=0.15"` |

Then the limited four (after the cut above): tick-1 `volume=29.6dB`,
whoosh-1 `volume=10.8dB`, chomp-1 `volume=5.6dB`, hit-1 `volume=2.1dB`,
each followed by `alimiter=limit=0.251:attack=1:release=50:level=disabled`.
Each is then written with `-c:a libmp3lame -b:a 128k -ar 44100 -ac 2`.
slam-1 and fall-1 are the previews as fetched; hit-1 is the preview,
limited.

## For -15 v4 (eternity-1, rewind-1)

Nil, 2026-11-01 (revise of v-2026-10-31-15, CASES C39): "one eternity later
has a sponge bob voice line, no? add it."

- eternity-1: the narrator's "One eternity later", from the meme pack's
  "Meme Videos/SpongeBob Time Cards In Order By Time.mp4" (Nil's pack, a
  compilation upload with no origin page). The card shows from about
  198.2 s; its audio starts after the edit's digital silence at
  198.25-198.29 s, and "later" ends at the next one, 200.55-200.59 s
  (-82 dB). The first cut ended at 200.17 s, in a dip inside "later": Nil,
  2026-11-05 (C59), "the 'later' in the audio is cut out the end of the
  word". Re-cut 2026-11-05 to 200.54 s with a 0.12 s fade; its loudness is
  the same (-17.5 LUFS momentary max, -4.8 dBTP). A transcript (Whisper small, on the 4090,
  2026-11-01) reads "one eternity later" at 198.0-200.24 s. HIGH claim
  risk (Nickelodeon): Nil asked for it, so it is OK'd for -15 v4.
- rewind-1: ours, made with ffmpeg (no input): two rising tones with a fast
  flutter and a little noise, a tape-rewind whir.
- crickets-1 and sneak-1: ours, for the two silent green-screen clips
  (Wall Game Director, 2026-11-01): two crickets chirping in the quiet
  (with gs-confused-travolta, tag huh), and a tiptoe pizzicato of eight
  plucked notes (with gs-terio-ooh, tag missed-punish).
- forward-1: ours, the same recipe higher and shorter, the fast-forward
  back to now (Wall Game Director, 2026-11-01: without it the flashback's
  past and forward ran 2.2 s quiet).

| Key        | Made from         | Length | Command (ffmpeg)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| eternity-1 | the pack's video  | 2.3 s  | `-ss 198.29 -to 200.54 -i <video> -vn -af "afade=t=in:st=0:d=0.01,afade=t=out:st=2.13:d=0.12"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| forward-1  | ffmpeg (no input) | 0.8 s  | `-f lavfi -i "aevalsrc='0.35*sin(2*PI*(420*t+1600*t*t))*(0.55+0.45*sin(2*PI*43*t))+0.25*sin(2*PI*(840*t+3200*t*t))*(0.5+0.5*sin(2*PI*61*t))+0.12*(random(0)-0.5)':s=44100:d=0.8" -af "highpass=f=180,lowpass=f=7000,afade=t=in:st=0:d=0.03,afade=t=out:st=0.6:d=0.2"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| crickets-1 | ffmpeg (no input) | 3.0 s  | `-f lavfi -i "aevalsrc='0.35*sin(2*PI*4400*t)*gt(sin(2*PI*32*t),0.3)*lt(mod(t,0.6),0.14)+0.22*sin(2*PI*4900*t)*gt(sin(2*PI*36*t),0.3)*lt(mod(t+0.3,0.75),0.12)+0.01*(random(0)-0.5)':s=44100:d=3.0" -af "highpass=f=1500,afade=t=in:st=0:d=0.2,afade=t=out:st=2.6:d=0.4"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| sneak-1    | ffmpeg (no input) | 2.3 s  | `-f lavfi -i "aevalsrc='0.25*(gte(t,0.00)*exp(-14*(t-0.00))*(sin(2*PI*147*(t-0.00))+0.4*sin(4*PI*147*(t-0.00))+0.2*sin(6*PI*147*(t-0.00)))+gte(t,0.28)*exp(-14*(t-0.28))*(sin(2*PI*165*(t-0.28))+0.4*sin(4*PI*165*(t-0.28))+0.2*sin(6*PI*165*(t-0.28)))+gte(t,0.56)*exp(-14*(t-0.56))*(sin(2*PI*175*(t-0.56))+0.4*sin(4*PI*175*(t-0.56))+0.2*sin(6*PI*175*(t-0.56)))+gte(t,0.84)*exp(-14*(t-0.84))*(sin(2*PI*196*(t-0.84))+0.4*sin(4*PI*196*(t-0.84))+0.2*sin(6*PI*196*(t-0.84)))+gte(t,1.12)*exp(-14*(t-1.12))*(sin(2*PI*175*(t-1.12))+0.4*sin(4*PI*175*(t-1.12))+0.2*sin(6*PI*175*(t-1.12)))+gte(t,1.40)*exp(-14*(t-1.40))*(sin(2*PI*165*(t-1.40))+0.4*sin(4*PI*165*(t-1.40))+0.2*sin(6*PI*165*(t-1.40)))+gte(t,1.68)*exp(-14*(t-1.68))*(sin(2*PI*147*(t-1.68))+0.4*sin(4*PI*147*(t-1.68))+0.2*sin(6*PI*147*(t-1.68)))+gte(t,1.96)*exp(-14*(t-1.96))*(sin(2*PI*110*(t-1.96))+0.4*sin(4*PI*110*(t-1.96))+0.2*sin(6*PI*110*(t-1.96))))':s=44100:d=2.3" -af "afade=t=in:st=0:d=0.01,afade=t=out:st=2.1:d=0.2"` |
| rewind-1   | ffmpeg (no input) | 1.1 s  | `-f lavfi -i "aevalsrc='0.35*sin(2*PI*(260*t+900*t*t))*(0.55+0.45*sin(2*PI*31*t))+0.25*sin(2*PI*(520*t+1800*t*t))*(0.5+0.5*sin(2*PI*47*t))+0.12*(random(0)-0.5)':s=44100:d=1.1" -af "highpass=f=180,lowpass=f=6000,afade=t=in:st=0:d=0.04,afade=t=out:st=0.9:d=0.2"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Each is written with `-c:a libmp3lame -b:a 128k -ar 44100 -ac 2`.

## Copyright risk

A YouTube claim is the known risk (task e8d26610). Name another key in the EDL, or swap the clip in `SOUNDS`.

- High: `win-2` is a Rockstar Games music sting. `shotgun-1` names Fortnite
  (Epic Games). `shotgun-4` probably holds the same Fortnite blast. `laugh-1`
  is a clip of The Simpsons (20th Television, Disney).
- Lower: the fahhh clips are a recording of a streamer (Taileons, per Know
  Your Meme), not a studio, and the sound is used everywhere. `win-1` is a
  creator's catchphrase, the same kind of risk.
- Unchecked: `shotgun-2` and `shotgun-3` name no owner. The `shotgun-3` file
  name points to a SoundBible upload; its licence is not confirmed.
  `scared-1` carries the tag #creycee, which may name its creator. `laugh-3`
  may come from Alvin and the Chipmunks; its origin is not confirmed.
  `scared-2`, `scared-3` and `laugh-2` name no owner.

## nono-1

Nil, 2026-11-01, to the Wall Game Director, with the file "No No No No -
Sound - SR.mp3" (15.7 s, 48 kHz stereo; no credit or origin in it): "this
sound effect is funny".

- nono-1: "Oh no no no no." A transcript (Whisper small, on the 4090,
  2026-11-01) reads the file as "Bruh. Look at this dude." (0.0-1.6 s),
  "Wait till you see the f-" (2.7-4.3 s; the "f-" is cut off and reads as
  the start of a swear word), then "Oh no no no no." (4.34-7.10 s). The
  cut starts in the silence at 4.34 s, after the "f-", and ends in the dip
  at 7.13 s; nothing before "Oh" is heard. MEDIUM claim risk: a voice from
  a recording of unknown origin.

| Key    | Made from  | Length | Command (ffmpeg)                                                                          |
| ------ | ---------- | ------ | ----------------------------------------------------------------------------------------- |
| nono-1 | Nil's file | 2.8 s  | `-ss 4.34 -to 7.13 -i <file> -vn -af "afade=t=in:st=0:d=0.01,afade=t=out:st=2.73:d=0.06"` |

## Laughs and fear sounds, Freesound CC0 voices (2026-11-01)

Nil, C33: "you reuse the same laugh effect and the same 'oh no' a lot. try
more variety". The pack's own laughs and screams had no origin, so the
Director Rewriter fetched these nine (meme-pack bfdfc22: each page shows
"Creative Commons 0", and each page's text says the uploader recorded or
performed the sound; page, uploader and sha256 are in the director's
meme-pack.md). LOW claim risk. A key is `<family>-<n>`, so the director's
scream-f-2 and scream-m-2 are scream-1 and scream-2 here: one family, one of
the two a video. The files are Freesound's HQ preview mp3.

Words check (Whisper small, on the 4090, 2026-11-01), on the whole upload
and again on each cut. Agents cannot hear, so this and the cut points come
from Whisper and the level per 20 ms, not from listening:

- haha-1: "Uh-huh" (0-0.4 s), one short laugh; the whole upload.
- giggle-1: 30 s of a pitched-up voice that also says words ("It's me!",
  "Bye", 18-26 s). The cut, 6.40-7.32 s, reads as "Hahahaha!" only.
- crowdlaugh-2: Whisper writes different words on each pass ("Incredible,
  that's very important"; on the cut alone "Really Hetty Pie", then "Ha!"):
  guesses at crowd noise, not speech, and the page says "no dialogue". The
  cut is the loudest laugh, 8.95-10.75 s, with soft edges. A buried real
  voice cannot be ruled out by Whisper alone.
- evillaugh-2: "Ha ha ha ha ha!" (0-2 s); the whole upload.
- gasp-2: no words: a quiet whimper, then a gasp at 0.4-0.85 s; the whole
  upload.
- uhoh-3: "Uh oh." (0-0.4 s); the first 0.58 s. A voice (VOICE_KEYS).
- scream-1 (the director's scream-f-2, a woman): no words on the upload (on the short cut, Whisper guesses
  noise as words in other languages). Short screams at 1.5, 2.6, 3.6 and
  5.5 s; the cut is the first, 1.46-2.22 s.
- scream-2 (the director's scream-m-2, a man): one long even scream, 0.2-6.3 s ("AHHHH"); the cut is its
  first 1.6 s, faded out. The scream goes on at -10 dB past the cut; Wall Game Director, 2026-11-05: keep
  the faded cut ("a scream that fades is no cut word"). meme-sounds.mjs OUR_CUTS lists how each of our
  cuts ends (every row of a "Made from" table here that is made from a file; its test reads these
  tables, so a new cut must be added there), and KNOWN_FADE_OUTS the cuts that may fade over sound.
- nooo-1: "Nooo." (0-1.1 s); the whole upload.

Five had peaks high for their loudness (haha-1, giggle-1, evillaugh-2,
uhoh-3, nooo-1; giggle-1 and evillaugh-2 also over 0 dBFS in the upload),
so memeGain's true-peak ceiling would hold them under -21 LUFS. Each cut is
raised, then limited at -12 dBFS (`alimiter=limit=0.251:attack=1:release=50:level=disabled`),
as in cycle 2. evillaugh-2 still plays at about -22 LUFS: more gain only
limits it harder.

| Key          | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                                                |
| ------------ | ---------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| haha-1       | Freesound 572606 | 0.6 s  | `-af "atrim=0.02:0.62,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.45:d=0.15"`, then `volume=6dB` and the limiter |
| giggle-1     | Freesound 243378 | 1.0 s  | `-af "atrim=6.40:7.32,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.8:d=0.12"`, then `volume=1dB` and the limiter  |
| crowdlaugh-2 | Freesound 581528 | 1.8 s  | `-af "atrim=8.95:10.75,asetpts=PTS-STARTPTS,afade=t=in:d=0.15,afade=t=out:st=1.4:d=0.4"`                                     |
| evillaugh-2  | Freesound 478934 | 2.3 s  | `-af "atrim=0:2.3,afade=t=out:st=2.2:d=0.1"`, then `volume=2dB` and the limiter                                              |
| gasp-2       | Freesound 318078 | 1.0 s  | `-af "atrim=0:1.0,afade=t=out:st=0.9:d=0.1"`                                                                                 |
| uhoh-3       | Freesound 801391 | 0.6 s  | `-af "atrim=0:0.58,afade=t=out:st=0.48:d=0.1"`, then `volume=1dB` and the limiter                                            |
| scream-1     | Freesound 319258 | 0.8 s  | `-af "atrim=1.46:2.22,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.66:d=0.1"`                                     |
| scream-2     | Freesound 169628 | 1.6 s  | `-af "atrim=0.10:1.70,asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=1.3:d=0.3"`                                      |
| nooo-1       | Freesound 818202 | 1.1 s  | `-af "atrim=0.02:1.12,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=1.0:d=0.1"`, then `volume=1dB` and the limiter   |

## bonk-1, a second detour sound (2026-11-06)

Director Rewriter, meme list step 2 cycle 4 (director repo a34e765): a
second sound for a `detour` of 3-4 steps, the line boom-3 has alone. The
page shows "Creative Commons 0" and says how the sound was made (the
renderer read it on 2026-11-06). It is not a voice. The file is Freesound's
HQ preview mp3 as fetched, with no cut: sha256
965e1f8e5f7707b0b2ba12d86c4bf80338202eb8b7b3db8bf8d4e41d9200df25.

| Key    | Freesound title | Length | Uploader | Why it is safe                                                                    | Claim risk | Source page                                          |
| ------ | --------------- | ------ | -------- | --------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------- |
| bonk-1 | Bonk.wav        | 0.7 s  | facklere | CC0; "Drum hit recorded on a Samson Meteor Mic and edited in Audacity" (the page) | LOW        | https://freesound.org/people/facklere/sounds/458572/ |

Agents cannot hear, so this is measured, not heard (2026-11-06, on the
mono mix, the 0.2 s after the peak). bonk-1 is a short low thud: most of
its energy is at 105-175 Hz, its spectral centroid is 400 Hz, and it falls
20 dB in 0.19 s. boom-3 has its energy median at 80 Hz, a bright 8-bit edge
(centroid 3.0 kHz) and falls 20 dB in 1.04 s. Its true peak is high for its
loudness, so memeGain plays it at about -24 LUFS, near boom-3's -23; a
limiter would cost a drum hit its attack, so the preview is used as is.

## yoshi, Yoshi's eating sound (2026-11-11)

Nil, 2026-11-09 17:16 UTC (to the Director): "one sound effect you can use:
yoshi eating sound when the cat catches a mouse". Nil, 2026-11-10: "only in
some videos. not all. just for variety". Task 3d294817. Three candidates for
Nil's ear on `/daily/sounds`, all found 2026-11-11 on myinstants.com. Views
are the counts on that site on that day. Each file is the upload as
fetched, with no cut. None is a voice.

| Key     | What it is                                     | Length | Views   | sha256 (first 12) | Source page                                                          |
| ------- | ---------------------------------------------- | ------ | ------- | ----------------- | -------------------------------------------------------------------- |
| yoshi-1 | "yoshi tongue", the most played Yoshi clip     | 0.2 s  | 147,948 | 1fb16b14b768      | https://www.myinstants.com/en/instant/yoshi-tongue/                  |
| yoshi-2 | "yoshi swallow sound snes", a tongue then gulp | 0.6 s  | 797     | 2415d275aba9      | https://www.myinstants.com/en/instant/yoshi-swallow-sound-snes-3617/ |
| yoshi-3 | "yoshi tongue sound snes", the tongue only     | 0.4 s  | 2,431   | 7ecae57dff85      | https://www.myinstants.com/en/instant/yoshi-tongue-sound-snes-54168/ |

Claim risk: HIGH for all three. They are Super Mario World game audio
(Nintendo). Nil's own pick is his OK (task 3d294817); `direct` still
refuses each one unless the Director accepts it on purpose.

Agents cannot hear, so this is measured, not heard (2026-11-11, RMS per
25-50 ms on the mono mix). yoshi-1 is one burst near -20 dB for 0.2 s,
then silence. yoshi-2 has two parts: a burst for 0.15 s, a gap near -44 dB
for 0.1 s, then a second burst for 0.25 s, and silence at its end: the
tongue and the gulp. yoshi-3 is one quiet burst near -32 dB that runs to
the upload's end. memeGain brings all three to the same level.

The three count as one sound across videos (ONE_SOUND_PAIRS; Wall Game
Director, 2026-12-27: one joke).

## gameover-1, a second finish sound for a loser (2026-11-14)

Director Rewriter, meme list step 2 cycle 5 (director repo 4b81802): a
finish-slot sound for a loser that had a turn against it, or made a save,
and still lost, next to horn-1 and violin-1 (both a high claim risk). New
family gameover. Not a voice. The page shows "Creative Commons 0" and says
how the sound was made (the renderer read it on 2026-11-14): "8-bit like
sound for when the player dies, or anything bad happens. Made with
BeepBox." The input is Freesound's HQ preview mp3 (3.2 s, sha256
eba7856834cfa47adccd298332c3919ece0ff039fc54562e8280c553f4790616); the
tune ends at 1.99 s and the rest is digital silence, so our cut keeps
0-2.02 s.

| Key        | Freesound title       | Length | Uploader | Why it is safe                                                                           | Claim risk | Source page                                         |
| ---------- | --------------------- | ------ | -------- | ---------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------- |
| gameover-1 | Videogame Death Sound | 2.0 s  | Fupicat  | CC0; "8-bit like sound ... Made with BeepBox." (the page, 3,364 downloads on 2026-11-14) | LOW        | https://freesound.org/people/Fupicat/sounds/475347/ |

| Key        | Made from        | Length | Command (ffmpeg, from the downloaded preview)                       |
| ---------- | ---------------- | ------ | ------------------------------------------------------------------- |
| gameover-1 | Freesound 475347 | 2.0 s  | `-af "atrim=0:2.02,asetpts=PTS-STARTPTS" -c:a libmp3lame -b:a 128k` |

Agents cannot hear, so this is measured, not heard (2026-11-14, RMS per
0.1 s on the mono file). The tune holds near -16 to -13 dB from 0 to
1.75 s, falls to about -27 dB for its last note (1.78-1.96 s), and is
silent from 2.02 s. Measured with make-sound-reel.mjs --measure: -17.1
LUFS momentary max, -7.3 dBTP, so memeGain plays it at -21 LUFS.

## knock-1, the stand-off's knock (2026-11-23)

Director Rewriter, 2026-11-23 (the Director chose it; meme list C31/C32:
the sound only with a visual of its idea): a sound for a `standoff`, the
cat and the mouse on next-door cells with a wall between them. It plays
only on a `knock` event (edl.mjs), where the cat taps the wall once on
each knock. New family knock. Not a voice. The page shows "Creative
Commons 0" and says how the sound was made (the renderer read it on
2026-11-23): "Simple knock on the wooden door ... Recorded using Zoom H1".
The input is the file the Director Rewriter fetched (7.03 s, sha256
7956a9a247e0c7145f9c9ac48ab1cc2967e68a37b9524abe16f51308267bd0c4): three
groups of knocks, at 0-0.77, 1.82-3.07 and 5.00-6.26 s. Our cut is the
first group.

| Key     | Freesound title   | Length | Uploader   | Why it is safe                                                                                               | Claim risk | Source page                                            |
| ------- | ----------------- | ------ | ---------- | ------------------------------------------------------------------------------------------------------------ | ---------- | ------------------------------------------------------ |
| knock-1 | Knock on the door | 0.8 s  | HunteR4708 | CC0; "Simple knock on the wooden door ... Recorded using Zoom H1" (the page, 38,340 downloads on 2026-11-23) | LOW        | https://freesound.org/people/HunteR4708/sounds/256513/ |

| Key     | Made from        | Length | Command (ffmpeg, from the downloaded file)                                                                                           |
| ------- | ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| knock-1 | Freesound 256513 | 0.8 s  | `-af "atrim=0.07:0.87,asetpts=PTS-STARTPTS,afade=t=in:d=0.005,afade=t=out:st=0.72:d=0.08" -c:a libmp3lame -b:a 128k -ar 44100 -ac 2` |

Agents cannot hear, so this is measured, not heard (2026-11-23, the peak
per 1 ms on the mono mix at 48 kHz). The first group is three knocks with
onsets at 0.079, 0.276 and 0.474 s in the upload (0.009, 0.206 and 0.404 s
in the cut: meme-sounds.mjs SOUND_HITS, which the knock's taps follow).
Each knock falls about 20 dB in 0.15 s, and the group is under -50 dB
from 0.81 s, so the cut ends in silence (its last 30 ms peak at -66 dB).
Measured with make-sound-reel.mjs --measure: -16.5 LUFS momentary max,
-1.5 dBTP. Its true peak is high for its loudness, so memeGain's ceiling
plays it at about -25 LUFS, 4 dB under the target (the whole upload,
-0.3 dBTP, would be the same); a limiter would cost the knocks their
attack, as for bonk-1, so the cut is used as is.

## tremolo-1, strings for a threat (2026-11-23)

Director Rewriter, meme cycle 8 (director repo d6386c1; Video Script
Reviewer GO 2026-11-23): a second sound for the ooh-1 line, a threat that
a save answers on the next move, on the threatened mouse. New family
tremolo. Not a voice. The page shows "Creative Commons 0" and says how the
sound was made (the renderer read it on 2026-11-23): "A tremolo crescendo
made in Logic Pro X." The file is Freesound's HQ preview mp3 as the
Director Rewriter fetched it, with no cut: sha256
0aec28f2c35b5dd3cfa7f1fd87d4178d4dc788ab9c3d9cda67cbcda3bb72f853.

| Key       | Freesound title   | Length | Uploader  | Why it is safe                                                                          | Claim risk | Source page                                           |
| --------- | ----------------- | ------ | --------- | --------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------- |
| tremolo-1 | Tremolo Strings 1 | 1.7 s  | nomiqbomi | CC0; "A tremolo crescendo made in Logic Pro X." (the page, 190 downloads on 2026-11-23) | LOW        | https://freesound.org/people/nomiqbomi/sounds/578579/ |

Agents cannot hear, so this is measured, not heard (2026-11-23, the peak
per 0.1 s on the mono mix). It rises from under -50 dB at 0.3 s to -26 dB
at 0.6 s and -18 dB at 1.2 s, then falls to -46 dB by 1.4 s and is under
-50 dB from 1.55 s. Measured with make-sound-reel.mjs --measure: -26.3
LUFS momentary max, -17.4 dBTP, so memeGain plays it at -21 LUFS (+5.3 dB,
its true peak then about -12 dBTP). On a `scared` mark it plays 3 dB lower
(STING_STEP, Nil 2026-10-26), as ooh-1 does: -24 LUFS on the 4090 test
kit (6eL ply 6). Its swell peaks about 1.2 s after it starts: the threat's
ply holds 1.2 s or more.

## gulp-1, the cat swallows the mouse (2026-12-03)

Director Rewriter, meme cycle 11 (director repo 77255ce; Video Script
Reviewer GO 2026-12-03): a sound for the `capture` line, on the catching
cat (the chomp-1 line), one cat-side capture sound a video. New family
gulp. Not a voice: a throat's gulp, with no word. The page shows "Creative
Commons 0" and says how the sound was made (the renderer read it on
2026-12-03): "Just a clear regular gulp. cartoon style. Recorded on BLUE
Snowball microphone 8.10.2017 - Recording for my own animation series,
Mars TV. (Voice of Marty the goofball Martian)." The file is Freesound's
HQ preview mp3 as the Director Rewriter fetched it, with no cut: sha256
7cfa5164c1a1f1c4b8e7f52b2dbd27ff8980131c6ef9e695f66aa7f83f027cae.

| Key    | Freesound title | Length | Uploader   | Why it is safe                                                                             | Claim risk | Source page                                            |
| ------ | --------------- | ------ | ---------- | ------------------------------------------------------------------------------------------ | ---------- | ------------------------------------------------------ |
| gulp-1 | Gulp.mp3        | 1.1 s  | nikki_bass | CC0; the uploader's own recording, "cartoon style" (the page, 851 downloads on 2026-12-03) | LOW        | https://freesound.org/people/nikki_bass/sounds/403935/ |

Agents cannot hear, so this is measured, not heard (2026-12-03, the peak
per 0.1 s on the mono mix). A small breath first (-31 dB, 0-0.1 s), the
gulp at 0.1-0.5 s with its loudest sample at 0.21 s, then under -84 dB
from 0.5 s. The breath is over -45 dB, so it has no LEAD_INS entry: the
gulp's hit is about 0.2 s after the sound starts. Measured with
make-sound-reel.mjs --measure: -12.3 LUFS momentary max, +0.3 dBTP, so
memeGain plays it 10.3 dB lower (the -10 dBTP ceiling), at about -22.6
LUFS.

## whistle-2, nothing to see here (2026-12-06)

Director Rewriter, meme cycle 12 (Video Script Reviewer GO 2026-12-06): a
sound for the C90 walk-away (tag huh, kind walk-away), on the `laugh` mark
on the cat's cell after its step, only when the walker's side wins; haha-1
is the other sound for it. Family whistle (whistle-1 is a stand-off). Not a
voice: a whistle, with no word. The page shows "Creative Commons 0" and
says: "Mono recording of me "innocently" whistling." The file is
Freesound's HQ preview mp3 (146887_197046-hq.mp3) as the Director Rewriter
fetched it, with no cut: sha256
fdf976a5c04e3b90052751084c663a72c7ad5a715b26e3cc06247306c4f29ac3.

| Key       | Freesound title  | Length | Uploader      | Why it is safe                                                                            | Claim risk | Source page                                               |
| --------- | ---------------- | ------ | ------------- | ----------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------- |
| whistle-2 | Innocent Whistle | 2.0 s  | elle-trudgett | CC0 (2012-02-17); the uploader's own whistle, five notes (A6 G6 E6 C6 Bb5), no known tune | LOW        | https://freesound.org/people/elle-trudgett/sounds/146887/ |

Agents cannot hear, so this is measured, not heard (2026-12-06, mono, 44.1
kHz, 1.96 s). Under -45 dB to 0.11 s (silencedetect, so LEAD_INS 0.11),
the notes from 0.13 s, the last long note 1.15-1.57 s, under -45 dB from
1.72 s. Measured with make-sound-reel.mjs --measure: -19.5 LUFS momentary
max, -9.5 dBTP, so memeGain plays it 1.5 dB lower (the -21 LUFS target),
its true peak then -11 dBTP. Phone check (Director Rewriter): -25.1 LUFS
full band, -25.1 above 200 Hz, -27.8 above 1 kHz.

## gong-1, sword-1, punch-1: the VS card (2026-12-07)

Director Rewriter, for C95 (Nil, 2026-12-07: "Let's stop using the shotgun
effect at the beginning of every video"; meme list da21ddc in the director
repo; Video Script Reviewer GO 2026-12-07): three sounds for the VS card
only. New families gong, sword and punch. None is a voice: a gong, a blade
and a punch, with no word. All three are Freesound CC0; the files are the
HQ preview mp3s the Director Rewriter fetched. The VS default stays
fightbell-1 (live, LOW, Nil has heard it).

| Key     | Freesound title      | Length | Uploader       | Why it is safe                                                                                                                                            | Claim risk | Source page                                                |
| ------- | -------------------- | ------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------- |
| gong-1  | FragSound Gong       | 3.4 s  | obstgegenrechz | CC0; "done as a costum fragsound for use in the FPS-game warsow. Use for whatever you like..." (how it was made is not said)                              | LOW        | https://freesound.org/people/obstgegenrechz/sounds/267980/ |
| sword-1 | Sword draw unsheathe | 2.8 s  | SamsterBirdies | CC0; "Machette sounds that sounds like a sword being unsheathed."                                                                                         | LOW        | https://freesound.org/people/SamsterBirdies/sounds/581594/ |
| punch-1 | PUNCH-BOXING-02.wav  | 1.3 s  | newagesoup     | CC0; "A punch created from the sound of a leather glove being whipped, processed alongside a thickly-layered kick drum." (the kick's source is not named) | LOW        | https://freesound.org/people/newagesoup/sounds/348243/     |

gong-1 (sha256 3de744af1b76eed3...) and punch-1 (sha256 179d464808617b7f...)
are the uploads as is. gong-1 hits at 0 s and ends in digital silence at
about 2.35 s; punch-1 hits at 0.05 s, with a noise floor after 0.2 s.

sword-1 is our cut: the VS cue plays at the VS card's hit with no lead-in
(LEAD_INS moves only the finish cue), so the cut starts at the shing's
onset and puts its peak about 0.2 s after the card's pop. The upload's
sha256 is 54867c71cc28bb50...; the cut's is c37006abd408743e....

| Key     | Made from        | Length | Command                                                                              |
| ------- | ---------------- | ------ | ------------------------------------------------------------------------------------ |
| sword-1 | Freesound 581594 | 2.8 s  | `-af "atrim=0.25,asetpts=PTS-STARTPTS,afade=t=in:d=0.005" -c:a libmp3lame -b:a 192k` |

Agents cannot hear, so these are measured, not heard. Measured with
make-sound-reel.mjs --measure (2026-12-07): gong-1 -9.5 LUFS momentary
max, -0.5 dBTP; sword-1 (the cut) -4.8 LUFS, +2.3 dBTP; punch-1 -16.2
LUFS, -0.6 dBTP. memeGain holds each at the -10 dBTP ceiling, so punch-1
plays at about -25.6 LUFS, as bonk-1. The Director Rewriter's phone check
(the drop of a 200 Hz high-pass) is 4.8, 0.0 and 9.3 dB.

## phew-1, a relieved "phew" on a save (2026-12-18)

Director Rewriter, meme cycle 16 (meme list 5a1e9fe in the director repo;
Video Script Reviewer GO 2026-12-18): a second kind of sound for the
laugh-2 / giggle-1 line, a `save`, on the saved mouse, with the `laugh`
mark (it shows the speaker). Not with a show-off gs clip (C56 b). New
family phew, a voice: every clip of the family has a word ("Whew!"), so
the family is in VOICE_FAMILIES. The page shows "Creative Commons 0" and
says: "A man exhaling with a "Phew!" as if he is relieved." and "Used in
an animated teacher training video, for a train conductor character who
is able to stop the train before hitting some cows on the track." It does
not say who performed it, so the source is weaker than an uploader's own
voice; the claim risk stays LOW.

| Key    | Freesound title | Length | Uploader | Why it is safe                                                                 | Claim risk | Source page                                         |
| ------ | --------------- | ------ | -------- | ------------------------------------------------------------------------------ | ---------- | --------------------------------------------------- |
| phew-1 | Phews.wav       | 0.8 s  | esperar  | CC0 (2012-12-17); 14 relieved "Phew!"s for a training video; performer unnamed | LOW        | https://freesound.org/people/esperar/sounds/171943/ |

phew-1 is our cut of the second phew, from the HQ preview the Director
Rewriter fetched (12.5 s, mono, 44.1 kHz, sha256
134269dbb08e9ea14cb457c19ad7b8a30570926fd8c8a893028a2afc9a056741). The
cut's sha256 is ab325388c40d1031588f45341c13568793943b05148405291627efd17518d873.

| Key    | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                                                      |
| ------ | ---------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| phew-1 | Freesound 171943 | 0.8 s  | `-af "atrim=1.62:2.36,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.64:d=0.1" -c:a libmp3lame -b:a 128k -ar 44100 -ac 1` |

Agents cannot hear, so this is measured, not heard (2026-12-18). Words
(faster-whisper base.en, Director Rewriter): "Whew!" on the cut, and 14 x
"Whew!" on the whole upload, no other word. The level per 20 ms of the
upload: under -58 dB from 1.40 to 1.66 s, the breath from 1.70 s, its peak
-17 dB at 1.82 s, under -45 dB from 2.20 s, -55 dB past 2.36 s (OUR_CUTS:
silence). On the cut, under -45 dB to 0.07 s (silencedetect, so LEAD_INS
0.07). Measured with make-sound-reel.mjs --measure: -19.7 LUFS momentary
max, -7.3 dBTP, so memeGain holds it at the -10 dBTP ceiling (2.7 dB
lower) and it plays at about -22.4 LUFS. Phone check (Director Rewriter,
on the cut before encoding): -23.3 dB full band, -23.4 above 200 Hz, -25.2
above 1 kHz.

## squeak-1, swanee-1 and trumpetcry-1: fresh sounds for the ones that repeat (2026-12-24)

Director Rewriter, meme cycle 18 (meme list 2ba00bc in the director repo;
Video Script Reviewer GO after fixes, 2026-12-24). squeak-1: the scared-1
line, a `threat` or a `box-in`, on that mouse, with a visual on it (it shows
which mouse squeaks); one a video, in at most 1 video of any 3 in a row
(ONE_IN_THREE_SOUNDS, daily/sounds.mjs). swanee-1: the whoosh-1 line, as the
mouse steps away. trumpetcry-1: the finish of a loser that had a `turn`
against it or made a `save` and still lost, only with a puzzle ending and the
finish on the bar. None has a word, so none is a voice; squeak-1 is a mouth's
squeak, as chomp-1 is a mouth's bite, so it is not in VOCAL_KEYS either.

| Key          | Freesound title          | Length | Uploader    | Why it is safe                                                                                    | Claim risk | Source page                                             |
| ------------ | ------------------------ | ------ | ----------- | ------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| squeak-1     | Mouse                    | 0.6 s  | AntumDeluge | CC0 (2013-05-11); "Modified human imitation of a mouse", made with the upper teeth and bottom lip | LOW        | https://freesound.org/people/AntumDeluge/sounds/188043/ |
| swanee-1     | FX swanee whistle up.wav | 0.8 s  | v0idation   | CC0 (2019-12-14); "ACME swanee whistle single slide up", the uploader's recording                 | LOW        | https://freesound.org/people/v0idation/sounds/497092/   |
| trumpetcry-1 | Trumpet_Cry.wav          | 3.7 s  | sweet_niche | CC0 (2020-11-11); "A sad and crying wah wah trumpet stinger. Played with a harmon mute."          | LOW        | https://freesound.org/people/sweet_niche/sounds/543966/ |

Our cuts, from the HQ previews that the Director Rewriter fetched (in the
director repo, assets/meme-pack-replacements; sha256 19ec5dec, 6c1302d4 and
7a7984a9). The cuts' sha256:

- squeak-1: 598bcacd8d7b7b85098a1f96513fbf261fe3c638c4189299df66c4f6abb033da
- swanee-1: 3b92751b2f5393d63025bcc9897d6a9f1012f9658ae97e0f789235521156b07c
- trumpetcry-1: fdee05040ba77cb0ef32a606761919a8ccf70c72ea64f5b2a2d41ddef0d0eee9

| Key          | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                                                       |
| ------------ | ---------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| squeak-1     | Freesound 188043 | 0.6 s  | `-af "atrim=0:0.56,asetpts=PTS-STARTPTS,afade=t=out:st=0.53:d=0.03" -c:a libmp3lame -b:a 128k -ar 44100 -ac 1`                      |
| swanee-1     | Freesound 497092 | 0.8 s  | `-af "atrim=0.40:1.20,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=0.75:d=0.05" -c:a libmp3lame -b:a 128k -ar 44100 -ac 1` |
| trumpetcry-1 | Freesound 543966 | 3.7 s  | `-af "atrim=0.05:3.70,asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=3.55:d=0.1" -c:a libmp3lame -b:a 128k -ar 44100 -ac 1`  |

Agents cannot hear, so this is measured, not heard (2026-12-24, on the
encoded cuts, make-sound-reel.mjs --measure): squeak-1 -22.4 LUFS momentary
max, -14.1 dBTP; swanee-1 -8.8 LUFS, +1.5 dBTP; trumpetcry-1 -14.6 LUFS,
-4.0 dBTP. None is under -45 dB for 0.05 s at its start, so none is in
LEAD_INS. squeak-1 is two squeaks with 0.05 s of quiet between them (at
0.23 s); swanee-1 is loudest in its last 0.2 s, so start it with the step;
trumpetcry-1 is under -45 dB from 3.33 s. Past the cuts (OUR_CUTS): squeak-1
under -80 dB, trumpetcry-1 -72 dB, swanee-1 0.03 s before the upload's end.

## knock-2 and violin-2: low-risk options for two slots that had one sound (2026-12-27)

Director Rewriter, meme cycle 19 (meme list 4359bdb in the director repo;
Video Script Reviewer, 2026-12-26). knock-2: a `standoff`, only on a `knock`
event, as knock-1. violin-2: the finish of a loser, violin-1's line with a low
claim risk. The two knocks count as one sound across videos, and so do the two
violins (ONE_SOUND_PAIRS; Wall Game Director, 2026-12-27: one joke each).
Neither has a word, so neither is a voice.

| Key      | Freesound title  | Length | Uploader      | Why it is safe                                                                                                                          | Claim risk | Source page                                               |
| -------- | ---------------- | ------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------- |
| knock-2  | Freesound 587930 | 0.9 s  | robotortoise  | CC0 (2021-09-24); "Me banging on my wooden apartment door at 1 AM in the morning. Noise reduced and reverb added."                      | LOW        | https://freesound.org/people/robotortoise/sounds/587930/  |
| violin-2 | Freesound 234311 | 5.1 s  | andyssoundbox | CC0 (2014-04-20); "The classic sad violin piece, performed by my girlfriend, on her Czech violin": "Hearts and Flowers", published 1893 | LOW        | https://freesound.org/people/andyssoundbox/sounds/234311/ |

Our cuts, from the HQ previews that the Director Rewriter fetched (in the
director repo, assets/meme-pack-replacements; sha256 81e4e51d and 7b9c71cd;
the pages' words are theirs too). The cuts' sha256:

- knock-2: 70a3a32f8ff45423de30fcd27af1ba5c52ee1cf99a1e3587235a4110bc9c9f60
- violin-2: d29895235845a053818421d1c4ba0786a4eff9274d06c99dac5361ec6acc7b2a

| Key      | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                                                                                                                                                                            |
| -------- | ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| knock-2  | Freesound 587930 | 0.9 s  | `-af "atrim=0.24:1.14,asetpts=PTS-STARTPTS,afade=t=in:d=0.005,afade=t=out:st=0.84:d=0.06" -map_metadata -1 -c:a libmp3lame -b:a 128k -ar 44100 -ac 1`                                                                                                    |
| violin-2 | Freesound 234311 | 5.1 s  | `-af "atrim=0.25:5.38,asetpts=PTS-STARTPTS,asetnsamples=64,volume=volume='pow(10,-8/20*clip(min((t-1.05)/0.35,(1.62-t)/0.06),0,1))':eval=frame,afade=t=in:d=0.01,afade=t=out:st=4.98:d=0.15" -map_metadata -1 -c:a libmp3lame -b:a 128k -ar 44100 -ac 1` |

Agents cannot hear, so this is measured, not heard (2026-12-27, on the
encoded cuts). make-sound-reel.mjs --measure: knock-2 -19.1 LUFS momentary
max, -5.8 dBTP, so memeGain's ceiling plays it at -23.3 LUFS (knock-1: -25.0);
violin-2 -13.6 LUFS, -5.7 dBTP. Neither is in LEAD_INS.

- knock-2 is four bangs, onsets at 0.027, 0.245, 0.491 and 0.715 s
  (SOUND_HITS). The last tap is back at rest 0.905 s into the knock, which
  lasts 1 s.
- violin-2 has one note (1.1-1.6 s of the cut) far over the rest: without a
  change its loudest 400 ms is 8.3 dB over the whole phrase, and the gain
  that brings that note to the target leaves the rest too soft (the other
  finish sounds: 0.7 to 5.2 dB; violin-1 4.1). So the cut lowers that note
  alone, by up to 8 dB, with a volume curve: 3.9 dB. A compressor also
  lowered the notes after it.

## cheer-1 and fanfare-1: the finish when bro wins (2026-12-30)

Director Rewriter, meme cycle 20 (meme list 8204aa0 in the director repo).
Both only for the finish, and only when bro wins (C119), as fresh options
beside levelwin-1. Neither has a word, so neither is a voice.

| Key       | Freesound title  | Length | Uploader    | Why it is safe                                                           | Claim risk | Source page                                             |
| --------- | ---------------- | ------ | ----------- | ------------------------------------------------------------------------ | ---------- | ------------------------------------------------------- |
| cheer-1   | Freesound 333405 | 5.0 s  | jayfrosting | CC0 (2016-01-19); "Small crowd cheering like at the beginning of a show" | LOW        | https://freesound.org/people/jayfrosting/sounds/333405/ |
| fanfare-1 | Freesound 513485 | 4.4 s  | olver       | CC0 (2020-04-14); "Funny fanfare made for theatre and film."             | LOW        | https://freesound.org/people/olver/sounds/513485/       |

Our cuts, from the HQ previews that the Director Rewriter fetched (sha256
862ee590 and 7e3617db; the pages' words are theirs too). The cuts' sha256:

- cheer-1: c7ee97e61849e06324228875f8ff711fbbe42ffcca0f22ccf08d52ea7cdfa3c5
- fanfare-1: 47cd67bf8dc8390cd602f2f7cb321c4b3a016de71f5c9ff5a02e75abb8673ba8

| Key       | Made from        | Length | Command (ffmpeg, from the downloaded preview)                                                                                                                                                                                              |
| --------- | ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cheer-1   | Freesound 333405 | 5.0 s  | `-af "atrim=0:5,asetpts=PTS-STARTPTS,volume=-3dB,afade=t=in:d=0.005" -map_metadata -1 -c:a libmp3lame -b:a 128k -ar 44100 -ac 1`                                                                                                           |
| fanfare-1 | Freesound 513485 | 4.4 s  | `-af "atrim=0.95:5.36,asetpts=PTS-STARTPTS,asetnsamples=64,volume=volume='pow(10,-4/20-5/20*clip((t-2.63)/0.05,0,1))':eval=frame,afade=t=in:d=0.03,afade=t=out:st=4.25:d=0.16" -map_metadata -1 -c:a libmp3lame -b:a 128k -ar 44100 -ac 1` |

Agents cannot hear, so this is measured, not heard (2026-12-30, on the
encoded cuts). make-sound-reel.mjs --measure: cheer-1 -11.2 LUFS momentary
max, -2.5 dBTP; fanfare-1 -13.4 LUFS, -2.9 dBTP. Neither is in LEAD_INS. Both
are cut 3 to 4 dB lower than the upload, as the mix to mono went over full
scale.

- cheer-1 starts at once, has a soft place at about 2.4 s and is under
  -45 dB from 4.75 s.
- fanfare-1 is a silly tune, then one long chord (2.7-4.2 s of the cut). The
  upload starts with 1.1 s of a low roll that a phone does not play, and its
  chord is 5 to 7 dB over the notes above 400 Hz. So the cut starts 0.25 s
  before the first note, and the chord is 5 dB lower: above 400 Hz the notes
  are now within 2 dB of it (Wall Game Director, 2026-12-30). The chord's ring
  goes on for about 0.6 s in the upload; the cut fades it out.
