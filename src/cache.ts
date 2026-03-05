import { fetchOk, fetchOkText } from "./fetch.ts";
import { parseNARInfo, type NARInfo } from "./nar-info.ts";
import { XzReadableStream } from "./xz.ts";

const DECOMPRESS_METHODS = {
  xz: (inBuf: Response) => new Response(new XzReadableStream(inBuf.body!)),
  none: (inBuf: Response): Promise<Response> => Promise.resolve(inBuf),
};

function cacheFileUrl(base: string, narInfo: NARInfo) {
  if (/\w+:\/\//.test(narInfo.url!)) {
    return narInfo.url!;
  }
  return `${base}/${narInfo.url}`;
}

export async function cacheGetFile(
  base: string,
  narInfo: NARInfo,
): Promise<Response> {
  const fileUrl = cacheFileUrl(base, narInfo);
  const fileBuf = await fetchOk(fileUrl);
  return fileBuf;
}

export async function cacheGetNARInfo(
  base: string,
  hash: string,
): Promise<NARInfo> {
  const narInfoUrl = `${base}/${hash}.narinfo`;
  const narInfoText = await fetchOkText(narInfoUrl);
  return parseNARInfo(narInfoText);
}

export async function cacheDecompressFile(fileBuf: Response, narInfo: NARInfo) {
  const narBuf =
    await DECOMPRESS_METHODS[
      narInfo.compression as keyof typeof DECOMPRESS_METHODS
    ](fileBuf);
  return narBuf;
}
