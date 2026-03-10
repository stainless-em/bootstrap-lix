/*!
 * Modified from nix-cache-view (c) wh0. License: MIT - https://github.com/wh0/nix-cache-view
 */

const int64 = new DataView(new ArrayBuffer(8));
function narReadInt(reader: NARReader): MaybePromise<number> {
  return reader.readInto(int64).then(() => {
    const i = Number(int64.getBigInt64(0, true));
    return i;
  });
}

function narReadU8(reader: NARReader): MaybePromise<Uint8Array> {
  return narReadInt(reader).then((length) => {
    const paddedLength = (length + 7) & -8;
    const u8 = new Uint8Array(paddedLength);
    return reader.readInto(u8).then(() => {
      return u8.subarray(0, length);
    });
  });
}

function narReadString(reader: NARReader) {
  return narReadU8(reader).then((u8) => {
    const str = new TextDecoder().decode(u8);
    return str;
  });
}

function narExpectString(
  reader: NARReader,
  expected: string,
): MaybePromise<void> {
  return narReadString(reader).then((s) => {
    if (s !== expected)
      return Promise.reject(
        new Error(`unexpected '${s}', expected '${expected}'`),
      );
  });
}

type NARGenerator = Generator<
  NARNode | AsyncPromise<void>,
  undefined,
  undefined
>;

function* narReadPairs(
  reader: NARReader,
  handler: (key: string) => NARGenerator,
): NARGenerator {
  const promise = narExpectString(reader, "(");
  if (!promise.sync) yield promise;
  while (true) {
    let k: string | undefined;
    const promise = narReadString(reader).then((v) => {
      k = v;
    });
    if (!promise.sync) yield promise;
    if (k === ")") break;
    yield* handler(k!);
  }
}

function* narReadDirEntry(reader: NARReader, prefix: string): NARGenerator {
  let name: string | undefined;
  yield* narReadPairs(reader, function* (k): NARGenerator {
    switch (k) {
      case "name":
        {
          const promise = narReadString(reader).then((n) => {
            name = n;
          });
          if (!promise.sync) yield promise;
        }
        break;
      case "node":
        if (name) {
          yield* narReadNode(reader, prefix + "/" + name);
        } else {
          throw new Error("expected name to come before node in direntry");
        }
        break;
      default:
        throw new Error(`unrecognized key ${k}`);
    }
  });
}

type NARNode =
  | {
      type: "regular";
      name: string;
      executable: boolean;
      getContents(): ReadableStream<Uint8Array>;
    }
  | { type: "directory"; name: string }
  | { type: "symlink"; name: string; target: string };

function* narReadNode(reader: NARReader, prefix: string): NARGenerator {
  let sawContents = false;
  let node: NARNode | undefined;
  yield* narReadPairs(reader, function* (k): NARGenerator {
    if (sawContents && k !== "entry") {
      throw new Error(
        "expected all file keys to be before contents/entries, saw " + k,
      );
    }
    switch (k) {
      case "type": {
        const promise = narReadString(reader).then((type) => {
          sawContents = false;
          switch (type) {
            case "regular":
              node = {
                type: "regular",
                name: prefix,
                executable: false,
                getContents: null as never,
              };
              break;
            case "symlink":
              node = {
                type: "symlink",
                name: prefix,
                target: null as never,
              };
              break;
            case "directory":
              node = {
                type: "directory",
                name: prefix,
              };
              break;
            default:
              return Promise.reject(new Error("unhandled node type " + type));
          }
        });
        if (!promise.sync) yield promise;
        break;
      }
      case "executable": {
        const promise = narExpectString(reader, "").then(() => {
          if (node?.type !== "regular")
            return Promise.reject(
              new Error("cannot mark " + node?.type + " as executable"),
            );
          node.executable = true;
        });
        if (!promise.sync) yield promise;
        break;
      }
      case "contents":
        {
          if (node?.type !== "regular")
            throw new Error("cannot set contents of " + node?.type);
          sawContents = true;
          let gotContents = false;
          let length: number;
          {
            const promise = narReadInt(reader).then((l) => {
              length = l;
            });
            if (!promise.sync) yield promise;
          }
          node.getContents = () => {
            if (gotContents) {
              throw new Error("contents no longer available");
            }
            gotContents = true;
            return reader.readStream(length!);
          };
          yield node;
          const paddedLength = (length! + 7) & -8;
          if (gotContents) {
            const promise = reader.skip(paddedLength - length!);
            if (!promise.sync) yield promise;
          } else {
            gotContents = true;
            const promise = reader.skip(paddedLength);
            if (!promise.sync) yield promise;
          }
        }
        break;
      case "target":
        {
          const promise = narReadString(reader).then((target) => {
            if (node?.type !== "symlink")
              return Promise.reject(
                new Error("cannot set target of " + node?.type),
              );
            node.target = target;
          });
          if (!promise.sync) yield promise;
        }
        break;
      case "entry":
        if (node?.type !== "directory")
          throw new Error("cannot add entry to " + node?.type);
        if (!sawContents) {
          sawContents = true;
          yield node;
        }
        yield* narReadDirEntry(reader, prefix);
        break;
      default:
        throw new Error(`unrecognized key ${k}`);
    }
  });
  if (node) {
    if (!sawContents) {
      yield node;
    }
  } else {
    throw new Error("didn't see type for node");
  }
}

