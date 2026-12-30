import { join } from 'node:path';
import { acquireLock, releaseLock } from '../alert/state.ts';
import { cleanField, UNSAFE } from '../alert/text.ts';
import type { Db } from '../db.ts';
import {
  listNewToCheck,
  listOpenQuestions,
  listRecheck,
  readCheckRecord,
  type OpenQuestion,
} from '../query/experience.ts';
import { askOne, evalLines } from './check-eval.ts';
import { buildInput, CHECK_VERSION, fingerprint } from './check-input.ts';
import {
  callClaude,
  callEachShown,
  type ProcessRunner,
} from './claude-runner.ts';
import {
  markFirstCheck,
  saveCheckVerdict,
  saveOwnerAnswer,
} from './experience-store.ts';
import { loadFacts, loadProfile, type Fact } from './profile.ts';
import { loadRubric } from './rubric.ts';
import type { Terminal } from './terminal.ts';

// spec 005-experience-fit D18, research.md R7: the three check commands need a terminal and run alone.
// The lock has its own folder, so hourly runs go on.
export async function withCheckLock(
  term: Terminal,
  opts: {
    folder: string; // the state folder of feature 1
    now: () => Date;
    isAlive: (pid: number) => boolean | Promise<boolean>;
    // releases the lock on Ctrl-C; returns a function that removes the handlers
    onSignal: (folder: string) => () => void;
  },
  fn: () => Promise<0 | 1>,
): Promise<0 | 1> {
  if (!term.isTTY) {
    term.print('radar check needs a terminal');
    return 1;
  }
  const folder = join(opts.folder, 'check');
  const lock = await acquireLock(folder, opts.now(), opts.isAlive);
  if (lock.status !== 'acquired') {
    term.print('a check is running');
    return 1;
  }
  const stopSignals = opts.onSignal(folder);
  try {
    return await fn();
  } finally {
    stopSignals();
    releaseLock(folder);
  }
}

// spec 005-experience-fit D22, D16: what goes to the check besides the posting. Throws with the file's name.
export function loadCheckInput(
  rubricPath: string,
  profilePath: string,
): { rubric: string; facts: Fact[] } {
  const rubric = loadRubric(rubricPath);
  const { facts } = loadFacts(loadProfile(profilePath));
  return { rubric, facts };
}

type Options = {
  now: () => Date;
  // the caller owns the transaction (constitution VIII)
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  rubric: string;
  facts: Fact[];
  run: ProcessRunner;
  env: Record<string, string | undefined>;
};

// spec 005-experience-fit D2, D3, D6, D18: the check that the owner starts. The caller tests the terminal,
// the lock, the rubric and the facts. Never writes alerted_at (B7). Returns the exit code.
export async function runCheck(
  db: Db,
  term: Terminal,
  opts: Options,
): Promise<0 | 1> {
  const record = await readCheckRecord(db);
  // spec 005-experience-fit D13, D5: no passed eval for these instructions and this model, no call
  if (!record.eval?.passed || record.eval.version !== CHECK_VERSION) {
    term.print(
      'no passed eval for the current instructions and model. Run radar check eval.',
    );
    if (record.eval) evalLines(record.eval).forEach((l) => term.print(l));
    return 1;
  }
  const print = fingerprint(opts.rubric, opts.facts);
  if (record.eval.fingerprint !== print)
    term.print('the rubric or the facts changed since the last eval');

  // one time for the selection and the start of the backlog (D12)
  const started = opts.now();
  const fresh = await listNewToCheck(db, started);
  const again = await listRecheck(db, print, started); // spec 005-experience-fit D15
  if (!fresh.length && !again.length) {
    const questions = await listOpenQuestions(db, started);
    if (!questions.length) term.print('nothing to check');
    await ask(db, term, opts, questions);
    return 0;
  }

  // spec 005-experience-fit D18: the owner sees the numbers and says yes before the first call
  const counts = [
    fresh.length && `${fresh.length} new`,
    again.length && `${again.length} to check again`,
  ].filter(Boolean);
  const choices = counts.length === 2 ? ['y', 'new', 'n'] : ['y', 'n'];
  const reply = await askOne(
    term,
    `${counts.join(', ')}. Check? [${choices.join(' / ')}]`,
    choices,
  );
  if (reply !== 'y' && reply !== 'new') return 0;
  await markFirstCheck(db, started);

  const postings = reply === 'y' ? [...fresh, ...again] : fresh;
  const said = { fits: 0, no: 0, unsure: 0 };
  const { failed, stopped } = await callEachShown(
    term,
    postings,
    (p) =>
      callClaude(opts.run, opts.env, buildInput(opts.rubric, opts.facts, p)),
    // B2: each verdict is saved at once, in its own transaction
    async (p, answer) => {
      await opts.withTransaction(db, (tx) =>
        saveCheckVerdict(
          tx,
          p.id,
          {
            verdict: answer.verdict,
            reason: answer.reason,
            fingerprint: print,
          },
          opts.now(),
        ),
      );
      said[answer.verdict]++;
    },
  );
  const checked = said.fits + said.no + said.unsure;
  term.print(
    `${checked} checked: ${said.fits} fit, ${said.no} do not fit, ${said.unsure} unsure` +
      (failed ? `, ${failed} failed` : ''),
  );
  // spec 005-experience-fit D17
  if (stopped)
    term.print(
      `stopped: ${checked} of ${postings.length} checked. Run \`claude\` once by hand to see the error.`,
    );
  await ask(db, term, opts, await listOpenQuestions(db, started));
  return stopped ? 1 : 0;
}

// spec 005-experience-fit D10, D19: the owner decides the unsure ones and those with an unclear location; a skip or a closed input keeps the
// question for the next check
async function ask(
  db: Db,
  term: Terminal,
  opts: Pick<Options, 'now' | 'withTransaction'>,
  questions: OpenQuestion[],
): Promise<void> {
  for (const q of questions) {
    for (const line of [q.title, q.company]) term.print(cleanField(line));
    // the link is untrusted, but the owner opens it, so never cut (cleanField cuts at 120)
    term.print(q.url.replace(UNSAFE, ' '));
    if (q.locationDoubt !== null)
      term.print(
        `location: ${cleanField(q.location)} (${cleanField(q.locationDoubt)})`,
      );
    term.print(q.reason); // cleaned when it was stored
    const reply = await askOne(term, 'Fit? [y / n / s]', ['y', 'n', 's']);
    if (reply === null) return;
    if (reply === 's') continue;
    await opts.withTransaction(db, (tx) =>
      saveOwnerAnswer(
        tx,
        q.id,
        reply === 'y' ? 'fit' : 'no',
        'check-answer',
        opts.now(),
      ),
    );
  }
}
