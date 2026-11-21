export class HttpError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`GET ${url} → HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}
