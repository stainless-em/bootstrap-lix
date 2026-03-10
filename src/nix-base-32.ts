/*!
 * Ported from go-nix (c) NumTide Ltd and contributors. License: Apache 2.0 - https://github.com/nix-community/go-nix
 */

const alphabet = new TextEncoder().encode("0123456789abcdfghijklmnpqrsvwxyz");

export function decodeNixBase32(s: string): Uint8Array {
  const src = new TextEncoder().encode(s);
  const dst = new Uint8Array(Math.floor((src.length * 5) / 8));

  for (let n = 0; n < src.length; n++) {
    const b = n * 5;
    const i = Math.floor(b / 8);
    const j = b % 8;

    const c = src[src.length - n - 1]!;
    const digit = alphabet.indexOf(c);

    if (digit == -1) {
      throw new Error(
        `decode base32: character ${String.fromCharCode(c)} not in Nix alphabet`,
      );
    }

    if (i >= dst.length) {
      throw new Error("hash is not valid");
    }

    // OR the main pattern
    dst[i]! |= digit << j;
    // calculate the "carry pattern"
    const carry = digit >> (8 - j);
    if (i + 1 < dst.length) {
      dst[i + 1]! |= carry;
    } else if (carry != 0) {
      // but have a nonzero carry, the encoding is invalid.
      throw new Error("decode base32: non-zero padding");
    }
  }

  return dst;
}
