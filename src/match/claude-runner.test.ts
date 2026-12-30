import { existsSync, readdirSync, realpathSync } from 'node:fs';
import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import {
  ANSWER_SCHEMA,
  buildInput,
  INSTRUCTIONS,
  type CheckAnswer,
} from './check-input.ts';
import {
  callClaude,
  callEach,
  callEachShown,
  claudeRunner,
  type ProcessRunner,
} from './claude-runner.ts';

const ok = JSON.stringify({
  type: 'result',
  subtype: 'success',
  structured_output: { verdict: 'fits', reason: 'React' },
});

function fake(reply: () => ReturnType<ProcessRunner>) {
  const calls: Parameters<ProcessRunner>[] = [];
  const folders: string[][] = [];
  const run: ProcessRunner = (file, args, opts) => {
    calls.push([file, args, opts]);
    folders.push(readdirSync(opts.cwd));
    return reply();
  };
  return { run, calls, folders };
}

describe('callClaude', () => {
  // spec 005-experience-fit D16 (story 6 scenario 7, SC-007)
  it('sends only the fixed arguments, the built input and the allowed variables', async () => {
    const allowed = {
      PATH: '/bin',
      HOME: '/home/x',
      USER: 'x',
      LOGNAME: 'x',
      LANG: 'en_US.UTF-8',
      TMPDIR: '/tmp/x',
    };
    const env = {
      ...allowed,
      ANTHROPIC_API_KEY: 'sk-fake',
      TELEGRAM_BOT_TOKEN: 'tg-fake',
      NOTION_TOKEN: 'notion-fake',
      DATABASE_URL: 'postgres://fake',
    };
    const facts = [
      {
        sourceFile: 'cv-of-jane-doe.md',
        heading: 'React',
        text: '5 years',
        kind: 'strength' as const,
      },
    ];
    const posting = {
      title: 'Engineer',
      company: 'Acme',
      location: null,
      department: null,
      salary: null,
      description: 'Build.',
      label: 'fit-label-fake',
      notionStatus: 'In progress',
    };
    const other = { ...posting, title: 'Other posting' };
    const { run, calls, folders } = fake(async () => ({ code: 0, stdout: ok }));

    const got = await callClaude(run, env, buildInput('R', facts, posting));
    await callClaude(run, env, buildInput('R', facts, other));

    expect(got).toEqual({ kind: 'answer', verdict: 'fits', reason: 'React' });
    const [file, args, opts] = calls[0];
    expect(file).toBe('claude');
    expect(args).toEqual([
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
      'claude-sonnet-5-6',
    ]);
    expect(opts.input).toBe(
      [
        '<rubric>',
        'R',
        '</rubric>',
        '<facts>',
        '[{"kind":"strength","heading":"React","text":"5 years"}]',
        '</facts>',
        '<posting>',
        '{"title":"Engineer","company":"Acme","location":null,"department":null,"salary":null,"description":"Build."}',
        '</posting>',
      ].join('\n'),
    );
    expect(opts.env).toEqual(allowed);
    expect(opts.timeout).toBe(120_000);
    // a new empty folder for each call, removed after it
    expect(folders).toEqual([[], []]);
    expect(calls[1][2].cwd).not.toBe(opts.cwd);
    expect(existsSync(opts.cwd)).toBe(false);
  });

  it('leaves out an allowed variable that is not set', async () => {
    const { run, calls } = fake(async () => ({ code: 0, stdout: ok }));
    await callClaude(run, { PATH: '/bin' }, 'in');
    expect(calls[0][2].env).toEqual({ PATH: '/bin' });
  });

  it('is a failed call when the process does not start or times out', async () => {
    const { run, calls } = fake(async () => {
      throw new Error('ENOENT');
    });
    expect(await callClaude(run, {}, 'in')).toEqual({ kind: 'failed' });
    expect(existsSync(calls[0][2].cwd)).toBe(false);
  });
});

