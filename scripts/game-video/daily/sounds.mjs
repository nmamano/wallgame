/**
 * Nil's listening page for the meme sounds, at /daily/sounds, and his
 * preference for each one: best, ok or disliked.
 *
 * Board task e8d26610. Agents cannot hear, so meme-sounds.mjs holds several
 * candidates per family and Nil picks by ear. The page plays each clip at the
 * gain a video gives it (memeGain), not as uploaded: the uploads differ by
 * 29 dB, and a choice made at the wrong level is a choice about the wrong
 * sound.
 *
 * The choices are one file in the app's data dir, daily/sound-picks.json. A
 * sound with no choice is "ok". A choice is a preference, not a gate (Nil,
 * 2026-10-26: "they are keeps, just lower priority. even the 'drops' can be
 * used if they fit your creative direction"). The director prefers best,
 * then ok. POST /api/daily/direct allows a disliked sound and adds one line
 * for each one to the list's summary, which the dashboard shows (routes.mjs).
 *
 * CLAIM RISK IS NOT TASTE. A sound that meme-sounds.md rates as a high claim
 * risk (its MEME_SOURCE_NOTES note) keeps its level, but `direct` refuses it
 * unless the director accepts it on purpose (Wall Game Director,
 * 2026-10-26).
 *
 * TWO SOUNDS ARE DEFAULTS. The VS card and the finish play
 * DEFAULT_SLOT_SOUNDS (edl.mjs) unless the director's list names its own
 * (vsSound, finishSound). The page labels those rows.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MEME_SOUNDS,
  MEME_FAMILIES,
  MEME_SOURCE_NOTES,
  memeFamily,
  memeGain,
  memeLevel,
  oneSoundWith,
} from "../meme-sounds.mjs";
import {
  DEFAULT_SLOT_SOUNDS,
  REWIND_SOUND,
  endingSoundKeys,
  eventSoundKeys,
} from "../edl.mjs";
import { currentVet, writeAtomic, StepRefused } from "./store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const MEME_DIR = resolve(HERE, "../../../assets/meme-sounds");

/** What the page calls each slot of DEFAULT_SLOT_SOUNDS. */
const SLOT_NAMES = { vsSound: "the VS card", finishSound: "the finish" };

/**
 * key -> the slots it is the default of, in words ("the VS card and the
 * finish"), for the keys that are a default.
 * @returns {Record<string, string>}
 */
export const defaultSlots = () => {
  /** @type {Record<string, string[]>} */
  const slots = {};
  for (const [slot, key] of Object.entries(DEFAULT_SLOT_SOUNDS)) {
    slots[key] = [...(slots[key] ?? []), SLOT_NAMES[slot]];
  }
  return Object.fromEntries(
    Object.entries(slots).map(([key, names]) => [key, names.join(" and ")]),
  );
};

/** The levels, best first. "ok" is a sound with no choice, so it is not saved. */
export const CHOICES = ["best", "ok", "disliked"];

/**
 * The names of the first page (keep or drop), until 2026-10-26. A file that
 * has them is written once with the new names when the app opens it.
 */
const RENAMED = { keep: "best", drop: "disliked" };

const known = (key) => Object.hasOwn(MEME_SOUNDS, key);

/** The note of a sound rated a high claim risk, or null. */
export const claimRisk = (key) => {
  const note = Object.hasOwn(MEME_SOURCE_NOTES, key)
    ? MEME_SOURCE_NOTES[key]
    : null;
  return note?.startsWith("high claim risk") ? note : null;
};

/**
 * The sounds Nil retired: no new list may play one, whatever its moment
 * (a preference on /daily/sounds only marks a sound disliked, which is
 * allowed). key -> why.
 * @type {Record<string, string>}
 */
export const RETIRED_SOUNDS = {
  "tick-1":
    'retired by Nil (2026-10-31, the revise of v-2026-10-31-6: "loud and annoying and doesn\'t make sense")',
};

/** Why the sound `key` is retired, or null. */
export const retired = (key) =>
  Object.hasOwn(RETIRED_SOUNDS, key) ? RETIRED_SOUNDS[key] : null;

/**
 * Where a validated edit decision list plays a sound: [where, key] for each
 * slot of DEFAULT_SLOT_SOUNDS, for each event with a sound and for the
 * ending's own sound.
 */
export const soundUses = (edl) => [
  ...Object.keys(DEFAULT_SLOT_SOUNDS).map((slot) => [slot, edl[slot]]),
  ...edl.events.flatMap((e) =>
    eventSoundKeys(e).map((key) => [`ply ${e.ply}`, key]),
  ),
  ...endingSoundKeys(edl).map((key) => [`the ${edl.ending} ending`, key]),
];

