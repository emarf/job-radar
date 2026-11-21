import type { Posting } from '../posting.ts';

export const url = (board: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  throw new Error('not implemented');
}

// Response: { jobs: [...] }. See test/fixtures/ashby.json.
export function parse(data: unknown): Posting[] {
  throw new Error('not implemented');
}
