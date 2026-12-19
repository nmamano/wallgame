"""tts.py MODEL_DIR OUT_DIR < job.json

Speaks each line of a narration job (narration.mjs ttsJob) with Kokoro-82M
and writes OUT_DIR/<key>.wav: the speech alone (the first to the last 20 ms
frame over -40 dBFS RMS), its RMS set to job.rms dBFS and its peak at
job.peak dBFS at most, 24 kHz mono 16-bit. Prints {key: seconds} as one
JSON line. narrate.mjs runs it and checks the model files first.
"""
import json
import os
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

model_dir, out_dir = sys.argv[1], sys.argv[2]
job = json.load(sys.stdin)
os.makedirs(out_dir, exist_ok=True)
kokoro = Kokoro(
    os.path.join(model_dir, "kokoro-v1.0.onnx"),
    os.path.join(model_dir, "voices-v1.0.bin"),
)
done = {}
for line in job["lines"]:
    samples, rate = kokoro.create(
        line["text"], voice=job["voice"], speed=line["speed"], lang=job["lang"]
    )
    samples = np.asarray(samples, dtype=np.float64)
    n = int(rate * 0.02)
    rms = np.array(
        [np.sqrt(np.mean(samples[i : i + n] ** 2) + 1e-12) for i in range(0, len(samples) - n, n)]
    )
    loud = np.nonzero(20 * np.log10(rms) > -40)[0]
    if len(loud) == 0:
        sys.exit(f"line {line['key']} has no speech over -40 dBFS")
    speech = samples[loud[0] * n : (loud[-1] + 1) * n]
    speech = speech * 10 ** ((job["rms"] - 20 * np.log10(np.sqrt(np.mean(speech**2)))) / 20)
    ceiling = 10 ** (job["peak"] / 20)
    if np.abs(speech).max() > ceiling:
        speech = speech * ceiling / np.abs(speech).max()
    final = os.path.join(out_dir, line["key"] + ".wav")
    part = final + ".part"
    sf.write(part, speech.astype(np.float32), rate, subtype="PCM_16", format="WAV")
    os.replace(part, final)
    done[line["key"]] = round(len(speech) / rate, 3)
print(json.dumps(done))
