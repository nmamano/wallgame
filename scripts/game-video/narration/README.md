# The AI narrator

A daily video can have a narrator (C103; Nil, 2026-12-18, ask 2cff0f2e:
"Voice A (the female one) on new videos"). The edit list's `narration`
holds the lines and its `narrator` the voice (edl.mjs); `../narration.mjs`
places the lines, finds the faults that stop a list, and gives the mix and
the record.

## Sulafat: every new list

Nil's pick of 2026-12-27, for all videos from then on.

- The voice Sulafat of Google's Gemini TTS (model gemini-3.8-flash-tts), a
  stock voice of a paid service. No tool in this repo calls Google: the
  Wall Game Director makes each line, hears it, cuts it to its speech (no
  scoff, no breath) and stores it:
  `node scripts/game-video/narration/narrate.mjs --take cut.wav --narrator
sulafat --text "the line, as in the list"`. That sets the take to
  `NARRATION_LINE_LUFS` under `NARRATION_PEAK_DBFS`, as a Phonon line, and
  names it by its key. `--replace` puts it in the place of an older take,
  which stays beside it as `<key>.wav.old-<time>`.
- The key (`narrationKey`) hashes the model, the voice, the style version
  (`TAKEN_VOICES`), the level and the words. Raise the style version when
  the words that ask for the way of speaking change.
- A take cannot be made again from its key, so the speech cache is the only
  copy that a render reads: keep the takes also outside it.
- A list with a missing take stops with the line's words and file name.
  It never takes another voice.

## Phonon: older lists with a `narrator`

Nil's pick of 2026-12-22 (ask 037b1f53), with other voices for variety.

- Phonon 31M (gradium/phonon-31m-en, with the codec gradium/phonon-mimi and
  the voices of gradium/phonon-voices), license Apache-2.0 (the model card,
  read on 2026-12-21, allows commercial use).
- The voices: zoey, juniper, harper, delia, marlowe, brooklyn, hadley, in
  the order the videos take them. They are stock voices; Gradium says that
  all were made with its Voice Design and none is a recording of a real
  person. There is no voice clone. Not known: the origin of the training
  data.
- Every file is pinned by sha256 in narration.mjs (`PHONON_MODEL`,
  `PHONON_VOICES`) and checked before each new line is made. The weights
  are safetensors, in `~/nil/wallgame-video-tts/phonon` (140 MB, not in
  git). `node scripts/game-video/narration/fetch-phonon.mjs` fills the
  folder from the pinned revisions. One file differs from its original:
  `processor_config.json` names the mounted folder for the codec, as the
  container has no network.
- It runs in the image `wallgame-narrator:2` (`phonon/Dockerfile`: the base
  by digest, every package at one version and hash), which holds no weights
  and no code of ours. Build it with
  `docker build -t wallgame-narrator:2 scripts/game-video/narration/phonon`.
  The box's Docker cleanup keeps every tag of `wallgame-narrator`: delete an
  old version by hand, so that at most 2 stay. Never tag it `latest`.
- narrate.mjs starts the container with its limits: no network, no root, no
  capability, a read-only root, 3 CPUs at low weight, 4 GB, the weights
  read-only and one empty folder to write to.
- Each line is drawn from seed 7 on 3 threads, as the samples were, so the
  same line makes the same bytes in the same image version. Phonon has no
  speed control.
- Image 2 (torch 2.15, 2026-12-30) makes a new take of each line, so an old
  list that is rendered again does not sound the same as its posted video.
  Compared on 2026-12-30 with image 1, two lines each of zoey, harper and
  marlowe: the same words, pitch within 3 Hz, length within 0.2 s, and a
  small difference in rhythm. This was by measures and sound pictures, not
  by ear. Not compared: juniper, delia, brooklyn and hadley.
- Then ffmpeg sets each line to `NARRATION_LINE_LUFS`, the median of the
  33 af_heart lines made until 2026-12-22, under the same peak limit.
- When it cannot speak (no image, a wrong hash, a time-out), the job stops
  with the reason. It never takes another voice: the director decides.

## Kokoro: a list with no `narrator`

- Kokoro-82M (hexgrad), license Apache-2.0 (the model card, read on
  2026-12-17; a copy is `assets/narration/card-README.md`, sha256
  91dcabced89db6f1...).
- The files are the ONNX conversion of the same weights by
  thewh1teagle/kokoro-onnx (MIT), release model-files-v1.0. They are
  pinned by sha256 in `NARRATION_MODEL` (narration.mjs) and checked before
  each new line is made:
  - `kokoro-v1.0.onnx` 7d5df8ecf7d4b187...
  - `voices-v1.0.bin` bca610b8308e8d99...
- The voice is af_heart, a built-in stock voice (the model card's grade
  A). There is no voice clone.
- The runtime is kokoro-onnx 0.6.1 and onnxruntime 1.32.0 (MIT), with the
  espeak-ng phonemizer that espeakng-loader bundles (GPL-3: a tool that
  runs, not a part of the output).

## Where it runs

Only on the office box (auntie-2). The 4090 runs no TTS and keeps no
model: render-4090.mjs makes the speech with `narrate.mjs` before it sends
a job, and sends the WAV files in the job folder (`--narration-dir`).

- The model files are in `assets/narration/` of the main checkout
  (gitignored, 340 MB). A worktree or the release checkout links that
  folder to the main checkout's, as with `assets/meme-sounds/`.
- The venv is `~/nil/wallgame-video-tts/venv`, made from
  `requirements.txt` (every package pinned).
- The speech cache is `~/nil/wallgame-video-tts/speech/<key>.wav`. A key is
  a hash of the model files, the voice, the level, the words and the speed
  (narration.mjs `narrationKey`), so a line is made once. The same line
  makes the same bytes (checked 2026-12-18).

## A hand lint on the 4090 kit

```
node scripts/game-video/narration/narrate.mjs --edl /tmp/x.json --out /tmp/narr-x
scp /tmp/narr-x/*.wav <4090>:/tmp/narr-x/
bun scripts/game-video/render-game-video.mjs --edl /tmp/x.json --cache <capture cache> \
  --from-cache --lint --narration-dir /tmp/narr-x
```

`RESULT.lint.narration` gives each line's start and end in the video.
