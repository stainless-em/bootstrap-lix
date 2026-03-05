#!/usr/bin/env sh
# shellcheck shell=dash
set -euo pipefail
node dist/index.js
# shellcheck disable=SC1090
. ~/.profile
nix --version