describe('callEach', () => {
  const answered: CheckAnswer = { kind: 'answer', verdict: 'no', reason: 'r' };
  // one call per character: "x" fails
  const run = async (script: string) => {
    const called: number[] = [];
    const stored: number[] = [];
    const totals = await callEach(
      Array.from(script, (_, i) => i),
      async (i) => {
        called.push(i);
        return script[i] === 'x' ? { kind: 'failed' } : answered;
      },
      async (i) => void stored.push(i),
    );
    return { ...totals, called, stored };
  };

  it('goes on after one failure, also many times (D17)', async () => {
    expect(await run('x.x.x.')).toEqual({
      failed: 3,
      stopped: false,
      called: [0, 1, 2, 3, 4, 5],
      stored: [1, 3, 5],
    });
  });

  it('stops after two failed calls in a row', async () => {
    expect(await run('.xx..')).toEqual({
      failed: 2,
      stopped: true,
      called: [0, 1, 2],
      stored: [0],
    });
  });

  it('waits for each answer to be stored before the next call', async () => {
    const log: string[] = [];
    await callEach(
      [1, 2],
      async (i) => (log.push(`call ${i}`), answered),
      async (i) => {
        await new Promise((r) => setTimeout(r, 5));
        log.push(`stored ${i}`);
      },
    );
    expect(log).toEqual(['call 1', 'stored 1', 'call 2', 'stored 2']);
  });
});

// The real runner, with node in place of claude (FR-014: no test starts claude).
describe('claudeRunner', () => {
  const base = { input: '', env: {}, cwd: realpathSync('.'), timeout: 5000 };
  const node = (code: string, opts: object = {}) =>
    claudeRunner(process.execPath, ['-e', code], { ...base, ...opts });

  it('gives stdin, the variables and the folder to the process, nothing more', async () => {
    vi.stubEnv('RUNNER_CANARY', 'secret');
    const { code, stdout } = await node(
      `const v = require('node:process')
       let s = ''
       v.stdin.on('data', (d) => (s += d)).on('end', () =>
         console.log(JSON.stringify([s, v['env'].A, v['env'].RUNNER_CANARY ?? null, v.cwd()])))`,
      { input: 'żółć', env: { A: '1' } },
    );
    vi.unstubAllEnvs();
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual(['żółć', '1', null, base.cwd]);
  });

  it('returns the exit code and stdout of a failed process', async () => {
    expect(await node(`console.log('out');process.exitCode=3`)).toEqual({
      code: 3,
      stdout: 'out\n',
    });
  });

  it('survives a process that exits before it reads a long input', async () => {
    const input = 'x'.repeat(5_000_000);
    expect((await node('process.exit(1)', { input })).code).toBe(1);
  });

  it('rejects when the process does not start', async () => {
    await expect(
      claudeRunner('no-such-program-005', [], base),
    ).rejects.toThrow();
  });

  it('kills the process and rejects after the timeout', async () => {
    await expect(
      node(`process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`, {
        timeout: 300,
      }),
    ).rejects.toThrow();
  });
});

// spec 006-auto-check D6
describe('callEach with a stop test', () => {
  it('asks before each call and makes no call after it says stop', async () => {
    const called: number[] = [];
    await callEach(
      [1, 2, 3],
      async (i) => (
        called.push(i),
        { kind: 'answer', verdict: 'no', reason: 'r' }
      ),
      async () => {},
      () => called.length === 2,
    );
    expect(called).toEqual([1, 2]);
  });
});

describe('callEachShown', () => {
  const answered: CheckAnswer = { kind: 'answer', verdict: 'no', reason: 'r' };
  const terminal = (log: string[]) => ({
    isTTY: true,
    ask: async () => null,
    print: (line: string) => log.push(line),
    status: (line: string) => log.push(`status ${line}`),
  });

  it('counts each call before it starts, also the failed ones, and ends clean', async () => {
    const log: string[] = [];
    const totals = await callEachShown(
      terminal(log),
      ['.', 'x', '.', 'x', 'x', '.'],
      async (c) => (
        log.push(`call ${c}`),
        c === 'x' ? { kind: 'failed' } : answered
      ),
      async () => {},
    );
    expect(totals).toEqual({ failed: 3, stopped: true });
    expect(log).toEqual([
      'status checking 1 of 6',
      'call .',
      'status checking 2 of 6',
      'call x',
      'status checking 3 of 6, 1 failed',
      'call .',
      'status checking 4 of 6, 1 failed',
      'call x',
      'status checking 5 of 6, 2 failed',
      'call x',
      'status ',
    ]);
  });

  it('removes the counter when an answer cannot be saved', async () => {
    const log: string[] = [];
    await expect(
      callEachShown(
        terminal(log),
        [1],
        async () => answered,
        async () => {
          throw new Error('no database');
        },
      ),
    ).rejects.toThrow('no database');
    expect(log).toEqual(['status checking 1 of 1', 'status ']);
  });
});
