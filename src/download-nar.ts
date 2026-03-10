import { cacheDecompressFile, cacheGetFile, cacheGetNARInfo } from "./cache.ts";
import { readNar } from "./nar.ts";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { verify } from "./verify.ts";
import { decodeNixBase32 } from "./nix-base-32.ts";
import { storePrefix } from "./nar-info.ts";

const { createWriteStream } = process.getBuiltinModule("node:fs");
const { createHash, timingSafeEqual } = process.getBuiltinModule("node:crypto");
const { join } = process.getBuiltinModule("node:path");
const { chmod, mkdir, stat, symlink, rename } =
  process.getBuiltinModule("node:fs/promises");
const { Readable } = process.getBuiltinModule("node:stream");
const { pipeline } = process.getBuiltinModule("node:stream/promises");

const narPromises = new Map<string, Promise<string>>();
export function downloadClosure(
  path: string,
  {
    skipReferences,
    substituters,
    trustedPublicKeys,
  }: {
    skipReferences?: boolean | undefined;
    substituters: string[];
    trustedPublicKeys: string[];
  },
): Promise<string> {
  const hash = path.split("/").at(-1)!.split("-")[0]!;
  const storePath = storePrefix(path);

  const cached = narPromises.get(hash);
  if (cached) return cached;

  const promise = (async (): Promise<string> => {
    for (const cacheBase of substituters) {
      console.error("copying path '" + path + "' from '" + cacheBase + "'...");

      let narInfo;
      try {
        narInfo = await cacheGetNARInfo(cacheBase, path);
      } catch (e) {
        console.warn(
          "failed to copy '" + path + "' from '" + cacheBase + "': " + e,
        );
        continue;
      }

      // verify narinfo signature
      if (await verify(narInfo, trustedPublicKeys)) {
        const deps = skipReferences
          ? Promise.resolve()
          : Promise.all(
              narInfo.references
                .filter((dep) => dep.split("-")[0] !== hash) // skip self-references
                .map((e) =>
                  downloadClosure(e, {
                    skipReferences,
                    substituters,
                    trustedPublicKeys,
                  }),
                ),
            );
        deps.catch(() => {});

        if (narInfo.narHash?.startsWith("sha256:") !== true) {
          throw new Error("expected nar hash to be sha-256");
        }
        const expectedHash = decodeNixBase32(
          narInfo.narHash.slice("sha256:".length),
        );

        const compressedStream = await cacheGetFile(cacheBase, narInfo);
        // calculate actual nar hash as we stream
        const narHasher = createHash("sha256");
        const narStream = (
          await cacheDecompressFile(compressedStream, narInfo)
        ).pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              narHasher.update(chunk);
              controller.enqueue(chunk);
            },
          }),
        );

        const nixTmp = join(storePath, "../var/tmp");
        await mkdir(nixTmp, { recursive: true });
        await mkdir(storePath, { recursive: true });

        // stream nar contents to a staging folder since we can't
        // verify the nar hash until the whole nar is processed
        const stagePath = join(nixTmp, narInfo.path);
        for await (const file of readNar(narStream, stagePath)) {
          switch (file.type) {
            case "regular":
              await pipeline(
                Readable.fromWeb(
                  file.getContents() satisfies ReadableStream<Uint8Array> as NodeReadableStream<Uint8Array>,
                ),
                createWriteStream(file.name),
              );
              if (file.executable) {
                const mode = (await stat(file.name)).mode;
                const execMode = mode | ((mode & 0o444) >> 2);
                await chmod(file.name, execMode);
              }
              break;

            case "directory":
              await mkdir(file.name, { recursive: true });
              break;

            case "symlink":
              await symlink(file.target, file.name);
              break;
          }
        }

        // if the calculated hash matches the hash from the verified narinfo then we are safe
        // to move it into the real nix store!
        if (timingSafeEqual(expectedHash, narHasher.digest())) {
          await rename(stagePath, narInfo.path);

          await deps;

          return narInfo.path;
        } else {
          throw new Error("nar hash did not match narinfo");
        }
      } else {
        throw new Error(
          `signature verification of '${narInfo.path}' from '${cacheBase}' failed!`,
        );
      }
    }
    throw new Error("no substituter had '" + path + "'");
  })();

  narPromises.set(hash, promise);

  return promise;
}
