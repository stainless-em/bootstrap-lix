/*!
 * Modified from nix-cache-view (c) wh0. License: MIT - https://github.com/wh0/nix-cache-view
 */

interface PartialNARInfo {
  path: null | string;
  url: null | string;
  compression: null | string;
  fileHash: null | string;
  fileSize: null | number;
  narHash: null | string;
  narSize: null | number;
  deriver: null | string;
  // ca: null | string;
  references: string[];
  sigs: string[];
}

export interface NARInfo {
  path: string;
  url: string;
  compression: string;
  fileHash: string;
  fileSize: number;
  narHash: string;
  narSize: number;
  deriver: string;
  // ca: string;
  references: string[];
  sigs: string[];
}

function narInfoVisitFields(
  narInfoText: string,
  handler: (k: string, v: string) => void,
) {
  const pattern = /^([^:]*): (.*)\n/gm;
  let m;
  while ((m = pattern.exec(narInfoText))) {
    handler(m[1]!, m[2]!);
  }
}

export const storePrefix = (s: string) => s.split("/").slice(0, -1).join("/");

function assertNonNull<T>(object: T): { [K in keyof T]: NonNullable<T[K]> } {
  for (const k in object) {
    if (object[k] === null || object[k] === undefined) {
      throw new Error('expected key "' + k + '" to be present');
    }
  }
  return { ...object } as any;
}

export function parseNARInfo(narInfoText: string, path: string): NARInfo {
  const partialNARInfo: PartialNARInfo = {
    path: null,
    url: null,
    compression: null,
    fileHash: null,
    fileSize: null,
    narHash: null,
    narSize: null,
    references: [],
    deriver: null,
    sigs: [],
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
        // partialNARInfo.ca = v;
        break;
    }
  });
  const finalNARInfo = assertNonNull(partialNARInfo);
  if (finalNARInfo.path !== path) {
    throw new Error("narinfo has incorrect path");
  }
  return finalNARInfo;
}
