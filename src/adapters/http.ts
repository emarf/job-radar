export class HttpError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`GET ${url} → HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

// One GET per board per run; a hung ATS must not block the whole fetch.
export async function getJson(
  url: string,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new HttpError(url, response.status);
  return response.json();
}
