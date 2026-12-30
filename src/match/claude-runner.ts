import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ANSWER_SCHEMA,
  CHECK_MODEL,
  classify,
  INSTRUCTIONS,
  type CheckAnswer,
  type Outcome,
} from './check-input.ts';
import type { Terminal } from './terminal.ts';

// Rejects when the process does not start or runs out of time.
export type ProcessRunner = (
  file: string,
  args: string[],
  opts: {
    input: string;
    env: Record<string, string>;
    cwd: string;
    timeout: number;
  },
) => Promise<{ code: number | null; stdout: string }>;

// Argv only, never a shell. Error text of the process is dropped (FR-006).
export const claudeRunner: ProcessRunner = (file, args, { input, ...opts }) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { ...opts, killSignal: 'SIGKILL', maxBuffer: 10 * 1024 * 1024 },
      (error, stdout) => {
        // a string code: it did not start, or wrote too much; killed: the timeout
        if (error && (typeof error.code === 'string' || error.killed))
          reject(error);
        else
          resolve({
            code: error ? ((error.code as number | undefined) ?? null) : 0,
            stdout,
          });
      },
    );
    child.stdin?.on('error', () => {}); // it can exit before it reads all of the input
    child.stdin?.end(input);
  });

const TIMEOUT_MS = 120_000;

// spec 005-experience-fit D16: no tools, no MCP, no customizations, no saved session
const ARGS = [
  '--print',
  '--output-format',
  'json',
  '--json-schema',
  JSON.stringify(ANSWER_SCHEMA),
  '--tools',
  '',
  '--safe-mode',
  '--strict-mcp-config',
  '--system-prompt',
  INSTRUCTIONS,
  '--no-session-persistence',
  '--model',
  CHECK_MODEL,
];

// spec 005-experience-fit D16: an allow list, so no token and no API key reaches the process
const ENV_NAMES = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TMPDIR'];

// spec 005-experience-fit D3, D16: one call, on the subscription, in a new empty folder
export async function callClaude(
  run: ProcessRunner,
  env: Record<string, string | undefined>,
  input: string,
): Promise<CheckAnswer> {
  const cwd = await mkdtemp(path.join(tmpdir(), 'radar-check-'));
  try {
    const allowed = Object.fromEntries(
      ENV_NAMES.flatMap((name) => (env[name] ? [[name, env[name]]] : [])),
    );
    const outcome: Outcome = await run('claude', ARGS, {
      input,
      env: allowed,
      cwd,
      timeout: TIMEOUT_MS,
    }).catch(() => null);
    return classify(outcome);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// spec 005-experience-fit D17: one call at a time; two failed calls in a row stop.
// The number of answers is the number of onAnswer calls.
export async function callEach<T>(
  items: T[],
  call: (item: T) => Promise<CheckAnswer>,
  onAnswer: (
    item: T,
    answer: Extract<CheckAnswer, { kind: 'answer' }>,
  ) => Promise<void>,
  stop: () => boolean = () => false, // spec 006-auto-check D6: asked before each call
): Promise<{ failed: number; stopped: boolean }> {
  let failed = 0;
  let inARow = 0;
  for (const item of items) {
    if (stop()) break;
    const answer = await call(item);
    if (answer.kind === 'answer') {
      inARow = 0;
      await onAnswer(item, answer);
    } else {
      failed++;
      if (++inARow === 2) return { failed, stopped: true };
    }
  }
  return { failed, stopped: false };
}

// spec 005-experience-fit FR-002: callEach for a run that the owner waits for, with a live counter.
// The counter holds numbers only, never text of a posting.
export async function callEachShown<T>(
  term: Terminal,
  items: T[],
  call: (item: T) => Promise<CheckAnswer>,
  onAnswer: (
    item: T,
    answer: Extract<CheckAnswer, { kind: 'answer' }>,
  ) => Promise<void>,
): ReturnType<typeof callEach> {
  let n = 0;
  let failed = 0;
  try {
    return await callEach(
      items,
      async (item) => {
        const errors = failed ? `, ${failed} failed` : '';
        term.status?.(`checking ${++n} of ${items.length}${errors}`);
        const answer = await call(item);
        if (answer.kind === 'failed') failed++;
        return answer;
      },
      onAnswer,
    );
  } finally {
    // also after an error, so that its message starts on a clean line
    term.status?.('');
  }
}
