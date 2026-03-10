// src/fetch.ts
var networkError = /error sending request for url|failed to fetch|network ?error|connection appears to be offline|(fetch|request|load) failed|terminated|connection lost/i;
function shouldRetry(response) {
  const shouldRetryHeader = response.headers.get("x-should-retry");
  if (shouldRetryHeader === "true") return true;
  if (shouldRetryHeader === "false") return false;
  if (response.status === 408) return true;
  if (response.status === 409) return true;
  if (response.status === 429) return true;
  if (response.status >= 500) return true;
  return false;
}
async function fetchOk(url) {
  let res;
  for (let i = 0; i < 5; i++) {
    if (i) {
      await new Promise(
        (resolve) => setTimeout(resolve, Math.floor(2 ** i * 100 * (1 + Math.random() / 2)))
      );
    }
    res = await fetch(url).catch(
      (e) => networkError.test(e + "") ? new Response(e + "", { status: 500 }) : Promise.reject(e)
    );
    if (!res.ok) {
      if (shouldRetry(res)) {
        continue;
      }
      throw new Error("Request failed with status " + res.status);
    }
    return res;
  }
  throw new Error("Request failed with status " + res.status);
}
async function fetchOkText(url) {
  const res = await fetchOk(url);
  return await res.text();
}

// src/nar-info.ts
function narInfoVisitFields(narInfoText, handler) {
  const pattern = /^([^:]*): (.*)\n/gm;
  let m;
  while (m = pattern.exec(narInfoText)) {
    handler(m[1], m[2]);
  }
}
var storePrefix = (s) => s.split("/").slice(0, -1).join("/");
function assertNonNull(object) {
  for (const k in object) {
    if (object[k] === null || object[k] === void 0) {
      throw new Error('expected key "' + k + '" to be present');
    }
  }
  return { ...object };
}
function parseNARInfo(narInfoText, path2) {
  const partialNARInfo = {
    path: null,
    url: null,
    compression: null,
    fileHash: null,
    fileSize: null,
    narHash: null,
    narSize: null,
    references: [],
    deriver: null,
    sigs: []
    // ca: null,
  };
  narInfoVisitFields(narInfoText, (k, v) => {
    switch (k) {
      case "StorePath":
        partialNARInfo.path = v;
        break;
      case "URL":
        partialNARInfo.url = v;
        break;
      case "Compression":
        partialNARInfo.compression = v;
        break;
      case "FileHash":
        partialNARInfo.fileHash = v;
        break;
      case "FileSize":
        partialNARInfo.fileSize = +v;
        break;
      case "NarHash":
        partialNARInfo.narHash = v;
        break;
      case "NarSize":
        partialNARInfo.narSize = +v;
        break;
      case "References":
        if (v) {
          partialNARInfo.references.push(...v.split(" "));
        }
        break;
      case "Deriver":
        if (v !== "unknown-deriver") {
          partialNARInfo.deriver = v;
        }
        break;
      case "Sig":
        partialNARInfo.sigs.push(v);
        break;
      case "CA":
        break;
    }
  });
  const finalNARInfo = assertNonNull(partialNARInfo);
  if (finalNARInfo.path !== path2) {
    throw new Error("narinfo has incorrect path");
  }
  return finalNARInfo;
}

