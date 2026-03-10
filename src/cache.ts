import { fetchOk, fetchOkText } from "./fetch.ts";
import { parseNARInfo, type NARInfo } from "./nar-info.ts";
import { XzReadableStream } from "./xz.ts";

const DECOMPRESS_METHODS = {
  xz: (inBuf: ReadableStream<Uint8Array>) => new XzReadableStream(inBuf),
  none: (
    inBuf: ReadableStream<Uint8Array>,
  ): Promise<ReadableStream<Uint8Array>> => Promise.resolve(inBuf),
};

function cacheFileUrl(base: string, narInfo: NARInfo) {
  if (/\w+:\/\//.test(narInfo.url)) {
    return narInfo.url;
  }
  return `${base}/${narInfo.url}`;
}

export async function cacheGetFile(
  base: string,
  narInfo: NARInfo,
): Promise<ReadableStream<Uint8Array>> {
  const fileUrl = cacheFileUrl(base, narInfo);
  const fileBuf = await fetchOk(fileUrl);
  return fileBuf.body!;
}

export async function cacheGetNARInfo(
  base: string,
  path: string,
): Promise<NARInfo> {
  const hash = path.split("/").at(-1)!.split("-")[0]!;
  const narInfoUrl = `${base}/${hash}.narinfo`;
  const narInfoText = await fetchOkText(narInfoUrl);
  return parseNARInfo(narInfoText, path);
}

export async function cacheDecompressFile(
  fileBuf: ReadableStream<Uint8Array>,
  narInfo: NARInfo,
): Promise<ReadableStream<Uint8Array>> {
  const narBuf =
    await DECOMPRESS_METHODS[
      narInfo.compression as keyof typeof DECOMPRESS_METHODS
    ](fileBuf);
  return narBuf;
}
