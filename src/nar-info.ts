/*!
 * Modified from nix-cache-view (c) wh0. License: MIT - https://github.com/wh0/nix-cache-view
 */

export interface NARInfo {
  path: null | string;
  url: null | string;
  compression: null | string;
  fileHash: null | string;
  fileSize: null | number;
  narHash: null | string;
  narSize: null | number;
  deriver: null | string;
  ca: null | string;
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

export function parseNARInfo(narInfoText: string) {
  const narInfo: NARInfo = {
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
    ca: null,
  };
  narInfoVisitFields(narInfoText, (k, v) => {
    switch (k) {
      case "StorePath":
        narInfo.path = v;
        break;
      case "URL":
        narInfo.url = v;
        break;
      case "Compression":
        narInfo.compression = v;
        break;
      case "FileHash":
        narInfo.fileHash = v;
        break;
      case "FileSize":
        narInfo.fileSize = +v;
        break;
      case "NarHash":
        narInfo.narHash = v;
        break;
      case "NarSize":
        narInfo.narSize = +v;
        break;
      case "References":
        if (v) {
          narInfo.references.push(...v.split(" "));
        }
        break;
      case "Deriver":
        if (v !== "unknown-deriver") {
          narInfo.deriver = v;
        }
        break;
      case "Sig":
        narInfo.sigs.push(v);
        break;
      case "CA":
        narInfo.ca = v;
        break;
    }
  });
  return narInfo;
}