/** The choices, kept in `<root>/sound-picks.json`. */
export const openSoundPicks = (root) => {
  const path = join(root, "sound-picks.json");

  if (existsSync(path)) {
    const all = JSON.parse(readFileSync(path, "utf8"));
    const old = Object.values(all).filter((p) =>
      Object.hasOwn(RENAMED, p.choice),
    );
    if (old.length) {
      for (const p of old) p.choice = RENAMED[p.choice];
      writeAtomic(path, JSON.stringify(all, null, 2) + "\n");
    }
  }

  /**
   * key -> {choice, at}. A key no longer in the table is left out.
   * @returns {Record<string, { choice: string, at: string }>}
   */
  const read = () => {
    if (!existsSync(path)) return {};
    const all = JSON.parse(readFileSync(path, "utf8"));
    return Object.fromEntries(Object.entries(all).filter(([k]) => known(k)));
  };

  /** Set a choice; "ok" clears it. */
  const set = (key, choice) => {
    if (typeof key !== "string" || !known(key)) {
      throw new StepRefused(`sound ${JSON.stringify(key)} is not known`);
    }
    if (!CHOICES.includes(choice)) {
      throw new StepRefused(`a choice is ${CHOICES.join(", ")}`);
    }
    const picks = read();
    if (choice === "ok") delete picks[key];
    else picks[key] = { choice, at: new Date().toISOString() };
    writeAtomic(path, JSON.stringify(picks, null, 2) + "\n");
    return picks;
  };

  const disliked = () =>
    Object.entries(read())
      .filter(([, p]) => p.choice === "disliked")
      .map(([k]) => k);

  return { path, read, set, disliked };
};

/**
 * Every sound, in table order, with its level in a video, its choice, its
 * source note and the slots it is the default of, if any.
 */
export const soundList = (picks, dir = MEME_DIR, defaults = defaultSlots()) =>
  Object.entries(MEME_SOUNDS).map(([key, { lufs, truePeak }]) => {
    const family = memeFamily(key);
    return {
      key,
      family,
      moment: MEME_FAMILIES[family] ?? null,
      lufs,
      truePeak,
      gain: memeGain(key),
      level: memeLevel(key),
      choice: picks[key]?.choice ?? "ok",
      note: MEME_SOURCE_NOTES[key] ?? null,
      claimRisk: claimRisk(key) !== null,
      retired: retired(key),
      defaultFor: defaults[key] ?? null,
      file: existsSync(join(dir, `${key}.mp3`)),
    };
  });

/** The clip's path, or null for a key that is not in the table. */
export const soundFile = (key, dir = MEME_DIR) =>
  typeof key === "string" && known(key) ? join(dir, `${key}.mp3`) : null;

