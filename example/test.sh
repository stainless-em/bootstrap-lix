#!/usr/bin/env bash
set -euo pipefail
cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null
time bash -c 'docker run -it --rm -v "${PWD}/../dist:/app/dist:ro" -v "${PWD}:/app:ro" --workdir /app node:alpine /app/in-container.sh 2>&1 | tee /dev/stderr | grep "Lix, like Nix" >/dev/null'