// src/xz.ts
var XZ_OK = 0;
var XZ_STREAM_END = 1;
var XzContext = class {
  exports;
  memory;
  ptr;
  bufSize;
  mem32;
  inStart;
  inEnd;
  outStart;
  mem8;
  constructor(moduleInstance) {
    this.exports = moduleInstance.exports;
    this.memory = this.exports.memory;
    this.ptr = this.exports.create_context();
    this._refresh();
    this.bufSize = this.mem32[0];
    this.inStart = this.mem32[1] - this.ptr;
    this.inEnd = this.inStart + this.bufSize;
    this.outStart = this.mem32[4] - this.ptr;
  }
  supplyInput(sourceDataUint8Array) {
    this._refresh();
    const inBuffer = this.mem8.subarray(this.inStart, this.inEnd);
    inBuffer.set(sourceDataUint8Array, 0);
    this.exports.supply_input(this.ptr, sourceDataUint8Array.byteLength);
    this._refresh();
  }
  getNextOutput() {
    const result = this.exports.get_next_output(this.ptr);
    this._refresh();
    if (result !== XZ_OK && result !== XZ_STREAM_END) {
      throw new Error(`get_next_output failed with error code ${result}`);
    }
    const outChunk = this.mem8.slice(
      this.outStart,
      this.outStart + /* outPos */
      this.mem32[5]
    );
    return { outChunk, finished: result === XZ_STREAM_END };
  }
  needsMoreInput() {
    return (
      /* inPos */
      this.mem32[2] === /* inSize */
      this.mem32[3]
    );
  }
  outputBufferIsFull() {
    return (
      /* outPos */
      this.mem32[5] === this.bufSize
    );
  }
  resetOutputBuffer() {
    this.mem32[5] = 0;
  }
  dispose() {
    this.exports.destroy_context(this.ptr);
    this.exports = null;
  }
  _refresh() {
    if (this.memory.buffer !== this.mem8?.buffer) {
      this.mem8 = new Uint8Array(this.memory.buffer, this.ptr);
      this.mem32 = new Uint32Array(this.memory.buffer, this.ptr);
    }
  }
};
var ContextMutex = class {
  locked;
  waitQueue;
  constructor() {
    this.locked = false;
    this.waitQueue = [];
  }
  async acquire() {
    if (!this.locked) {
      this.locked = true;
      return;
    }
    return new Promise((resolve) => {
      this.waitQueue.push(resolve);
    });
  }
  release() {
    if (this.waitQueue.length > 0) {
      const next = this.waitQueue.shift();
      next();
    } else {
      this.locked = false;
    }
  }
};
var XzReadableStream = class _XzReadableStream extends ReadableStream {
  static _moduleInstancePromise;
  static _moduleInstance;
  static _contextMutex = new ContextMutex();
  static async _getModuleInstance() {
    const base64Wasm = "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ACABQX9qIgENAAsgAkJ/hSECCyACC8oQAgx/An4CQAJAIAAoAiRFDQAgACgCACECDAELQQAhAiAAQQA6ACggAEIANwMAIABCADcDGCAAQcgAakEAQeQAEIaAgIAAGiAAQawBakEMNgIACyAAIAEoAgQiAzYCECAAQeAAaiEEIABByABqIQUgAEG2AWohBiAAQbABaiEHIABBqAFqIQggASgCECEJAkACQAJAAkADQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQCACDgoBAgAEBQYHCAkKDwsgASgCACEKIAAoAqgBIQIgACgCrAEhCyABKAIEIQwgASgCCCENDAILIAcgACgCqAEiDGogASgCACABKAIEIgJqIAEoAgggAmsiAiAAKAKsASAMayIMIAIgDEkbIgIQh4CAgAAaIAEgASgCBCACajYCBEEAIQwgAEEAIAAoAqgBIAJqIgIgAiAAKAKsASILRhs2AqgBIAIgC0cNESAAQQE2AgACQCAHQaiIgIAAQQYQhICAgABFDQBBBSEMDBILIAZBAkEAEI2AgIAAIAAoALgBRw0QQQYhDCAGLQAADREgACAALQC3ASICNgIgIAJBBEsNEUEBIAJ0QRNxRQ0RCyABKAIEIgwgASgCCCINRg0OAkAgASgCACIKIAxqLQAAIgsNACAAIAw2AhAgASAMQQFqNgIEQQYhAgwMC0EAIQIgAEEANgKoASAAQQI2AgAgACALQQJ0QQRqIgs2AqwBIAAgCzYCQAsgByACaiAKIAxqIA0gDGsiDCALIAJrIgIgDCACSRsiAhCHgICAABogASABKAIEIAJqNgIEQQAhDCAAQQAgACgCqAEgAmoiAiACIAAoAqwBIgtGGzYCqAEgAiALRw0PIAAgAkF8aiICNgKsAUEHIQwgByACQQAQjYCAgAAgByAAKAKsASICaigAAEcNDyAAQQI2AqgBIAAtALEBIgtBP3ENDAJAAkAgC0HAAHFFDQAgACAHIAggAhCRgICAAEEBRw0RIAAgACkDCDcDMCAAKAKsASECIAAtALEBIQsMAQsgAEJ/NwMwC0J/IQ4CQCALwEF/Sg0AIAAgByAIIAIQkYCAgABBAUcNECAAKAKsASECIAApAwghDgsgACAONwM4IAIgACgCqAEiC2tBAkkNDyAAIAtBAWoiCjYCqAEgCCALakEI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AA8LIAEgA0EBaiIFNgIEAkAgASgCACADai0AACAAKQMYIAAoAgQiA62Ip0H/AXFGDQBBBw8LIAAgA0EIaiIGNgIEIAUhAyAGIAJJDQALIABBADYCBCAAQgA3AxhBAQtvAQF/QQchAQJAIABBugFqLwAAQdm0AUcNACAAQbQBakEGQQAQjYCAgAAgAEGwAWooAABHDQAgAEGAAWopAwBCAoggADUAtAFSDQAgAEG4AWotAAANAEEBQQcgACgCICAAQbkBai0AAEYbIQELIAELwAIBA38CQAJAAkAgACgCJA0AIABBADoAKCAAQQA2AgBBASECDAELAkAgACgCAEEKRw0AQQAhAwwCC0ECIQMMAQtBASEDCwJAAkADQAJAAkACQAJAIAMOAwABAwMLIAEoAgQiAyABKAIIIgRGDQQgASgCACEFAkADQCAFIANqLQAADQEgASADQQFqIgM2AgQgACAAKAIEQQFqQQNxNgIEIAQgA0YNBgwACwsCQCAAKAIERQ0AQQcPCyAAKAIkRQ0BIABBADoAKCAAQQA2AgBBASEDDAMLIABCADcDGCAAQQA2AgQgAEHIAGpBAEHkABCGgICAABogAEGsAWpBDDYCAAtBAiEDDAELIAAgARCQgICAACIDQQFHDQIgAEEKNgIAQQAhAwwACwsCQCACDQBBAA8LQQdBASAAKAIEGyEDCyADC3UBAX8CQEG4CRCAgICAACICRQ0AIAIgADYCJCACIAAgARCbgICAACIANgKwCQJAIABFDQAgAkEAOgAoIAJCADcDACACQgA3AxggAkHIAGpBAEHkABCGgICAABogAkGsAWpBDDYCACACDwsgAhCCgICAAAtBAAseAAJAIABFDQAgACgCsAkQnYCAgAAgABCCgICAAAsL3RABCn8gAEHo3QFqIQIgAEHUAGohAyAAQRxqIgRBCGohBQJAAkADQCAAKAJAIQYCQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkAgASgCBCIHIAEoAghJDQAgBkEHRg0BDBELIAYOCQECAwQFBgcACQ4LIAAoAkwhBgwHC0EBIQYgASAHQQFqNgIEIAEoAgAgB2otAAAiB0UNCAJAAkAgB0HfAUsNACAHQQFHDQELIABBgAI7AVACQCAAKAI8DQAgACABKAIMIAEoAhAiBmo2AhggACABKAIUIAZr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";
    const wasmBytes = Uint8Array.from(
      atob(base64Wasm),
      (c) => c.charCodeAt(0)
    ).buffer;
    const wasmOptions = {};
    const module = await WebAssembly.instantiate(wasmBytes, wasmOptions);
    _XzReadableStream._moduleInstance = module.instance;
  }
  constructor(compressedStream) {
    let xzContext;
    let unconsumedInput = null;
    const compressedReader = compressedStream.getReader();
    super({
      async start(controller) {
        await _XzReadableStream._contextMutex.acquire();
        try {
          if (!_XzReadableStream._moduleInstance) {
            await (_XzReadableStream._moduleInstancePromise || (_XzReadableStream._moduleInstancePromise = _XzReadableStream._getModuleInstance()));
          }
          xzContext = new XzContext(_XzReadableStream._moduleInstance);
        } catch (error) {
          _XzReadableStream._contextMutex.release();
          throw error;
        }
      },
      async pull(controller) {
        try {
          if (xzContext.needsMoreInput()) {
            if (unconsumedInput === null || unconsumedInput.byteLength === 0) {
              const { done, value } = await compressedReader.read();
              if (!done) {
                unconsumedInput = value;
              }
            }
            const nextInputLength = Math.min(
              xzContext.bufSize,
              unconsumedInput.byteLength
            );
            xzContext.supplyInput(
              unconsumedInput.subarray(0, nextInputLength)
            );
            unconsumedInput = unconsumedInput.subarray(nextInputLength);
          }
          const nextOutputResult = xzContext.getNextOutput();
          controller.enqueue(nextOutputResult.outChunk);
          xzContext.resetOutputBuffer();
          if (nextOutputResult.finished) {
            xzContext.dispose();
            _XzReadableStream._contextMutex.release();
            controller.close();
          }
        } catch (error) {
          if (xzContext) {
            xzContext.dispose();
          }
          _XzReadableStream._contextMutex.release();
          throw error;
        }
      },
      cancel() {
        try {
          if (xzContext) {
            xzContext.dispose();
          }
          return compressedReader.cancel();
        } finally {
          _XzReadableStream._contextMutex.release();
        }
      }
    });
  }
};

