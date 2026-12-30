import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Db } from '../db.ts';
import { readCheckRecord } from '../query/experience.ts';
import { listAutoWaiting } from './auto-check.ts';
import {
  localDay,
  MAX_CALLS,
  readCount,
  writeCount,
  writeSwitch,
} from './auto-state.ts';
import { askOne } from './check-eval.ts';
import { CHECK_VERSION } from './check-input.ts';
import type { Fact } from './profile.ts';
import type { Terminal } from './terminal.ts';

// the folder in which the PATH finds `claude`; not the target of a link there
function findClaude(path = ''): string | undefined {
  return path.split(delimiter).find((dir) => {
    if (!isAbsolute(dir)) return false;
    const file = join(dir, 'claude');
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

// spec 006-auto-check D5: makes no call. The caller tests the terminal, the lock, the rubric and the
// facts. Returns the exit code.
export async function turnAutoOn(
  db: Db,
  term: Terminal,
  opts: {
    folder: string; // the state folder of feature 1
    now: () => Date;
    env: Record<string, string | undefined>;
    rubric: string;
    facts: Fact[];
  },
): Promise<0 | 1> {
  const record = await readCheckRecord(db);
  // spec 006-auto-check D10
  if (!record.eval?.passed || record.eval.version !== CHECK_VERSION) {
    term.print(
      'no passed eval for the current instructions and model. Run radar check eval.',
    );
    return 1;
  }
  if (!record.firstCheckAt) {
    term.print(
      'no first check yet. Run radar check one time, then turn this on.',
    );
    return 1;
  }
  const claudeDir = findClaude(opts.env.PATH);
  if (!claudeDir) {
    term.print(
      'claude is not in the PATH. Install Claude Code, or add its folder to the PATH.',
    );
    return 1;
  }

  const waiting = (await listAutoWaiting(db, opts.now())).length;
  for (const line of [
    'This goes to Anthropic through Claude Code:',
    `- the whole rubric:\n\n${opts.rubric}`,
    `- your ${opts.facts.length} facts (read them with radar facts)`,
    '- the text of each posting that is checked',
    `When: in every hourly run, with no question, at most ${MAX_CALLS} calls per local day.`,
    `${waiting} postings wait now.`,
    'To turn it off: radar check auto off',
  ])
    term.print(line);
  if ((await askOne(term, 'Turn it on? [y / n]', ['y', 'n'])) !== 'y') return 0;

  const now = opts.now();
  const today = localDay(now);
  const tomorrow = localDay(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  );
  const count = readCount(opts.folder) ?? { day: today, calls: 0 };
  // spec 006-auto-check D3, D5: the count before the switch, so the check never runs without one
  writeCount(opts.folder, {
    ...count,
    // a day far in the future comes from a wrong clock and would keep the check at its maximum
    day: count.day > tomorrow ? today : count.day,
    // spec 006-auto-check D7: ends the wait and frees the postings that failed
    failedToday: [],
    failuresInARow: 0,
    lastFailureAt: null,
    // spec 006-auto-check D9: the status says "no run yet" until the next run
    last: null,
  });
  writeSwitch(opts.folder, { claudeDir });
  term.print(
    'automatic check is on. The next hourly report shows if the calls work.',
  );
  return 0;
}
