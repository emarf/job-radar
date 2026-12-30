import { createInterface } from 'node:readline';
import type { Command } from 'commander';
import { isAlive } from '../alert/state.ts';
import { connect, type Db } from '../db.ts';
import { deleteSwitch } from '../match/auto-state.ts';
import { turnAutoOn } from '../match/auto-switch.ts';
import { runEval } from '../match/check-eval.ts';
import { labelSession } from '../match/check-label.ts';
import { loadCheckInput, runCheck, withCheckLock } from '../match/check.ts';
import { claudeRunner, type ProcessRunner } from '../match/claude-runner.ts';
import type { Terminal } from '../match/terminal.ts';
import {
  releaseLockOnSignal,
  stateFolder,
  withTransaction,
} from './alert-commands.ts';

export type CheckDeps = {
  now: () => Date;
  openDb: () => Promise<Db & { end(): Promise<unknown> }>;
  // the caller owns the transaction (VIII); tests pass a plain call
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  terminal: Terminal;
  run: ProcessRunner;
  env: Record<string, string | undefined>;
  folder: string; // run state folder
  isAlive: (pid: number) => boolean | Promise<boolean>;
  onSignal: (folder: string) => () => void;
  rubricPath: string;
  profilePath: string; // the profile that the hourly run reads
  setExitCode: (code: number) => void;
};

// spec 005-experience-fit D18: one readline per question, so no interface is open during the calls and
// Ctrl-C then ends the process as usual
export function realTerminal(
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  output: NodeJS.WritableStream & { isTTY?: boolean } = process.stdout,
): Terminal {
  let closed = false;
  return {
    isTTY: Boolean(input.isTTY && output.isTTY),
    ask: (question) =>
      new Promise((resolve) => {
        if (closed) return resolve(null);
        const rl = createInterface({ input, output });
        let answered = false;
        // our own rl.close() ends here too; only a close without an answer means the input is closed
        rl.on('close', () => {
          if (!answered) closed = true;
          resolve(null);
        });
        // in a terminal, readline takes Ctrl-C for itself: give it back to the process
        rl.on('SIGINT', () => process.kill(process.pid, 'SIGINT'));
        rl.question(`${question} `, (reply) => {
          answered = true;
          resolve(reply);
          rl.close();
        });
      }),
    print: (line) => output.write(`${line}\n`),
    // back to the first column, then erase to the end: a shorter line leaves nothing of a longer one
    status: (line) => output.write(`\r\x1b[K${line}`),
  };
}

export function realCheckDeps(): CheckDeps {
  return {
    now: () => new Date(),
    openDb: connect,
    withTransaction,
    terminal: realTerminal(),
    run: claudeRunner,
    env: process.env,
    folder: stateFolder(),
    isAlive,
    onSignal: (folder) => releaseLockOnSignal(folder),
    rubricPath: 'rubric.md',
    profilePath: 'profile.yaml',
    setExitCode: (code) => {
      process.exitCode = code;
    },
  };
}

// spec 005-experience-fit D5, FR-001, FR-002: terminal and lock, then rubric and facts, then the database
export function registerCheckCommands(program: Command, d: CheckDeps): void {
  const term = d.terminal;

  const alone = async (fn: () => Promise<0 | 1>) =>
    d.setExitCode(await withCheckLock(term, d, fn));

  const withDb = async (fn: (db: Db) => Promise<0 | 1>) => {
    const db = await d.openDb();
    try {
      return await fn(db);
    } finally {
      await db.end();
    }
  };

  // the commands that read the rubric and the facts
  const calling = (
    profilePath: string,
    fn: typeof runCheck | typeof runEval | typeof turnAutoOn,
  ) =>
    alone(async () => {
      let input;
      try {
        input = loadCheckInput(d.rubricPath, profilePath);
      } catch (error) {
        term.print((error as Error).message);
        return 1;
      }
      return withDb((db) =>
        fn(db, term, {
          now: d.now,
          withTransaction: d.withTransaction,
          run: d.run,
          env: d.env,
          folder: d.folder,
          ...input,
        }),
      );
    });

  // --profile is on `check` only; commander takes it also after a subcommand
  const check = program
    .command('check')
    .description(
      'check new postings against your experience with Claude Code, then ask about the unsure ones',
    )
    .option('--profile <path>', 'profile file (fact sources)', 'profile.yaml');
  check.action(({ profile }: { profile: string }) =>
    calling(profile, runCheck),
  );

  check
    .command('label')
    .description('label fresh postings fit or not, blind, for radar check eval')
    .action(() =>
      alone(() =>
        withDb(async (db) => {
          await labelSession(db, term, {
            now: d.now,
            withTransaction: d.withTransaction,
          });
          return 0;
        }),
      ),
    );

  check
    .command('eval')
    .description('compare the check with your labels: pass or fail')
    .action(() => calling(check.opts().profile, runEval));

  const auto = check
    .command('auto')
    .description('let the hourly run check new postings without a question');

  auto
    .command('on')
    .description('say what is sent, ask, and turn the automatic check on')
    .action(() => {
      // spec 006-auto-check D5: the consent must show the facts that the hourly run sends
      if (check.opts().profile !== 'profile.yaml') {
        term.print(
          'auto on takes no --profile: the hourly run reads profile.yaml.',
        );
        return d.setExitCode(1);
      }
      return calling(d.profilePath, turnAutoOn);
    });

  // spec 006-auto-check D4: no terminal and no lock, so it works at any time
  auto
    .command('off')
    .description('turn the automatic check off')
    .action(() => {
      deleteSwitch(d.folder);
      term.print('automatic check is off. No new call starts.');
    });
}
