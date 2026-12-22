"""phonon.py < job.json, in the image of this folder's Dockerfile

Speaks each line of a narration job (narration.mjs phononJob) with Phonon
31M, from the weights at /m (read-only), and writes /out/<key>.wav: the
speech alone (the first to the last 20 ms frame over -40 dBFS RMS, as
tts.py cuts it), 24 kHz mono float. narrate.mjs runs it, checks the weights
first and sets the level after.
"""
import json
import sys

import numpy as np
import soundfile as sf
import torch
from safetensors.torch import load_file
from transformers import AutoProcessor, GradiumPhononTTSForConditionalGeneration

job = json.load(sys.stdin)
torch.set_num_threads(job["threads"])
processor = AutoProcessor.from_pretrained("/m", local_files_only=True)
model = GradiumPhononTTSForConditionalGeneration.from_pretrained(
    "/m", local_files_only=True, use_safetensors=True
).eval()
voice = load_file("/m/" + job["voice"])["speaker_wavs"][0].T.float()
for line in job["lines"]:
    # One seed per line, so a line sounds the same whatever comes before it.
    torch.manual_seed(job["seed"])
    chat = [
        {
            "role": "user",
            "content": [{"type": "audio"}, {"type": "text", "text": line["text"]}],
        }
    ]
    inputs = processor.apply_chat_template(
        chat,
        tokenize=True,
        return_dict=True,
        add_generation_prompt=True,
        processor_kwargs={"audio_prompt_latents": [voice]},
    )
    with torch.inference_mode():
        out = model.generate(**inputs)
        audio = processor.decode(out.audio_latents, out.audio_latents_mask)
    raw = f"/tmp/{line['key']}.wav"
    processor.save_audio(audio, raw)
    samples, rate = sf.read(raw, dtype="float64")
    n = int(rate * 0.02)
    rms = np.array(
        [np.sqrt(np.mean(samples[i : i + n] ** 2) + 1e-12) for i in range(0, len(samples) - n, n)]
    )
    loud = np.nonzero(20 * np.log10(rms) > -40)[0]
    if len(loud) == 0:
        sys.exit(f"line {line['key']} has no speech over -40 dBFS")
    speech = samples[loud[0] * n : (loud[-1] + 1) * n]
    sf.write(f"/out/{line['key']}.wav", speech.astype(np.float32), rate, subtype="FLOAT")
