import type { Posting } from '../posting.ts';

export const url = (board: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  throw new Error('not implemented');
}

// Response: { jobs: [...] }; `content` is HTML escaped twice. See test/fixtures/greenhouse.json.
export function parse(data: unknown): Posting[] {
  throw new Error('not implemented');
}
