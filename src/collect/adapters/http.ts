export class HttpError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`GET ${url} → HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

// One GET per board per run; a hung ATS must not block the whole fetch.
async function get(
  url: string,
  fetchFn: typeof fetch,
  headers?: Record<string, string>,
): Promise<Response> {
  const response = await fetchFn(url, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new HttpError(url, response.status);
  return response;
}

export async function getJson(
  url: string,
  fetchFn: typeof fetch,
  headers?: Record<string, string>,
): Promise<unknown> {
  return (await get(url, fetchFn, headers)).json();
}

export async function getText(
  url: string,
  fetchFn: typeof fetch,
): Promise<string> {
  return (await get(url, fetchFn)).text();
}
