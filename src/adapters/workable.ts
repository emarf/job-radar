import type { Posting } from '../posting.ts';

export const url = (board: string) =>
  `https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`;

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  throw new Error('not implemented');
}

// Response: { jobs: [...] }. See test/fixtures/workable.json.
export function parse(data: unknown): Posting[] {
  throw new Error('not implemented');
}
