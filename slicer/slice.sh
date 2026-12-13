#!/bin/bash
# Slice an STL for the Kobra X with the OrcaSlicer CLI inside a Docker container.
# Usage: ORCA_DIR=/path/to/extracted/OrcaSlicer ./slice.sh <workdir> <model.stl>
#   <workdir> must contain machine.json, process.json, filament.json (see resolve_profiles.py).
# Build the image once: docker build -t orca-cli:local slicer/
set -e
W=$(readlink -f "$1"); M=$2
: "${ORCA_DIR:?set ORCA_DIR to the extracted OrcaSlicer AppImage (squashfs-root)}"
# --init matters: xvfb-run as PID 1 never returns.
docker run --rm --init -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$ORCA_DIR":/opt/orca:ro -v "$W":/work orca-cli:local \
  xvfb-run -a /opt/orca/AppRun --load-settings "machine.json;process.json" --load-filaments filament.json \
  --arrange 1 --orient 0 --slice 0 --export-statistics --outputdir out "$M"
cat "$W/out/result.json"
