import type { Posting } from '../posting.ts';

export const url = (board: string) =>
  `https://${board}.recruitee.com/api/offers/`;

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  throw new Error('not implemented');
}

// Response: { offers: [...] }. See test/fixtures/recruitee.json.
export function parse(data: unknown): Posting[] {
  throw new Error('not implemented');
}
