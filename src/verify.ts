import type { NARInfo } from "./nar-info.ts";

const fromBase64 = (str: string): Uint8Array<ArrayBuffer> => {
  if (typeof (globalThis as any).Buffer !== "undefined") {
    const buf = (globalThis as any).Buffer.from(str, "base64");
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
    "Cannot decode base64 string; Expected \`Buffer\` or \`atob\` to be defined",
  );
};

const storePrefix = (s: string) => s.split("/").slice(0, -1).join("/");

function fingerprint(n: NARInfo): string {
  return (
    "1;" +
    n.path +
    ";" +
    n.narHash! +
    ";" +
    n.narSize +
    ";" +
    n.references.map((ref) => storePrefix(n.path!) + "/" + ref).join(",")
  );
}

export async function verify(
  n: NARInfo,
  publicKeys: string[],
): Promise<boolean> {
  for (const publicKey of publicKeys) {
    const [keyName, keyData] = publicKey.split(":");
    if (!keyName || !keyData) continue;

    const sig = n.sigs
      .find((e) => e.startsWith(`${keyName}:`))
      ?.slice(`${keyName}:`.length);
    if (!sig) continue;

    const nixKey = await crypto.subtle.importKey(
      "raw",
      fromBase64(keyData),
      "ed25519",
      true,
      ["verify"],
    );

    const valid = await crypto.subtle.verify(
      "ed25519",
      nixKey,
      fromBase64(sig),
      new TextEncoder().encode(fingerprint(n)),
    );

    if (valid) return true;
  }

  return false;
}
