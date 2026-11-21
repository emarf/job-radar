import type { Posting } from '../posting.ts';

export const url = (board: string) =>
  `https://api.lever.co/v0/postings/${board}?mode=json`;

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  throw new Error('not implemented');
}

// Response: an array at the top level. See test/fixtures/lever.json.
export function parse(data: unknown): Posting[] {
  throw new Error('not implemented');
}
