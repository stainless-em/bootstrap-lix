const networkError =
  /error sending request for url|failed to fetch|network ?error|connection appears to be offline|(fetch|request|load) failed|terminated|connection lost/i;

function shouldRetry(response: Response): boolean {
  // Note this is not a standard header.
  const shouldRetryHeader = response.headers.get("x-should-retry");

  // If the server explicitly says whether or not to retry, obey.
  if (shouldRetryHeader === "true") return true;
  if (shouldRetryHeader === "false") return false;

  // Retry on request timeouts.
  if (response.status === 408) return true;

  // Retry on lock timeouts.
  if (response.status === 409) return true;

  // Retry on rate limits.
  if (response.status === 429) return true;

  // Retry internal errors.
  if (response.status >= 500) return true;

  return false;
}

export async function fetchOk(url: string): Promise<Response> {
  let res: Response;
  for (let i = 0; i < 5; i++) {
    if (i) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.floor(2 ** i * 100 * (1 + Math.random() / 2))),
      );
    }
    res = await fetch(url).catch((e) =>
      networkError.test(e + "")
        ? new Response(e + "", { status: 500 })
        : Promise.reject(e),
    );
    if (!res.ok) {
      if (shouldRetry(res)) {
        continue;
      }
      throw new Error("Request failed with status " + res.status);
    }
    return res;
  }
  throw new Error("Request failed with status " + res!.status);
}

export async function fetchOkText(url: string): Promise<string> {
  const res = await fetchOk(url);
  return await res.text();
}
