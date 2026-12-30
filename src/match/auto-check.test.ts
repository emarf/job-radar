import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquireLock } from '../alert/state.ts';
import { connect } from '../db.ts';
import { countUnchecked } from '../query/experience.ts';
import { autoCheck, type AutoCheckOptions } from './auto-check.ts';
import {
  deleteSwitch,
  readCount,
  readSwitch,
  writeCount,
  writeSwitch,
  type AutoCount,
} from './auto-state.ts';
import { withCheckLock } from './check.ts';
import {
  ANSWER_SCHEMA,
  CHECK_VERSION,
  fingerprint,
  INSTRUCTIONS,
} from './check-input.ts';
import type { ProcessRunner } from './claude-runner.ts';
import { saveEval, saveOwnerAnswer } from './experience-store.ts';
import { loadFacts, loadProfile } from './profile.ts';

const RUBRIC = '## Must have\n## Deal-breakers\n## Nice to have\n';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (hour: number, minute = 0, day = 28) =>
  new Date(2026, 11, day, hour, minute);

let db: pg.Client;
let companyId: number;
let folder: string;
let clock: Date;
let called: string[]; // posting titles, in call order
let calls: Parameters<ProcessRunner>[];
let answers: Record<string, string>; // title -> verdict or 'failed'
let takes: number; // how long one call takes
let during: (n: number) => unknown; // runs inside the n-th call

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  for (const t of [
    'companies',
    'postings',
    'labels',
    'check_record',
    'matches',
  ])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
  const { rows } = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('Acme', 'lever', 'acme') RETURNING id",
  );
  companyId = rows[0].id;

  folder = mkdtempSync(join(tmpdir(), 'radar-auto-'));
  writeFileSync(join(folder, 'rubric.md'), RUBRIC);
  writeFileSync(join(folder, 'f.md'), '### React\n5 years\n');
  writeFileSync(
    join(folder, 'profile.yaml'),
    'version: v1\ntarget: x\nspokenLanguages: [english]\nfactSources:\n  - {path: f.md, split: h3}\n',
  );
  writeSwitch(folder, { claudeDir: '/opt/claude/bin' });
  writeCount(folder, count());
  await passEval();
  clock = at(10);
  called = [];
  calls = [];
  answers = {};
  takes = 0;
  during = () => {};
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
  rmSync(folder, { recursive: true, force: true });
});

const count = (o: Partial<AutoCount> = {}): AutoCount => ({
  day: '2026-12-28',
  calls: 0,
  failedToday: [],
  failuresInARow: 0,
  lastFailureAt: null,
  last: null,
  ...o,
});

const facts = () => loadFacts(loadProfile(join(folder, 'profile.yaml'))).facts;

const passEval = (o: { passed?: boolean; version?: string } = {}) =>
  saveEval(db, {
    at: at(9).toISOString(),
    version: o.version ?? CHECK_VERSION,
    fingerprint: fingerprint(RUBRIC, [
      {
        sourceFile: 'f.md',
        heading: 'React',
        text: '5 years',
        kind: 'strength',
      },
    ]),
    passed: o.passed ?? true,
    labels: 30,
    fits: 11,
    nos: 19,
    oldest: at(9).toISOString(),
    newest: at(9).toISOString(),
    agreed: 25,
    fitsRejected: 1,
    unsure: 3,
    titleRuleAgreed: 17,
  });

