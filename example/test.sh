#!/usr/bin/env bash
set -euo pipefail
cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null
time bash -c 'docker run -it --rm -v "${PWD}/../dist:/app/dist:ro" -v "${PWD}/../flake.nix:/app/flake.nix:ro" -v "${PWD}:/app/example-ro:ro" -v "${PWD}/gitconfig:/home/node/.gitconfig:ro" --workdir /app node:alpine sh -c "apk add sudo git && echo \"node ALL=(ALL) NOPASSWD: ALL\" >/etc/sudoers.d/90-nopasswd-node && chown node /app && sudo -u node /app/example-ro/in-container.sh" 2>&1 | tee /dev/stderr | grep "Lix, like Nix" >/dev/null'
