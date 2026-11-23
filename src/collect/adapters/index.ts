import type { Posting } from '../posting.ts';
import * as ashby from './ashby.ts';
import * as greenhouse from './greenhouse.ts';
import * as lever from './lever.ts';
import * as recruitee from './recruitee.ts';
import * as workable from './workable.ts';

export { HttpError } from './http.ts';

export type AtsName =
  'greenhouse' | 'lever' | 'ashby' | 'recruitee' | 'workable';
export type FetchBoard = (
  board: string,
  fetchFn: typeof fetch,
) => Promise<Posting[]>;

export const ADAPTERS: Record<AtsName, FetchBoard> = {
  greenhouse: greenhouse.fetchBoard,
  lever: lever.fetchBoard,
  ashby: ashby.fetchBoard,
  recruitee: recruitee.fetchBoard,
  workable: workable.fetchBoard,
};

export const PARSERS: Record<AtsName, (data: unknown) => Posting[]> = {
  greenhouse: greenhouse.parse,
  lever: lever.parse,
  ashby: ashby.parse,
  recruitee: recruitee.parse,
  workable: workable.parse,
};
