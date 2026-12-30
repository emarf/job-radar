import { delimiter, join } from 'node:path';
import { acquireLock, releaseLock } from '../alert/state.ts';
import type { Db } from '../db.ts';
import {
  listNewToCheck,
  readCheckRecord,
  type CheckPosting,
} from '../query/experience.ts';
import {
  FAILURES_TO_STOP,
  MAX_CALLS,
  MAX_CHECK_MS,
  MAX_INTO_RUN_MS,
  onDay,
  readCount,
  readSwitch,
  waitEnds,
  writeCount,
} from './auto-state.ts';
import { buildInput, CHECK_VERSION, fingerprint } from './check-input.ts';
import { loadCheckInput } from './check.ts';
import { callClaude, callEach, type ProcessRunner } from './claude-runner.ts';
import { saveCheckVerdict } from './experience-store.ts';

export type AutoCheckOptions = {
  folder: string; // the state folder of feature 1
  now: () => Date;
  startedAt: Date; // when the run started
  // the caller owns the transaction (constitution VIII)
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  run: ProcessRunner;
  env: Record<string, string | undefined>;
  rubricPath: string;
  profilePath: string;
  isAlive: (pid: number) => boolean | Promise<boolean>;
};

// spec 006-auto-check D2: what the automatic check takes, newest first
export async function listAutoWaiting(
  db: Db,
  now: Date,
): Promise<CheckPosting[]> {
  return (await listNewToCheck(db, now)).filter((p) => p.roleReason === null);
}

const hhmm = (at: Date) => at.toTimeString().slice(0, 5);

// spec 006-auto-check D7, FR-005: never throws. Returns the state text of D9; undefined: the switch is off.
export async function autoCheck(
  db: Db,
  opts: AutoCheckOptions,
): Promise<string | undefined> {
  const on = readSwitch(opts.folder);
  if (!on) return undefined;
  const folder = join(opts.folder, 'check');
  try {
    // spec 006-auto-check D8: the lock of the manual check; a busy or stuck one is left alone
    const lock = await acquireLock(folder, opts.now(), opts.isAlive);
    if (lock.status !== 'acquired') return 'waits, a manual check is open';
    try {
      const state = await check(db, opts, on.claudeDir).catch(
        () => 'failed in this run',
      );
      // no usable count file: writing one here would start the count again (D3)
      const count = readCount(opts.folder);
      if (count)
        writeCount(opts.folder, {
          ...count,
          last: { state, at: opts.now().toISOString() },
        });
      return state;
    } finally {
      releaseLock(folder);
    }
  } catch {
    return 'failed in this run';
  }
}

async function check(
  db: Db,
  opts: AutoCheckOptions,
  claudeDir: string,
): Promise<string> {
  const began = opts.now();
  const stored = readCount(opts.folder);
  if (!stored) return 'blocked, run radar check auto on again';
  let count = stored;
  // spec 006-auto-check D10
  const record = await readCheckRecord(db);
  if (!record.eval?.passed || record.eval.version !== CHECK_VERSION)
    return 'blocked, run radar check eval';
  let input: ReturnType<typeof loadCheckInput>;
  try {
    input = loadCheckInput(opts.rubricPath, opts.profilePath);
  } catch {
    return 'blocked, the rubric or the facts cannot be read';
  }
  const { rubric, facts } = input;
  const print = fingerprint(rubric, facts);
  // spec 006-auto-check D5: the folder of `claude` comes first
  const env = {
    ...opts.env,
    PATH: [claudeDir, opts.env.PATH].filter(Boolean).join(delimiter),
  };

  const failedToday = onDay(count, began).failedToday;
  const waiting = (await listAutoWaiting(db, began)).filter(
    (p) => !failedToday.includes(p.id),
  );

  // spec 006-auto-check D7: a failed call, also an answer whose verdict cannot be saved
  const countFailure = (id: number) => {
    count = {
      ...count,
      failuresInARow: count.failuresInARow + 1,
      lastFailureAt: opts.now().toISOString(),
      failedToday: [...count.failedToday, id],
    };
  };

  // spec 006-auto-check D3, D4, D6, D7: asked before each call
  const stop = () => {
    const now = opts.now();
    return (
      !readSwitch(opts.folder) ||
      now.getTime() - began.getTime() > MAX_CHECK_MS ||
      now.getTime() - opts.startedAt.getTime() > MAX_INTO_RUN_MS ||
      waitEnds(count, now) !== null ||
      onDay(count, now).calls >= MAX_CALLS
    );
  };

  await callEach(
    waiting,
    async (p) => {
      // spec 006-auto-check D3: the call is counted on disk before it starts
      const today = onDay(count, opts.now());
      // spec 006-auto-check FR-003: the clock can differ from that of the stop test
      if (today.calls >= MAX_CALLS) return { kind: 'failed' };
      count = { ...today, calls: today.calls + 1 };
      writeCount(opts.folder, count);
      const answer = await callClaude(
        opts.run,
        env,
        buildInput(rubric, facts, p),
      );
      // after an answer, the verdict is saved first (FR-004)
      if (answer.kind === 'failed') {
        countFailure(p.id);
        writeCount(opts.folder, count);
      }
      return answer;
    },
    // spec 006-auto-check FR-004: each verdict is saved at once, in its own transaction
    async (p, { verdict, reason }) => {
      try {
        await opts.withTransaction(db, (tx) =>
          saveCheckVerdict(
            tx,
            p.id,
            { verdict, reason, fingerprint: print },
            opts.now(),
          ),
        );
      } catch (error) {
        countFailure(p.id);
        writeCount(opts.folder, count);
        throw error;
      }
      // only a saved verdict ends the failures in a row (D7)
      count = { ...count, failuresInARow: 0 };
      writeCount(opts.folder, count);
    },
    stop,
  );

  const now = opts.now();
  const calls = `${onDay(count, now).calls} of ${MAX_CALLS} calls today`;
  const next = waitEnds(count, now);
  // spec 006-auto-check D9: the wait can be over with no call made
  const state = next
    ? `stopped after failed calls, next try after ${hhmm(next)}, ${calls}`
    : count.failuresInARow >= FAILURES_TO_STOP
      ? 'stopped after failed calls, next try when a posting waits'
      : `ok, ${calls}${count.failuresInARow ? ', last call failed' : ''}`;
  // spec 006-auto-check D10 (OP3): a changed rubric or fact file does not block
  return record.eval.fingerprint === print
    ? state
    : `${state}, rubric or facts changed since the eval`;
}
