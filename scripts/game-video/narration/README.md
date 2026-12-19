# The AI narrator

A daily video can have a narrator (C103; Nil, 2026-12-18, ask 2cff0f2e:
"Voice A (the female one) on new videos"). The edit list's `narration`
holds the lines (edl.mjs); `../narration.mjs` places them, finds the
faults that stop a list, and gives the mix and the record.

## The model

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
