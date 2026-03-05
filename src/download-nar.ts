import { cacheDecompressFile, cacheGetFile, cacheGetNARInfo } from "./cache.ts";
import { readNar } from "./nar.ts";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

const { createWriteStream } = process.getBuiltinModule("node:fs");
const { chmod, mkdir, stat, symlink } =
  process.getBuiltinModule("node:fs/promises");
const { Readable } = process.getBuiltinModule("node:stream");
const { pipeline } = process.getBuiltinModule("node:stream/promises");

const narPromises = new Map<string, Promise<string>>();
export function downloadFromCache(
  cacheBase: string,
  name: string,
  skipRefs?: boolean,
): Promise<string> {
  const hash = name.split("-")[0]!;
  const key = cacheBase + "/" + hash;

  const cached = narPromises.get(key);
  if (cached) return cached;

  const promise = (async (): Promise<string> => {
    console.error(
      "copying path '/nix/store/" + name + "' from '" + cacheBase + "'...",
    );

    const narInfo = await cacheGetNARInfo(cacheBase, hash);

    const deps = skipRefs
      ? Promise.resolve()
      : Promise.all(
          narInfo.references
            .filter((dep) => dep.split("-")[0] !== hash) // skip self-references
            .map((e) => downloadFromCache(cacheBase, e)),
        );
    deps.catch(() => {});

    const compressedResponse = await cacheGetFile(cacheBase, narInfo);
    const narResponse = await cacheDecompressFile(compressedResponse, narInfo);

    for await (const file of readNar(narResponse, narInfo.path!)) {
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

    await deps;

    return narInfo.path!;
  })();

  narPromises.set(key, promise);

  return promise;
}