interface NARReader {
  readInto(view: ArrayBufferView): MaybePromise<void>;
  readStream(byteLength: number): ReadableStream<Uint8Array>;
  skip(byteLength: number): MaybePromise<void>;
}

interface SyncPromise<T> {
  then<TResult1 = T, TResult2 = never>(
    onfulfilled?:
      | ((value: T) => TResult1 | MaybePromise<TResult1>)
      | undefined
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | MaybePromise<TResult2>)
      | undefined
      | null,
  ): MaybePromise<TResult1 | TResult2>;
  sync: true;
}
interface AsyncPromise<T> {
  then<TResult1 = T, TResult2 = never>(
    onfulfilled?:
      | ((value: T) => TResult1 | MaybePromise<TResult1>)
      | undefined
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | MaybePromise<TResult2>)
      | undefined
      | null,
  ): MaybePromise<TResult1 | TResult2>;
  sync?: undefined;
}
type MaybePromise<T> = SyncPromise<T> | AsyncPromise<T>;

const resolveSync: <T>(value: T) => MaybePromise<T> = <T>(value: T) => {
  const thenable: MaybePromise<T> & { sync: true } = {
    then<TResult1 = T, TResult2 = never>(
      onfulfilled?:
        | ((value: T) => TResult1 | MaybePromise<TResult1>)
        | undefined
        | null,
    ): MaybePromise<TResult1 | TResult2> {
      const result = onfulfilled ? onfulfilled(value) : (undefined as never);
      return typeof result === "object" && result && "then" in result
        ? result
        : resolveSync(result);
    },
    sync: true,
  };
  return thenable;
};