// `age` in hours before 09:00, so a smaller age is a newer posting
async function posting(title: string, age = 1, role: string | null = null) {
  const seen = new Date(at(9).getTime() - age * HOUR);
  const { rows } = await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
       location_verdict, location_reason, role_reason, baseline, first_seen_at, last_seen_at,
       description_text)
     VALUES ($1, $2, $2, 'Warsaw', 'https://x/' || $2, 'h', 'ok', 'Warsaw', $3, false, $4, $4, 'Build.')
     RETURNING id`,
    [companyId, title, role, seen],
  );
  return rows[0].id as number;
}

const many = async (n: number) => {
  for (let i = 1; i <= n; i++) await posting(`P${i}`, i);
};

const run: ProcessRunner = async (file, args, opts) => {
  const title = /"title":"([^"]+)"/.exec(opts.input)![1];
  called.push(title);
  calls.push([file, args, opts]);
  await during(called.length);
  clock = new Date(clock.getTime() + takes);
  const verdict = answers[title] ?? 'fits';
  if (verdict === 'failed') throw new Error('not signed in');
  return {
    code: 0,
    stdout: JSON.stringify({
      subtype: 'success',
      structured_output: { verdict, reason: `why ${title}` },
    }),
  };
};

// one run that reaches the check now
const check = (o: Partial<AutoCheckOptions> = {}) =>
  autoCheck(db, {
    folder,
    now: () => clock,
    startedAt: clock,
    withTransaction: (tx, fn) => fn(tx),
    run,
    env: { PATH: '/usr/bin:/bin' },
    rubricPath: join(folder, 'rubric.md'),
    profilePath: join(folder, 'profile.yaml'),
    isAlive: () => true,
    ...o,
  });

const experience = async () =>
  Object.fromEntries(
    (
      await db.query(
        `SELECT title, experience_verdict AS v, experience_source AS s
         FROM postings WHERE experience_verdict IS NOT NULL`,
      )
    ).rows.map((r) => [r.title, `${r.v}/${r.s}`]),
  );

const putCount = (text: string) =>
  writeFileSync(join(folder, 'check', 'auto-state.json'), text);

describe('what the step checks', () => {
  // S1.2, spec 006-auto-check D2
  it('makes no call for a title that the rule dropped, and leaves it unchecked', async () => {
    await posting('Fits', 1);
    await posting('Dropped', 2, 'manager');
    expect(await check()).toBe('ok, 1 of 30 calls today');
    expect(called).toEqual(['Fits']);
    expect(await experience()).toEqual({ Fits: 'fits/check' });
    expect(await countUnchecked(db, clock)).toBe(1);
  });

  // S1.4, spec 006-auto-check D3
  it('makes only the calls left today, for the newest postings', async () => {
    await many(5);
    writeCount(folder, count({ calls: 28 }));
    expect(await check()).toBe('ok, 30 of 30 calls today');
    expect(called).toEqual(['P1', 'P2']);
    await check();
    expect(called).toHaveLength(2);
  });

  // S1.5, spec 006-auto-check D8
  it('does not check again a posting rejected with an older rubric', async () => {
    await posting('Rejected');
    await db.query(
      `UPDATE postings SET experience_verdict = 'no', experience_reason = 'why',
         experience_at = $1, experience_source = 'check', experience_fingerprint = 'old'`,
      [at(9)],
    );
    await check();
    expect(called).toEqual([]);
  });
});

describe('the call', () => {
  // S2.3, spec 006-auto-check D5, D11, FR-008
  it('is that of the manual check, with the stored folder first in the PATH', async () => {
    await posting('Engineer');
    await check({
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/x',
        USER: 'x',
        LOGNAME: 'x',
        LANG: 'en_US.UTF-8',
        TMPDIR: '/tmp/x',
        ANTHROPIC_API_KEY: 'sk-fake',
        TELEGRAM_BOT_TOKEN: 'tg-fake',
        DATABASE_URL: 'postgres://fake',
      },
    });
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
        RUBRIC,
        '</rubric>',
        '<facts>',
        '[{"kind":"strength","heading":"React","text":"5 years"}]',
        '</facts>',
        '<posting>',
        '{"title":"Engineer","company":"Acme","location":"Warsaw","department":null,"salary":null,"description":"Build."}',
        '</posting>',
      ].join('\n'),
    );
    expect(opts.env).toEqual({
      PATH: '/opt/claude/bin:/usr/bin:/bin',
      HOME: '/home/x',
      USER: 'x',
      LOGNAME: 'x',
      LANG: 'en_US.UTF-8',
      TMPDIR: '/tmp/x',
    });
    expect(opts.timeout).toBe(120_000);
  });

  it('gets only the stored folder when the run has no PATH', async () => {
    await posting('A');
    await check({ env: {} });
    expect(calls[0][2].env).toEqual({ PATH: '/opt/claude/bin' });
  });
});

describe('the switch', () => {
  // spec 006-auto-check D4
  it.each(['missing', 'broken'])(
    'means off when it is %s: no call, nothing written',
    async (how) => {
      await posting('A');
      deleteSwitch(folder);
      if (how === 'broken')
        writeFileSync(join(folder, 'check', 'auto.json'), '{');
      expect(await check()).toBeUndefined();
      expect(called).toEqual([]);
      expect(readCount(folder)).toEqual(count());
    },
  );

  // S2.5
  it('stops new calls when it is turned off in the middle, and stays off', async () => {
    await many(3);
    during = () => deleteSwitch(folder);
    expect(await check()).toBe('ok, 1 of 30 calls today');
    expect(called).toEqual(['P1']);
    expect(await experience()).toEqual({ P1: 'fits/check' });
    expect(readSwitch(folder)).toBeNull();
  });
});

describe('failed calls', () => {
  const signedOut = async () => {
    await many(8);
    for (let i = 1; i <= 8; i++) answers[`P${i}`] = 'failed';
  };

  // S3.1 in the step, spec 006-auto-check D7
  it('stops after 2 failed calls and names the next try', async () => {
    await signedOut();
    clock = at(14, 3);
    expect(await check()).toBe(
      'stopped after failed calls, next try after 20:03, 2 of 30 calls today',
    );
    expect(called).toEqual(['P1', 'P2']);
  });

  // S3.2
  it('waits 6 hours, makes one call, and waits again when it fails', async () => {
    await signedOut();
    clock = at(14, 3);
    await check();
    for (let hour = 15; hour <= 19; hour++) {
      clock = at(hour);
      await check();
    }
    clock = at(20, 2);
    await check();
    expect(called).toHaveLength(2);

    clock = at(20, 3);
    expect(await check()).toBe(
      'stopped after failed calls, next try after 02:03, 3 of 30 calls today',
    );
    expect(called).toEqual(['P1', 'P2', 'P3']);
  });

  // S3.3
  it('goes on normally when a call works again', async () => {
    await posting('A', 1);
    await posting('B', 2);
    writeCount(
      folder,
      count({
        calls: 2,
        failuresInARow: 2,
        lastFailureAt: at(4).toISOString(),
      }),
    );
    expect(await check()).toBe('ok, 4 of 30 calls today');
    expect(called).toEqual(['A', 'B']);
    expect(readCount(folder)).toMatchObject({ failuresInARow: 0 });
  });

  // C2, spec 006-auto-check D7: a verdict that cannot be saved is a failed call
  const noSave: Partial<AutoCheckOptions> = {
    withTransaction: () => Promise.reject(new Error('save')),
  };

  it('does not send a posting again that day when its verdict cannot be saved', async () => {
    await posting('A');
    expect(await check(noSave)).toBe('failed in this run');
    expect(readCount(folder)).toMatchObject({
      failuresInARow: 1,
      lastFailureAt: at(10).toISOString(),
    });
    clock = at(11);
    expect(await check()).toBe('ok, 1 of 30 calls today, last call failed');
    expect(called).toEqual(['A']);
  });

  it('stops for 6 hours after two save errors in a row', async () => {
    await many(3);
    await check(noSave);
    clock = at(11);
    await check(noSave);
    clock = at(12);
    expect(await check()).toBe(
      'stopped after failed calls, next try after 17:00, 2 of 30 calls today',
    );
    expect(called).toEqual(['P1', 'P2']);
  });

  it('counts a save error after a failed call as the second failure', async () => {
    await many(3);
    answers = { P1: 'failed' };
    expect(await check(noSave)).toBe('failed in this run');
    expect(called).toEqual(['P1', 'P2']);
    expect(readCount(folder)).toMatchObject({ failuresInARow: 2 });
    clock = at(11);
    await check();
    expect(called).toEqual(['P1', 'P2']);
  });

  // C3, spec 006-auto-check D9
  it('says that the next try needs a posting when the wait is over', async () => {
    writeCount(
      folder,
      count({ failuresInARow: 2, lastFailureAt: at(4).toISOString() }),
    );
    expect(await check()).toBe(
      'stopped after failed calls, next try when a posting waits',
    );
    expect(called).toEqual([]);
  });

  // S3.4
  it('gives a posting that fails one call a day', async () => {
    await posting('A');
    answers = { A: 'failed' };
    for (let hour = 10; hour < 15; hour++) {
      clock = at(hour);
      expect(await check()).toBe('ok, 1 of 30 calls today, last call failed');
    }
    expect(called).toEqual(['A']);

    clock = at(10, 0, 29);
    await check();
    expect(called).toEqual(['A', 'A']);
  });
});

describe('the time limits', () => {
  // S3.5, spec 006-auto-check D6
  it('starts no call later than 10 minutes, and the next run goes on', async () => {
    await many(20);
    takes = MINUTE;
    await check();
    expect(called).toHaveLength(11); // at 0, 1, ... 10 minutes
    await check();
    expect(called).toHaveLength(20);
  });

  it('starts no call later than 30 minutes into the run', async () => {
    await many(3);
    expect(
      await check({ startedAt: new Date(clock.getTime() - 31 * MINUTE) }),
    ).toBe('ok, 0 of 30 calls today');
    expect(called).toEqual([]);

    takes = MINUTE;
    await check({ startedAt: new Date(clock.getTime() - 30 * MINUTE) });
    expect(called).toEqual(['P1']);
  });
});

// spec 006-auto-check D3
describe('the daily count', () => {
  it('starts at 0 on a later day', async () => {
    await posting('A');
    writeCount(folder, count({ day: '2026-12-27', calls: 30 }));
    expect(await check()).toBe('ok, 1 of 30 calls today');
    expect(readCount(folder)).toMatchObject({ day: '2026-12-28', calls: 1 });
  });

  it('goes on with the old count on an earlier day', async () => {
    await posting('A');
    writeCount(folder, count({ day: '2026-12-29', calls: 30 }));
    expect(await check()).toBe('ok, 30 of 30 calls today');
    expect(called).toEqual([]);
  });

  it('starts again in the middle of a run that passes midnight', async () => {
    await many(4);
    writeCount(folder, count({ calls: 28 }));
    clock = at(23, 58);
    takes = MINUTE;
    expect(await check()).toBe('ok, 2 of 30 calls today');
    expect(called).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(readCount(folder)).toMatchObject({ day: '2026-12-29', calls: 2 });
  });

  // FR-003: a clock set back over midnight between the stop test and the count
  it('makes no 31st call when the clock goes back before the count', async () => {
    await posting('A');
    writeCount(folder, count({ calls: 30 }));
    let reads = 0;
    // the third read is that of the stop test
    await check({
      startedAt: at(23, 59),
      now: () => (++reads === 3 ? at(0, 0, 29) : at(23, 59)),
    });
    expect(called).toEqual([]);
    expect(readCount(folder)).toMatchObject({ day: '2026-12-28', calls: 30 });
  });

  // FR-004
  it('saves the verdict when the count cannot be written after the answer', async () => {
    await posting('A');
    during = () =>
      mkdirSync(join(folder, 'check', `auto-state.json.${process.pid}.tmp`));
    expect(await check()).toBe('failed in this run');
    expect(await experience()).toEqual({ A: 'fits/check' });
  });

  // S3.7
  it('is on disk before the call, so a crash loses no count and no verdict', async () => {
    await many(8);
    const seen: number[] = [];
    during = () => seen.push(readCount(folder)!.calls);
    let saves = 0;
    await check({
      withTransaction: (tx, fn) => {
        if (++saves === 5) throw new Error('crash');
        return fn(tx);
      },
    });
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(readCount(folder)).toMatchObject({ calls: 5 });
    expect(Object.keys(await experience())).toEqual(['P1', 'P2', 'P3', 'P4']);
  });

  // S3.8
  it.each(['missing', 'broken'])(
    'makes no call when the count file is %s, and does not write one',
    async (how) => {
      await posting('A');
      if (how === 'broken') putCount('{');
      else rmSync(join(folder, 'check', 'auto-state.json'));
      expect(await check()).toBe('blocked, run radar check auto on again');
      expect(called).toEqual([]);
      expect(readCount(folder)).toBeNull();
    },
  );

  it('makes no call when the count file cannot be written', async () => {
    await posting('A');
    // the lock is taken in the same folder, so block only the temporary file
    mkdirSync(join(folder, 'check', `auto-state.json.${process.pid}.tmp`));
    expect(await check()).toBe('failed in this run');
    expect(called).toEqual([]);
  });
});

describe('the eval, the rubric and the facts', () => {
  // spec 006-auto-check D10, FR-007
  it.each(['failed', 'old', 'missing'])(
    'makes no call with a %s eval',
    async (how) => {
      await posting('A');
      if (how === 'missing') await db.query('DELETE FROM check_record');
      else await passEval(how === 'old' ? { version: 'x' } : { passed: false });
      expect(await check()).toBe('blocked, run radar check eval');
      expect(called).toEqual([]);
    },
  );

  it('calls with a passed eval, and says when the rubric changed', async () => {
    await posting('A', 1);
    writeFileSync(join(folder, 'rubric.md'), `${RUBRIC}more\n`);
    expect(await check()).toBe(
      'ok, 1 of 30 calls today, rubric or facts changed since the eval',
    );
    expect(called).toEqual(['A']);
  });

  it('says it too when a fact changed and the check is stopped', async () => {
    await posting('A');
    writeFileSync(join(folder, 'f.md'), '### React\n6 years\n');
    writeCount(
      folder,
      count({ failuresInARow: 2, lastFailureAt: at(9).toISOString() }),
    );
    expect(await check()).toBe(
      'stopped after failed calls, next try after 15:00, 0 of 30 calls today, rubric or facts changed since the eval',
    );
  });

  it.each(['rubric.md', 'f.md'])('makes no call without %s', async (file) => {
    await posting('A');
    rmSync(join(folder, file));
    expect(await check()).toBe(
      'blocked, the rubric or the facts cannot be read',
    );
    expect(called).toEqual([]);
  });
});

describe('errors', () => {
  // S3.6, spec 006-auto-check D7, FR-005
  it('does not throw on a failed query, and releases the lock', async () => {
    const broken = { query: async () => Promise.reject(new Error('db')) };
    await expect(
      autoCheck(broken as never, {
        folder,
        now: () => clock,
        startedAt: clock,
        withTransaction: (tx, fn) => fn(tx),
        run,
        env: {},
        rubricPath: join(folder, 'rubric.md'),
        profilePath: join(folder, 'profile.yaml'),
        isAlive: () => true,
      }),
    ).resolves.toBe('failed in this run');
    expect(readCount(folder)!.last?.state).toBe('failed in this run');
    expect(
      (await acquireLock(join(folder, 'check'), clock, () => true)).status,
    ).toBe('acquired');
  });

  it('does not throw when the lock cannot be taken', async () => {
    chmodSync(join(folder, 'check'), 0o500);
    try {
      expect(await check()).toBe('failed in this run');
    } finally {
      chmodSync(join(folder, 'check'), 0o700);
    }
  });
});

describe('the stored state', () => {
  // spec 006-auto-check D9
  it('has the last state and its time', async () => {
    await check();
    expect(readCount(folder)!.last).toEqual({
      state: 'ok, 0 of 30 calls today',
      at: clock.toISOString(),
    });
  });
});

describe('the manual check', () => {
  // S4.1, spec 006-auto-check D8
  it.each([0, 3])(
    'makes the step wait when it holds the lock for %s hours',
    async (hours) => {
      await posting('A');
      await acquireLock(
        join(folder, 'check'),
        new Date(clock.getTime() - hours * HOUR),
        () => true,
      );
      expect(await check()).toBe('waits, a manual check is open');
      expect(called).toEqual([]);
      expect(readCount(folder)).toEqual(count());
      // the lock is still that of the manual check
      expect(await check()).toBe('waits, a manual check is open');
    },
  );

  // S4.2
  it('cannot start while the step is in a call', async () => {
    await posting('A');
    const printed: string[] = [];
    let code: number | undefined;
    during = async () => {
      code = await withCheckLock(
        {
          isTTY: true,
          ask: async () => null,
          print: (l) => printed.push(l),
        },
        {
          folder,
          now: () => clock,
          isAlive: () => true,
          onSignal: () => () => {},
        },
        async () => 0,
      );
    };
    await check();
    expect(code).toBe(1);
    expect(printed).toEqual(['a check is running']);
  });

  // S4.3
  it('keeps the answer of the owner', async () => {
    const id = await posting('A');
    await saveOwnerAnswer(db, id, 'no', 'check-answer', at(9));
    await check();
    await check();
    expect(called).toEqual([]);
    expect(await experience()).toEqual({ A: 'no/owner' });
  });
});
