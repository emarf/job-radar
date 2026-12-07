import type { Posting } from '../posting.ts';
import * as ashby from './ashby.ts';
import * as bamboohr from './bamboohr.ts';
import * as greenhouse from './greenhouse.ts';
import * as lever from './lever.ts';
import * as personio from './personio.ts';
import * as recruitee from './recruitee.ts';
import * as smartrecruiters from './smartrecruiters.ts';
import * as teamtailor from './teamtailor.ts';
import * as traffit from './traffit.ts';
import * as workable from './workable.ts';

export { HttpError } from './http.ts';

export type AtsName =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'recruitee'
  | 'workable'
  | 'smartrecruiters'
  | 'personio'
  | 'teamtailor'
  | 'bamboohr'
  | 'traffit';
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
  smartrecruiters: smartrecruiters.fetchBoard,
  personio: personio.fetchBoard,
  teamtailor: teamtailor.fetchBoard,
  bamboohr: bamboohr.fetchBoard,
  traffit: traffit.fetchBoard,
};