// src/cache.ts
var DECOMPRESS_METHODS = {
  xz: (inBuf) => new XzReadableStream(inBuf),
  none: (inBuf) => Promise.resolve(inBuf)
};
function cacheFileUrl(base, narInfo) {
  if (/\w+:\/\//.test(narInfo.url)) {
    return narInfo.url;
  }
  return `${base}/${narInfo.url}`;
}
async function cacheGetFile(base, narInfo) {
  const fileUrl = cacheFileUrl(base, narInfo);
  const fileBuf = await fetchOk(fileUrl);
  return fileBuf.body;
}
async function cacheGetNARInfo(base, path2) {
  const hash = path2.split("/").at(-1).split("-")[0];
  const narInfoUrl = `${base}/${hash}.narinfo`;
  const narInfoText = await fetchOkText(narInfoUrl);
  return parseNARInfo(narInfoText, path2);
}
async function cacheDecompressFile(fileBuf, narInfo) {
  const narBuf = await DECOMPRESS_METHODS[narInfo.compression](fileBuf);
  return narBuf;
}

// src/nar.ts
var int64 = new DataView(new ArrayBuffer(8));
function narReadInt(reader) {
  return reader.readInto(int64).then(() => {
    const i = Number(int64.getBigInt64(0, true));
    return i;
  });
}
function narReadU8(reader) {
  return narReadInt(reader).then((length) => {
    const paddedLength = length + 7 & -8;
    const u8 = new Uint8Array(paddedLength);
    return reader.readInto(u8).then(() => {
      return u8.subarray(0, length);
    });
  });
}
function narReadString(reader) {
  return narReadU8(reader).then((u8) => {
    const str = new TextDecoder().decode(u8);
    return str;
  });
}
function narExpectString(reader, expected) {
  return narReadString(reader).then((s) => {
    if (s !== expected)
      return Promise.reject(
        new Error(`unexpected '${s}', expected '${expected}'`)
      );
  });
}
function* narReadPairs(reader, handler) {
  const promise = narExpectString(reader, "(");
  if (!promise.sync) yield promise;
  while (true) {
    let k;
    const promise2 = narReadString(reader).then((v) => {
      k = v;
    });
    if (!promise2.sync) yield promise2;
    if (k === ")") break;
    yield* handler(k);
  }
}
function* narReadDirEntry(reader, prefix) {
  let name;
  yield* narReadPairs(reader, function* (k) {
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
function* narReadNode(reader, prefix) {
  let sawContents = false;
  let node;
  yield* narReadPairs(reader, function* (k) {
    if (sawContents && k !== "entry") {
      throw new Error(
        "expected all file keys to be before contents/entries, saw " + k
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
                getContents: null
              };
              break;
            case "symlink":
              node = {
                type: "symlink",
                name: prefix,
                target: null
              };
              break;
            case "directory":
              node = {
                type: "directory",
                name: prefix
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
              new Error("cannot mark " + node?.type + " as executable")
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
          let length;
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
            return reader.readStream(length);
          };
          yield node;
          const paddedLength = length + 7 & -8;
          if (gotContents) {
            const promise = reader.skip(paddedLength - length);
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
                new Error("cannot set target of " + node?.type)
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
var resolveSync = (value) => {
  const thenable = {
    then(onfulfilled) {
      const result = onfulfilled ? onfulfilled(value) : void 0;
      return typeof result === "object" && result && "then" in result ? result : resolveSync(result);
    },
    sync: true
  };
  return thenable;
};
async function* readNar(buf, prefix) {
  let buffer;
  let streamReader = buf.getReader();
  let reading = "";
  function acquireReading() {
    if (reading) throw new Error("already reading:\n" + reading + "\n======");
    reading = new Error().stack.replace(/^\s*Error.+\n/, "");
  }
  const reader = {
    // ── 1. readInto ──────────────────────────────────────────────────────────
    readInto(view) {
      acquireReading();
      const u8 = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      if (buffer !== void 0 && buffer.byteLength >= u8.byteLength) {
        u8.set(buffer.subarray(0, u8.byteLength));
        buffer = buffer.byteLength > u8.byteLength ? buffer.subarray(u8.byteLength) : void 0;
        reading = "";
        return resolveSync(void 0);
      }
      return (async () => {
        try {
          let offset = 0;
          while (offset < u8.byteLength) {
            if (buffer !== void 0 && buffer.byteLength > 0) {
              const n = Math.min(buffer.byteLength, u8.byteLength - offset);
              u8.set(buffer.subarray(0, n), offset);
              offset += n;
              buffer = n < buffer.byteLength ? buffer.subarray(n) : void 0;
              continue;
            }
            const { value, done } = await streamReader.read().catch((err) => {
              throw new Error(
                `Stream read error: ${err instanceof Error ? err.message : String(err)}`
              );
            });
            if (done) {
              throw new Error(
                `Unexpected end of stream: needed ${u8.byteLength} bytes, got ${offset}`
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
    readStream(byteLength) {
      acquireReading();
      let remaining = byteLength;
      return new ReadableStream({
        async pull(controller) {
          if (remaining === 0) {
            reading = "";
            controller.close();
            return;
          }
          if (buffer !== void 0 && buffer.byteLength > 0) {
            const n = Math.min(buffer.byteLength, remaining);
            const chunk = buffer.subarray(0, n);
            controller.enqueue(chunk);
            remaining -= n;
            buffer = n < buffer.byteLength ? buffer.subarray(n) : void 0;
            if (remaining === 0) {
              reading = "";
              controller.close();
            }
            return;
          }
          const { value, done } = await streamReader.read().catch((err) => {
            const e = new Error(
              `Stream read error: ${err instanceof Error ? err.message : String(err)}`
            );
            controller.error(e);
            throw e;
          });
          if (done) {
            const e = new Error(
              `Unexpected end of stream: needed ${byteLength} bytes, ${remaining} still unread`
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
            controller.enqueue(value.subarray(0, remaining));
            buffer = value.subarray(remaining);
            remaining = 0;
            reading = "";
            controller.close();
          }
        },
        cancel() {
          reading = "";
        }
      });
    },
    // ── 3. skip ───────────────────────────────────────────────────────────────
    // Discards exactly `byteLength` bytes without allocating a destination
    // buffer of that size. Only a small window (one chunk at a time) is live.
    skip(byteLength) {
      acquireReading();
      let remaining = byteLength;
      if (buffer !== void 0 && buffer.byteLength >= remaining) {
        buffer = buffer.byteLength > remaining ? buffer.subarray(remaining) : void 0;
        reading = "";
        return resolveSync(void 0);
      }
      return (async () => {
        try {
          if (buffer !== void 0) {
            remaining -= buffer.byteLength;
            buffer = void 0;
          }
          while (remaining > 0) {
            const { value, done } = await streamReader.read().catch((err) => {
              throw new Error(
                `Stream read error: ${err instanceof Error ? err.message : String(err)}`
              );
            });
            if (done) {
              throw new Error(
                `Unexpected end of stream: needed to skip ${byteLength} bytes, ${remaining} still unread`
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
    }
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

// src/verify.ts
var fromBase64 = (str) => {
  if (typeof globalThis.Buffer !== "undefined") {
    const buf = globalThis.Buffer.from(str, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob !== "undefined") {
    const bstr = atob(str);
    const buf = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) {
      buf[i] = bstr.charCodeAt(i);
    }
    return buf;
  }
  throw new Error(
    "Cannot decode base64 string; Expected `Buffer` or `atob` to be defined"
  );
};
function fingerprint(n) {
  return "1;" + n.path + ";" + n.narHash + ";" + n.narSize + ";" + n.references.map((ref) => storePrefix(n.path) + "/" + ref).join(",");
}
async function verify(n, publicKeys) {
  for (const publicKey of publicKeys) {
    const [keyName, keyData] = publicKey.split(":");
    if (!keyName || !keyData) continue;
    const sig = n.sigs.find((e) => e.startsWith(`${keyName}:`))?.slice(`${keyName}:`.length);
    if (!sig) continue;
    const nixKey = await crypto.subtle.importKey(
      "raw",
      fromBase64(keyData),
      "ed25519",
      true,
      ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "ed25519",
      nixKey,
      fromBase64(sig),
      new TextEncoder().encode(fingerprint(n))
    );
    if (valid) return true;
  }
  return false;
}

// src/nix-base-32.ts
var alphabet = new TextEncoder().encode("0123456789abcdfghijklmnpqrsvwxyz");
function decodeNixBase32(s) {
  const src = new TextEncoder().encode(s);
  const dst = new Uint8Array(Math.floor(src.length * 5 / 8));
  for (let n = 0; n < src.length; n++) {
    const b = n * 5;
    const i = Math.floor(b / 8);
    const j = b % 8;
    const c = src[src.length - n - 1];
    const digit = alphabet.indexOf(c);
    if (digit == -1) {
      throw new Error(
        `decode base32: character ${String.fromCharCode(c)} not in Nix alphabet`
      );
    }
    if (i >= dst.length) {
      throw new Error("hash is not valid");
    }
    dst[i] |= digit << j;
    const carry = digit >> 8 - j;
    if (i + 1 < dst.length) {
      dst[i + 1] |= carry;
    } else if (carry != 0) {
      throw new Error("decode base32: non-zero padding");
    }
  }
  return dst;
}

// src/download-nar.ts
var { createWriteStream } = process.getBuiltinModule("node:fs");
var { createHash, timingSafeEqual } = process.getBuiltinModule("node:crypto");
var { join } = process.getBuiltinModule("node:path");
var { chmod, mkdir, stat, symlink, rename } = process.getBuiltinModule("node:fs/promises");
var { Readable } = process.getBuiltinModule("node:stream");
var { pipeline } = process.getBuiltinModule("node:stream/promises");
var narPromises = /* @__PURE__ */ new Map();
function downloadClosure(path2, {
  skipReferences,
  substituters: substituters2,
  trustedPublicKeys: trustedPublicKeys2
}) {
  const hash = path2.split("/").at(-1).split("-")[0];
  const storePath = storePrefix(path2);
  const cached = narPromises.get(hash);
  if (cached) return cached;
  const promise = (async () => {
    for (const cacheBase of substituters2) {
      console.error("copying path '" + path2 + "' from '" + cacheBase + "'...");
      let narInfo;
      try {
        narInfo = await cacheGetNARInfo(cacheBase, path2);
      } catch (e) {
        console.warn(
          "failed to copy '" + path2 + "' from '" + cacheBase + "': " + e
        );
        continue;
      }
      if (await verify(narInfo, trustedPublicKeys2)) {
        const deps = skipReferences ? Promise.resolve() : Promise.all(
          narInfo.references.filter((dep) => dep.split("-")[0] !== hash).map(
            (e) => downloadClosure(e, {
              skipReferences,
              substituters: substituters2,
              trustedPublicKeys: trustedPublicKeys2
            })
          )
        );
        deps.catch(() => {
        });
        if (narInfo.narHash?.startsWith("sha256:") !== true) {
          throw new Error("expected nar hash to be sha-256");
        }
        const expectedHash = decodeNixBase32(
          narInfo.narHash.slice("sha256:".length)
        );
        const compressedStream = await cacheGetFile(cacheBase, narInfo);
        const narHasher = createHash("sha256");
        const narStream = (await cacheDecompressFile(compressedStream, narInfo)).pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              narHasher.update(chunk);
              controller.enqueue(chunk);
            }
          })
        );
        const nixTmp = join(storePath, "../var/tmp");
        await mkdir(nixTmp, { recursive: true });
        await mkdir(storePath, { recursive: true });
        const stagePath = join(nixTmp, narInfo.path);
        for await (const file of readNar(narStream, stagePath)) {
          switch (file.type) {
            case "regular":
              await pipeline(
                Readable.fromWeb(
                  file.getContents()
                ),
                createWriteStream(file.name)
              );
              if (file.executable) {
                const mode = (await stat(file.name)).mode;
                const execMode = mode | (mode & 292) >> 2;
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
        if (timingSafeEqual(expectedHash, narHasher.digest())) {
          await rename(stagePath, narInfo.path);
          await deps;
          return narInfo.path;
        } else {
          throw new Error("nar hash did not match narinfo");
        }
      } else {
        throw new Error(
          `signature verification of '${narInfo.path}' from '${cacheBase}' failed!`
        );
      }
    }
    throw new Error("no substituter had '" + path2 + "'");
  })();
  narPromises.set(hash, promise);
  return promise;
}

// src/index.ts
var substituters = ["https://cache.nixos.org"];
var trustedPublicKeys = [
  "cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY="
];
var { spawn } = process.getBuiltinModule("node:child_process");
var { join: join2 } = process.getBuiltinModule("node:path");
var { writeFile, readFile, appendFile, stat: stat2 } = process.getBuiltinModule("node:fs/promises");
var { userInfo } = process.getBuiltinModule("node:os");
async function sh(statics, ...rest) {
  const interpolated = /* @__PURE__ */ new Map();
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
        ""
      )
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        ...Object.fromEntries(
          [...interpolated.entries()].map(([k, v]) => [v, k])
        )
      }
    }
  );
  await new Promise((resolve) => child.once("close", resolve));
  if (child.exitCode !== 0) {
    throw new Error("child exited with code " + child.exitCode);
  }
}
async function getBootNixPath() {
  const bootstrapString = (await readFile("flake.nix", "utf-8")).match(
    /"bootstrap-lix:({(?:[^"$\\]|\$(?!\{)|\\.)*)"/
  );
  if (!bootstrapString?.[1]) {
    throw new Error("didn't find bootstrap-lix string in flake.nix");
  }
  const bootstrapJSON = JSON.parse(
    bootstrapString[1].replace(
      /\\(.)/g,
      (_, e) => ({ r: "\r", n: "\n", t: "	" })[e] ?? e
    )
  );
  const currentSystem = { arm64: "aarch64", x64: "x86_64" }[process.arch + ""] + "-" + process.platform;
  return bootstrapJSON[currentSystem];
}
var BOOT_NIX = await getBootNixPath();
var NIX_USER = userInfo().username;
await sh`
  sudo \
    --preserve-env=${NIX_USER} \
    sh \
      -c \
      'rm -rf /nix /etc/nix && mkdir -p /nix/var/nix /etc/nix && chown -R "$${NIX_USER}" /nix && chown -R "$${NIX_USER}" /etc/nix'
`;
await writeFile(
  "/etc/nix/nix.conf",
  `
build-users-group =
experimental-features = nix-command flakes
bash-prompt-prefix = (nix:$name)\\040
max-jobs = auto
substituters = ${substituters.join(" ")}
trusted-public-keys = ${trustedPublicKeys.join(" ")}${process.env.GITHUB_ACCESS_TOKEN ? "\naccess-tokens = github.com=" + process.env.GITHUB_ACCESS_TOKEN : ""}
`
);
var path = await downloadClosure(BOOT_NIX, {
  skipReferences: true,
  substituters,
  trustedPublicKeys
});
var lixFromFlake = "_: let lock = builtins.fromJSON (builtins.readFile ./flake.lock); in (import ((builtins.fetchTree lock.nodes.${lock.nodes.root.inputs.nixpkgs}.locked).outPath) {}).lix";
await sh`
  "$${join2(path, "bin/nix-env")}" \
    --log-format bar-with-logs \
    -i \
    -E "$${lixFromFlake}"
`;
var { HOME, USER, GITHUB_PATH, GITHUB_ENV } = process.env;
for (const file of [
  ".bash_profile",
  ".bashrc",
  ".profile",
  ".zshenv",
  ".zshrc"
]) {
  await appendFile(
    join2(HOME, file),
    `USER="\${USER:-"$(whoami)"}"
. ~/.nix-profile/etc/profile.d/nix.sh
`
  );
}
var NIX_SSL_CERT_FILE = process.env.NIX_SSL_CERT_FILE ?? "/etc/ssl/cert.pem";
if (GITHUB_PATH && GITHUB_ENV) {
  await appendFile(GITHUB_PATH, `${HOME}/.nix-profile/bin
`);
  await appendFile(
    GITHUB_ENV,
    `NIX_PROFILES=/nix/var/nix/profiles/default ${HOME}/.nix-profile
`
  );
  await appendFile(
    GITHUB_ENV,
    `NIX_USER_PROFILE_DIR=/nix/var/nix/profiles/per-user/${USER}
`
  );
  if (await stat2(NIX_SSL_CERT_FILE).then(
    () => true,
    () => false
  )) {
    await appendFile(GITHUB_ENV, `NIX_SSL_CERT_FILE=${NIX_SSL_CERT_FILE}
`);
  }
}
/*!
 * Modified from nix-cache-view (c) wh0. License: MIT - https://github.com/wh0/nix-cache-view
 */
/*!
 * Modified from xz-decompress (c) Tim Perry. License: MIT - https://github.com/httptoolkit/xz-decompress
 * Based on xzwasm (c) Steve Sanderson. License: MIT - https://github.com/SteveSanderson/xzwasm
 * Contains xz-embedded by Lasse Collin and Igor Pavlov. License: Public domain - https://tukaani.org/xz/embedded.html
 * and walloc (c) 2020 Igalia, S.L. License: MIT - https://github.com/wingo/walloc
 */
/*!
 * Ported from go-nix (c) NumTide Ltd and contributors. License: Apache 2.0 - https://github.com/nix-community/go-nix
 */
