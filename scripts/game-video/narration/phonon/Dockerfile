# The Phonon narrator's image (../README.md): only the Python packages that
# speak, each at one version and hash, on a base pinned by digest. It holds
# no weights and no script of ours: narrate.mjs mounts the weights read-only
# and gives the script and the job on each run, with no network.
#
#   docker build -t wallgame-narrator:1 scripts/game-video/narration/phonon
#
# A new image gets a new number, here and in narration.mjs PHONON_MODEL.image.
FROM python:3.12.16-slim-trixie@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
COPY requirements.txt /requirements.txt
RUN pip install --no-cache-dir --no-deps --only-binary :all: --require-hashes \
      --extra-index-url https://download.pytorch.org/whl/cpu \
      -r /requirements.txt \
  && pip check
USER 65534:65534
