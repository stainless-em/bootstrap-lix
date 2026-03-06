#!/usr/bin/env sh
# shellcheck shell=dash
set -euo pipefail
cp -r example-ro example
chmod -R +w example 
git init && git add --all && git commit -m example
cd example
node ../dist/index.js
# shellcheck disable=SC1090
. ~/.profile
nix --version
nix run .# -- deno --version
