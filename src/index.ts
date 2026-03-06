const substituters = ["https://cache.nixos.org"];
const trustedPublicKeys = [
  "cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY=",
];

import { downloadClosure } from "./download-nar.ts";

const { spawn } = process.getBuiltinModule("node:child_process");
const { join } = process.getBuiltinModule("node:path");
const { writeFile, readFile, appendFile, stat } =
  process.getBuiltinModule("node:fs/promises");
const { userInfo } = process.getBuiltinModule("node:os");

async function sh(statics: TemplateStringsArray, ...rest: string[]) {
  const interpolated = new Map();
  for (const r of rest) {
    if (interpolated.has(r)) continue;
    interpolated.set(r, "INTERPOLATED_" + interpolated.size);
  }
  const child = spawn(
    "sh",
    [
      "-c",
      statics.reduce(
        (acc, s, i) => acc + (i ? interpolated.get(rest[i - 1]) : "") + s,
        "",
      ),
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        ...Object.fromEntries(
          [...interpolated.entries()].map(([k, v]) => [v, k]),
        ),
      },
    },
  );
  await new Promise((resolve) => child.once("close", resolve));
  if (child.exitCode !== 0) {
    throw new Error("child exited with code " + child.exitCode);
  }
}

async function getBootNixPath() {
  const bootstrapString = (await readFile("flake.nix", "utf-8")).match(
    /"bootstrap-lix:({(?:[^"$\\]|\$(?!\{)|\\.)*)"/,
  );
  if (!bootstrapString?.[1]) {
    throw new Error("didn't find bootstrap-lix string in flake.nix");
  }
  const bootstrapJSON = JSON.parse(
    bootstrapString[1].replace(
      /\\(.)/g,
      (_, e: string) => ({ r: "\r", n: "\n", t: "\t" })[e] ?? e,
    ),
  );
  const currentSystem =
    { arm64: "aarch64", x64: "x86_64" }[process.arch + ""] +
    "-" +
    process.platform;
  return bootstrapJSON[currentSystem].split("/").at(-1);
}

const BOOT_NIX = await getBootNixPath();

// Clean up nix in case we failed and are retrying, then recreate the directories
// and change their ownership to the runner user.

const NIX_USER = userInfo().username;
await sh`
  sudo \
    --preserve-env=${NIX_USER} \
    sh \
      -c \
      'rm -rf /nix /etc/nix && mkdir -p /nix/var/nix /etc/nix && chown -R "$${NIX_USER}" /nix && chown -R "$${NIX_USER}" /etc/nix'
`;

// Place the Nix configuration in `/etc/nix/nix.conf`
await writeFile(
  "/etc/nix/nix.conf",
  `
build-users-group =
experimental-features = nix-command flakes
bash-prompt-prefix = (nix:$name)\\040
max-jobs = auto
substituters = ${substituters.join(" ")}
trusted-public-keys = ${trustedPublicKeys.join(" ")}\
${process.env.GITHUB_ACCESS_TOKEN ? "\naccess-tokens = github.com=" + process.env.GITHUB_ACCESS_TOKEN : ""}
`,
);

// Copy BOOT_NIX's closure from CACHE
const path = await downloadClosure(BOOT_NIX, {
  skipReferences: true,
  substituters,
  trustedPublicKeys,
});

// Setup the default Nix profile
const lixFromFlake =
  "_: let lock = builtins.fromJSON (builtins.readFile ./flake.lock); in (import ((builtins.fetchTree lock.nodes.${lock.nodes.root.inputs.nixpkgs}.locked).outPath) {}).lix";
await sh`
  "$${join(path, "bin/nix-env")}" \
    --log-format bar-with-logs \
    -i \
    -E "$${lixFromFlake}"
`;
const { HOME, USER, GITHUB_PATH, GITHUB_ENV } = process.env;

// Configure the shell profiles
for (const file of [
  ".bash_profile",
  ".bashrc",
  ".profile",
  ".zshenv",
  ".zshrc",
]) {
  await appendFile(
    join(HOME!, file),
    `USER="\${USER:-"$(whoami)"}"\n` +
      `. ~/.nix-profile/etc/profile.d/nix.sh\n`,
  );
}

const NIX_SSL_CERT_FILE = process.env.NIX_SSL_CERT_FILE ?? "/etc/ssl/cert.pem";

if (GITHUB_PATH && GITHUB_ENV) {
  await appendFile(GITHUB_PATH, `${HOME}/.nix-profile/bin\n`);
  await appendFile(
    GITHUB_ENV,
    `NIX_PROFILES=/nix/var/nix/profiles/default ${HOME}/.nix-profile\n`,
  );
  await appendFile(
    GITHUB_ENV,
    `NIX_USER_PROFILE_DIR=/nix/var/nix/profiles/per-user/${USER}\n`,
  );
  if (
    await stat(NIX_SSL_CERT_FILE).then(
      () => true,
      () => false,
    )
  ) {
    await appendFile(GITHUB_ENV, `NIX_SSL_CERT_FILE=${NIX_SSL_CERT_FILE}\n`);
  }
}