export const SOUNDS_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Wall Game meme sounds</title>
<style>
  body { font-family: system-ui, sans-serif; background: #0b0f1c; color: #e2e8f0;
         margin: 0; padding: 28px 16px; display: flex; justify-content: center; }
  main { width: 100%; max-width: 760px; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 22px 0 8px; color: #cbd5e1; }
  .sub { color: #94a3b8; font-size: 13px; margin: 0 0 16px; }
  .box { padding: 6px 14px; border-radius: 8px; background: #121a2e; border: 1px solid #334155;
         font-size: 14px; line-height: 1.5; }
  .row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid #1e293b; }
  .row:last-child { border-bottom: 0; }
  .key { font-family: ui-monospace, monospace; min-width: 96px; }
  .lvl { color: #94a3b8; font-size: 12px; flex: 1; }
  button { padding: 5px 12px; font-size: 13px; font-weight: 700; border-radius: 6px; cursor: pointer;
           border: 1px solid #334155; background: #0b1222; color: #e2e8f0; }
  button.play { background: #ff8c42; color: #1a1005; border-color: #ff8c42; min-width: 64px; }
  button.best.on { background: #166534; border-color: #22c55e; }
  button.ok.on { background: #334155; border-color: #94a3b8; }
  button.disliked.on { background: #7f1d1d; border-color: #ef4444; }
  .err { color: #fca5a5; font-size: 12px; }
  .note { display: block; font-size: 12px; color: #fbbf24; }
  .slot { display: block; font-size: 12px; color: #93c5fd; }
  button[disabled] { opacity: .4; cursor: default; }
  a { color: #ff8c42; } .muted { color: #64748b; font-size: 12px; }
</style></head>
<body><main>
  <h1>Meme sounds</h1>
  <p class="sub">Each sound plays at its level in a video. The director prefers your best sounds, then ok.
    It uses a disliked one only when it fits the moment clearly better, and tells you why.
    <a href="/daily">Daily video</a></p>
  <div id="sum" class="muted"></div>
  <div id="list"></div>
  <p class="muted">The level is the loudest 400 ms after the video's gain, in LUFS.
    The music and moves sat near -22 in a render measured 2026-10-26. A video plays the scared sounds and the VS card 3 dB lower.</p>
<script>
  // Built with textContent only, as on the other pages of this app.
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag);
    if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = String(text); return n; };

  let ctx = null, playing = null;
  const buffers = new Map();
  const play = async (s, button) => {
    // A browser starts audio only after a click, so the context starts here.
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") await ctx.resume();
    if (playing) { playing.stop(); }
    let buf = buffers.get(s.key);
    if (!buf) {
      const r = await fetch("/api/daily/sounds/file?key=" + encodeURIComponent(s.key));
      if (!r.ok) { button.textContent = "missing"; return; }
      try { buf = await ctx.decodeAudioData(await r.arrayBuffer()); }
      catch { button.textContent = "error"; return; }
      buffers.set(s.key, buf);
    }
    const src = ctx.createBufferSource(); src.buffer = buf;
    const gain = ctx.createGain(); gain.gain.value = s.gain;
    src.connect(gain).connect(ctx.destination);
    src.onended = () => { if (playing === src) playing = null; };
    playing = src; src.start();
  };

  const choose = async (key, choice) => {
    const r = await fetch("/api/daily/sounds", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ key, choice }) });
    if (!r.ok) { $("sum").replaceChildren(el("span", "err", (await r.json()).error || "could not save")); return; }
    load();
  };

  const render = (sounds) => {
    const count = (c) => sounds.filter((s) => s.choice === c).length;
    $("sum").textContent = count("best") + " best, " + count("ok") + " ok, " +
      count("disliked") + " disliked, of " + sounds.length;
    const list = $("list"); list.replaceChildren();
    const families = [...new Set(sounds.map((s) => s.family))];
    for (const f of families) {
      const members = sounds.filter((s) => s.family === f);
      list.append(el("h2", null, f + (members[0].moment ? " - " + members[0].moment : "")));
      const box = el("div", "box");
      for (const s of members) {
        const row = el("div", "row");
        const p = el("button", "play", s.file ? "Play" : "missing");
        p.disabled = !s.file;
        p.onclick = () => play(s, p);
        const db = 20 * Math.log10(s.gain);
        const lvl = el("span", "lvl", s.level.toFixed(1) + " LUFS (gain " + (db >= 0 ? "+" : "") + db.toFixed(1) + " dB)");
        if (s.defaultFor) lvl.append(el("span", "slot", "Default on " + s.defaultFor + ", when the list names no other sound."));
        if (s.note) lvl.append(el("span", "note", s.note));
        const levels = [["best", "Best"], ["ok", "OK"], ["disliked", "Disliked"]].map(([c, label]) => {
          const b = el("button", c + (s.choice === c ? " on" : ""), label);
          b.onclick = () => choose(s.key, c);
          return b;
        });
        row.append(p, el("span", "key", s.key), lvl, ...levels);
        box.append(row);
      }
      list.append(box);
    }
  };

  const load = async () => render(await (await fetch("/api/daily/sounds")).json());
  load();
</script></main></body></html>`;

/**
 * Sound repeats across videos (Nil, CASES C33: "you reuse the same laugh
 * effect and the same 'oh no' a lot"; Wall Game Director, 2026-10-31). An
 * event's sound that is also in REPEAT_LIMIT of the last REPEAT_WINDOW
 * videos made, or a ONE_IN_THREE sound in any of the last
 * ONE_IN_THREE_WINDOW, is a warning in the lint and the list's summary, not
 * a refusal. The finish sound counts as an event's sound does (Wall Game
 * PM, 2026-12-24); the VS sound is left out (a narrated video has none).
 * Two sounds of ONE_SOUND_PAIRS count as one. The same for the pictures
 * (Wall Game Director, 2026-12-24, SCRIPT.md "Pictures vary ACROSS videos":
 * reactor-shock was in 7 of the 10 posted). A RARE_MEMES one has its own rule.
 */
export const REPEAT_WINDOW = 3;
export const REPEAT_LIMIT = 2;
/** In at most 1 video of any 3 in a row: so in none of the last 2. */
export const ONE_IN_THREE_WINDOW = 2;
export const ONE_IN_THREE_SOUNDS = ["laugh-2", "scared-1", "squeak-1"];
/**
 * The memes for at most 1 video of any 5 in a row (Nil, C41: "save it for
 * future videos when the right occassion arises (don't overuse)"; Wall Game
 * Director, 2026-12-26): so in none of the last RARE_WINDOW. A picture and
 * its sound are one meme, with one warning; the rewind of a "replay" ending
 * counts as a flashback's does.
 * @type {{ sounds: string[], pictures: string[] }[]}
 */
export const RARE_MEMES = [
  { sounds: [REWIND_SOUND], pictures: ["flashback"] },
  { sounds: ["eternity-1"], pictures: ["eternity-later"] },
  { sounds: [], pictures: ["gs-math"] },
];
export const RARE_WINDOW = 4;
export const ONE_IN_THREE_PICTURES = ["reactor-shock", "gs-squidward-bm"];
/**
 * The overlays that are no picture of the rule: the two that every such
 * moment had or has (the capture's loading bar, retired 2026-12-28 but still
 * in the lists of older videos; the ending bar), and the resign flag (a
 * resigned game has no other card).
 */
export const UNCOUNTED_PICTURES = [
  "capture-loading",
  "ending-caption",
  "resign-flag",
];
/** The states of a video that is made: approved and after. */
const MADE_STATES = ["approved", "posting", "post-failed", "posted"];

/** The finish sound of a list. */
const finishOf = (edl) => edl.finishSound ?? DEFAULT_SLOT_SOUNDS.finishSound;

/** The meme sounds of a list's events and of its ending, each once. */
const listSounds = (edl) => [
  ...new Set(
    [...edl.events.flatMap(eventSoundKeys), ...endingSoundKeys(edl)].filter(
      (key) => key !== "muted",
    ),
  ),
];

/**
 * The pictures of a list's events, each once: the overlays' assets, a
 * flashback, and each react emoji by itself ("skull emoji").
 */
const eventPictures = (edl) => [
  ...new Set(
    edl.events.flatMap((ev) => {
      if (ev.kind === "react") return [`${ev.emoji} emoji`];
      if (ev.kind === "flashback") return ["flashback"];
      return ev.kind === "overlay" && !UNCOUNTED_PICTURES.includes(ev.asset)
        ? [ev.asset]
        : [];
    }),
  ),
];

/**
 * Whether the item's video is made: approved and after, or finished with
 * its current video's vet passed. Not "in review": that also waits for
 * Wall Game Growth's copy block, and a lint in that gap (yZ, 2026-11-17
 * 10:18 UTC: vetted 10:16, copy 10:19) took an older video instead
 * (board task a826774b). A test render or a preview is never an item's
 * vetted video.
 */
export const videoMade = (it) =>
  MADE_STATES.includes(it.state) ||
  (it.state === "finished" && currentVet(it)?.verdict === "pass");

/**
 * @typedef {{ id: string, sounds: string[], pictures: string[], finish: string }} RecentVideo
 */

/**
 * The last videos made (videoMade), as many as the longest window needs,
 * newest render first, with their sounds (listSounds), pictures and finish
 * sound; never the item itself.
 * @param {any[]} items store.items()
 * @param {string | null} exceptId the item being directed or linted, if any
 * @returns {RecentVideo[]}
 */
export const recentVideos = (items, exceptId) =>
  items
    .filter(
      (it) =>
        it.id !== exceptId && it.edl && it.render?.finishedAt && videoMade(it),
    )
    .sort((a, b) => (a.render.finishedAt < b.render.finishedAt ? 1 : -1))
    .slice(0, Math.max(REPEAT_WINDOW, RARE_WINDOW))
    .map((it) => ({
      id: it.id,
      sounds: listSounds(it.edl.doc),
      pictures: eventPictures(it.edl.doc),
      finish: finishOf(it.edl.doc),
    }));

/** What a recent video has of `field`: its finish is one of its sounds. */
const keysOf = (r, field) =>
  field === "sounds" ? [...new Set([...r.sounds, r.finish])] : r.pictures;

/** What a list or a recent video has of a rare meme, sounds first. */
const rareIn = (meme, { sounds, pictures }) => [
  ...meme.sounds.filter((key) => sounds.includes(key)),
  ...meme.pictures.filter((key) => pictures.includes(key)),
];

/**
 * The rare memes that the last RARE_WINDOW videos have, each with those
 * videos: "id with its keys".
 * @param {RecentVideo[]} recent newest first
 */
const rareRepeats = (recent) =>
  RARE_MEMES.map((meme) => ({
    meme,
    ids: recent
      .slice(0, RARE_WINDOW)
      .map((r) => ({ id: r.id, keys: rareIn(meme, r) }))
      .filter(({ keys }) => keys.length > 0)
      .map(({ id, keys }) => `${id} with ${keys.join(" + ")}`),
  })).filter(({ ids }) => ids.length > 0);

/** The other keys that count as the same one as `key`. */
const sameAs = (key, field) => (field === "sounds" ? oneSoundWith(key) : []);

/**
 * The window in words, for the director's script: each of the last videos
 * with its sounds and pictures, then the ones that are out (repeatOf). A
 * sound can be out and in none of them: two that count as one with it are (ONE_SOUND_PAIRS).
 * @param {RecentVideo[]} recent
 */
export const windowLines = (recent) => {
  const words = (list) => list.join(" ") || "none";
  const out = (field, oneInThree) =>
    words(
      [
        ...new Set(
          recent
            .flatMap((r) => keysOf(r, field))
            .flatMap((key) => [key, ...sameAs(key, field)]),
        ),
      ]
        .filter((key) => repeatOf(key, recent, field, oneInThree) !== null)
        .concat(rareRepeats(recent).flatMap(({ meme }) => meme[field])),
    );
  return [
    ...recent.map(
      (r) =>
        `${r.id}: ${words(r.sounds)}; finish ${r.finish} / ${words(r.pictures)}`,
    ),
    `OUT, sounds: ${out("sounds", ONE_IN_THREE_SOUNDS)}; pictures: ${out("pictures", ONE_IN_THREE_PICTURES)}`,
  ];
};

/**
 * How `key` repeats the last videos, in words, or null when it does not.
 * @param {string} key
 * @param {RecentVideo[]} recent newest first
 * @param {"sounds" | "pictures"} field
 * @param {string[]} oneInThree the keys for at most 1 video of any 3
 */
const repeatOf = (key, recent, field, oneInThree) => {
  // RARE_MEMES have one rule, their own (rareRepeats).
  if (RARE_MEMES.some((m) => m[field].includes(key))) return null;
  const same = [key, ...sameAs(key, field)];
  const found = (r) => keysOf(r, field).filter((k) => same.includes(k));
  const has = (r) => found(r).length > 0;
  /** The videos, each with the sound it has when that is another one. */
  const ids = (list) =>
    list
      .map((r) =>
        found(r).includes(key)
          ? r.id
          : `${r.id} with ${found(r).join(", ")}, one sound with it`,
      )
      .join("; ");
  const window = recent.slice(0, REPEAT_WINDOW);
  const inLast = window.filter(has);
  if (inLast.length >= REPEAT_LIMIT) {
    return `is also in ${inLast.length} of the last ${window.length} videos (${ids(inLast)})`;
  }
  const inNewest = recent.slice(0, ONE_IN_THREE_WINDOW).filter(has);
  if (oneInThree.includes(key) && inNewest.length > 0) {
    return `goes in at most 1 video of any 3 in a row, and it is in ${inNewest.length} of the last ${ONE_IN_THREE_WINDOW} (${ids(inNewest)})`;
  }
  return null;
};

/**
 * One warning for each sound (the finish too), each picture and each rare
 * meme of the list that the last videos repeat (recentVideos, newest first).
 * @param {{ events: any[], finishSound?: string, ending?: string }} edl
 * @param {RecentVideo[]} recent
 */
export const repeatedMemeNotes = (edl, recent) => [
  ...rareRepeats(recent).flatMap(({ meme, ids }) => {
    const mine = rareIn(meme, {
      sounds: listSounds(edl),
      pictures: eventPictures(edl),
    });
    return mine.length > 0
      ? [
          `WARNING: ${mine.join(" + ")}: at most 1 video of any 5 in a row, and it is in ${ids.length} of the last ${RARE_WINDOW} (${ids.join("; ")}): Nil: "don't overuse" (C41); take another meme or ending`,
        ]
      : [];
  }),
  ...[...new Set([...listSounds(edl), finishOf(edl)])].flatMap((key) => {
    const how = repeatOf(key, recent, "sounds", ONE_IN_THREE_SOUNDS);
    return how
      ? [
          `WARNING: ${key} ${how}: Nil hears the repeat (C33); pick another sound`,
        ]
      : [];
  }),
  ...eventPictures(edl).flatMap((key) => {
    const how = repeatOf(key, recent, "pictures", ONE_IN_THREE_PICTURES);
    return how
      ? [
          `WARNING: the picture ${key} ${how}: take ANOTHER picture that fits the move, never fewer memes (SCRIPT.md, "Pictures vary ACROSS videos"; a revise keeps what Nil saw and did not flag)`,
        ]
      : [];
  }),
];
