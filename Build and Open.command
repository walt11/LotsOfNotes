#!/bin/zsh
set -eu
cd -- "${0:A:h}"
python3 scripts/build_mac.py
open "dist/LotsOfNotes.app"