export async function* readNar(
  buf: ReadableStream<Uint8Array>,
  prefix: string,
): AsyncGenerator<NARNode> {
  let buffer: Uint8Array | undefined;
  let streamReader = buf.getReader();
  let reading = "";

  // ── Concurrency guard ─────────────────────────────────────────────────────────
  function acquireReading(): void {
    if (reading) throw new Error("already reading:\n" + reading + "\n======");
    reading = new Error().stack!.replace(/^\s*Error.+\n/, "");
  }

  const reader: NARReader = {
    // ── 1. readInto ──────────────────────────────────────────────────────────
    readInto(view: ArrayBufferView): MaybePromise<void> {
      acquireReading();

      const u8 = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

      // Sync fast path: carry-over buffer already has enough bytes
      if (buffer !== undefined && buffer.byteLength >= u8.byteLength) {
        u8.set(buffer.subarray(0, u8.byteLength));
        buffer =
          buffer.byteLength > u8.byteLength
            ? buffer.subarray(u8.byteLength)
            : undefined;
        reading = "";
        return resolveSync(undefined);
      }

      return (async () => {
        try {
          let offset = 0;

          while (offset < u8.byteLength) {
            if (buffer !== undefined && buffer.byteLength > 0) {
              const n = Math.min(buffer.byteLength, u8.byteLength - offset);
              u8.set(buffer.subarray(0, n), offset);
              offset += n;
              buffer = n < buffer.byteLength ? buffer.subarray(n) : undefined;
              continue;
            }

            const { value, done } = await streamReader.read().catch((err) => {
              throw new Error(
                `Stream read error: ${err instanceof Error ? err.message : String(err)}`,
              );
            });

            if (done) {
              throw new Error(
                `Unexpected end of stream: needed ${u8.byteLength} bytes, got ${offset}`,
              );
            }

            const remaining = u8.byteLength - offset;
            if (value.byteLength <= remaining) {
              u8.set(value, offset);
              offset += value.byteLength;
            } else {
              u8.set(value.subarray(0, remaining), offset);
              offset += remaining;
              buffer = value.subarray(remaining);
            }
          }
        } finally {
          reading = "";
        }
      })();
    },

    // ── 2. readStream ─────────────────────────────────────────────────────────
    // Returns a ReadableStream that yields exactly `byteLength` bytes, pulling
    // from the shared buffer/streamReader without loading it all into memory.
    readStream(byteLength: number): ReadableStream<Uint8Array> {
      acquireReading();

      let remaining = byteLength;

      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (remaining === 0) {
            reading = "";
            controller.close();
            return;
          }

          // Drain carry-over buffer first
          if (buffer !== undefined && buffer.byteLength > 0) {
            const n = Math.min(buffer.byteLength, remaining);
            const chunk = buffer.subarray(0, n);
            controller.enqueue(chunk);
            remaining -= n;
            buffer = n < buffer.byteLength ? buffer.subarray(n) : undefined;
            if (remaining === 0) {
              reading = "";
              controller.close();
            }
            return;
          }

          // Pull the next chunk from the underlying stream
          const { value, done } = await streamReader.read().catch((err) => {
            const e = new Error(
              `Stream read error: ${err instanceof Error ? err.message : String(err)}`,
            );
            controller.error(e);
            throw e;
          });

          if (done) {
            const e = new Error(
              `Unexpected end of stream: needed ${byteLength} bytes, ${remaining} still unread`,
            );
            reading = "";
            controller.error(e);
            return;
          }

          if (value.byteLength <= remaining) {
            controller.enqueue(value);
            remaining -= value.byteLength;
            if (remaining === 0) {
              reading = "";
              controller.close();
            }
          } else {
            // Chunk overshoots — enqueue the needed portion, stash the rest
            controller.enqueue(value.subarray(0, remaining));
            buffer = value.subarray(remaining);
            remaining = 0;
            reading = "";
            controller.close();
          }
        },

        cancel() {
          reading = "";
        },
      });
    },

    // ── 3. skip ───────────────────────────────────────────────────────────────
    // Discards exactly `byteLength` bytes without allocating a destination
    // buffer of that size. Only a small window (one chunk at a time) is live.
    skip(byteLength: number): MaybePromise<void> {
      acquireReading();

      let remaining = byteLength;

      // Sync fast path: carry-over buffer already covers the skip
      if (buffer !== undefined && buffer.byteLength >= remaining) {
        buffer =
          buffer.byteLength > remaining
            ? buffer.subarray(remaining)
            : undefined;
        reading = "";
        return resolveSync(undefined);
      }

      return (async () => {
        try {
          // Drain whatever the carry-over buffer holds
          if (buffer !== undefined) {
            remaining -= buffer.byteLength;
            buffer = undefined;
          }

          while (remaining > 0) {
            const { value, done } = await streamReader.read().catch((err) => {
              throw new Error(
                `Stream read error: ${err instanceof Error ? err.message : String(err)}`,
              );
            });

            if (done) {
              throw new Error(
                `Unexpected end of stream: needed to skip ${byteLength} bytes, ${remaining} still unread`,
              );
            }

            if (value.byteLength <= remaining) {
              remaining -= value.byteLength;
            } else {
              buffer = value.subarray(remaining);
              remaining = 0;
            }
          }
        } finally {
          reading = "";
        }
      })();
    },
  };
  await narExpectString(reader, "nix-archive-1");
  for (const value of narReadNode(reader, prefix)) {
    if ("then" in value) {
      if (!("sync" in value)) await value;
    } else {
      yield value;
    }
  }
}
