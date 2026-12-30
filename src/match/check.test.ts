import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScheduled } from '../alert/run.ts';
import { acquireLock } from '../alert/state.ts';
import { runDiscovery } from '../collect/discover.ts';
import { connect } from '../db.ts';
import {
  countUnchecked,
  listOpenQuestions,
  readCheckRecord,
} from '../query/experience.ts';
import { loadCheckInput, runCheck, withCheckLock } from './check.ts';
import { CHECK_VERSION, fingerprint } from './check-input.ts';
import type { ProcessRunner } from './claude-runner.ts';
import { saveEval } from './experience-store.ts';
import type { Fact } from './profile.ts';
import type { Terminal } from './terminal.ts';

vi.mock('../enrich/embed.ts', () => ({ embedPending: vi.fn(async () => 0) }));
vi.mock('../collect/discover.ts', () => ({ runDiscovery: vi.fn() }));
vi.mock('../collect/autodrop.ts', () => ({
  dropDueCompanies: vi.fn(async () => ({ count: 0, reasons: [] })),
}));
vi.mock('../match/match.ts', () => ({ matchAll: vi.fn(async () => 0) }));

const NOW = new Date(2026, 11, 22, 10, 0);
const daysAgo = (n: number) => new Date(2026, 11, 22 - n, 9, 0);
const RUBRIC = '## Must have\n## Deal-breakers\n## Nice to have\n';
const FACTS: Fact[] = [
  { sourceFile: 'f.md', heading: 'React', text: '5 years', kind: 'strength' },
];
const FILTERED = 'Product Engineer, Platform'; // the title rule drops it

let db: pg.Client;
let companyId: number;
let printed: string[];
let asked: string[];
let called: string[]; // posting titles, in call order
let answers: Record<string, string>; // title -> verdict, 'failed' or 'garbage'

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  for (const t of [
    'companies',
    'postings',
    'labels',
    'check_record',
    'matches',
    'fetch_runs',
  ])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
  const { rows } = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('Acme', 'lever', 'acme') RETURNING id",
  );
  companyId = rows[0].id;
  printed = [];
  asked = [];
  called = [];
  answers = {};
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function posting(
  title: string,
  o: {
    seen?: Date;
    role?: string;
    location?: string;
    baseline?: boolean;
    closed?: boolean;
  } = {},
) {
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
       location_verdict, location_reason, role_reason, baseline, closed_at, first_seen_at, last_seen_at)
     VALUES ($1, $2, $2, 'Warsaw', 'https://x/' || $2, 'h', $3, 'Warsaw', $4, $5, $6, $7, $7)`,
    [
      companyId,
      title,
      o.location ?? 'ok',
      o.role ?? null,
      o.baseline ?? false,
      o.closed ? NOW : null,
      o.seen ?? daysAgo(1),
    ],
  );
}

// marked by migration 0010, never sent
const mark = (title: string) =>
  db.query(
    'UPDATE postings SET alerted_at = $2, alert_baseline = true WHERE title = $1',
    [title, daysAgo(4)],
  );

const passEval = (
  o: { passed?: boolean; version?: string; print?: string } = {},
) =>
  saveEval(db, {
    at: NOW.toISOString(),
    version: o.version ?? CHECK_VERSION,
    fingerprint: o.print ?? fingerprint(RUBRIC, FACTS),
    passed: o.passed ?? true,
    labels: 30,
    fits: 11,
    nos: 19,
    oldest: daysAgo(1).toISOString(),
    newest: daysAgo(1).toISOString(),
    agreed: 25,
    fitsRejected: 1,
    unsure: 3,
    titleRuleAgreed: 17,
  });

const run: ProcessRunner = async (_file, _args, { input }) => {
  const title = /"title":"([^"]+)"/.exec(input)![1];
  called.push(title);
  const verdict = answers[title] ?? 'fits';
  if (verdict === 'failed') throw new Error('not signed in');
  return {
    code: 0,
    stdout: JSON.stringify({
      subtype: 'success',
      structured_output:
        verdict === 'garbage' ? 'text' : { verdict, reason: `why ${title}` },
    }),
  };
};

const terminal = (...replies: (string | null)[]): Terminal => ({
  isTTY: true,
  ask: async (q) => {
    asked.push(q);
    return replies.length ? replies.shift()! : null;
  },
  print: (line) => printed.push(line),
});

const check = (replies: (string | null)[] = ['y'], facts = FACTS) =>
  runCheck(db, terminal(...replies), {
    now: () => NOW,
    withTransaction: (tx, fn) => fn(tx),
    rubric: RUBRIC,
    facts,
    run,
    env: {},
  });

const reset = () => {
  printed = [];
  asked = [];
  called = [];
};

const experience = async () =>
  Object.fromEntries(
    (
      await db.query(
        `SELECT title, experience_verdict AS v, experience_source AS s
         FROM postings WHERE experience_verdict IS NOT NULL`,
      )
    ).rows.map((r) => [r.title, `${r.v}/${r.s}`]),
  );

describe('the eval gate', () => {
  const STOP =
    'no passed eval for the current instructions and model. Run radar check eval.';

  it('makes no call with no eval', async () => {
    await posting('A');
    expect(await check()).toBe(1);
    expect(printed).toEqual([STOP]);
    expect(called).toEqual([]);
  });

  it('shows the numbers of a failed eval', async () => {
    await posting('A');
    await passEval({ passed: false });
    expect(await check()).toBe(1);
    expect(printed[0]).toBe(STOP);
    expect(printed).toContain('agreed: 25 of 30, needed 24');
    expect(called).toEqual([]);
  });

  it('makes no call when the instructions or model changed', async () => {
    await posting('A');
    await passEval({ version: 'old' });
    expect(await check()).toBe(1);
    expect(printed[0]).toBe(STOP);
    expect(called).toEqual([]);
  });

  it('warns and goes on when the rubric or facts changed', async () => {
    await posting('A');
    await passEval({ print: 'old' });
    expect(await check()).toBe(0);
    expect(printed[0]).toBe(
      'the rubric or the facts changed since the last eval',
    );
    expect(called).toEqual(['A']);
  });
});

describe('the prompt and the calls', () => {
  beforeEach(() => passEval());

  it('says nothing to check and makes no call', async () => {
    expect(await check()).toBe(0);
    expect(printed).toEqual(['nothing to check']);
    expect(asked).toEqual([]);
  });

  // spec 001-apply-early FR-001 (2026-12-23)
  it('counts and checks nothing over 30 days, also as a re-check or a question', async () => {
    const old = { seen: daysAgo(31), baseline: true };
    await posting('old', old);
    await posting('rejected', old);
    await posting('asked', old);
    await db.query(
      `UPDATE postings SET experience_verdict = CASE title WHEN 'asked' THEN 'unsure' ELSE 'no' END,
         experience_reason = 'why', experience_at = $1, experience_source = 'check',
         experience_fingerprint = 'other' WHERE title IN ('rejected', 'asked')`,
      [NOW],
    );

    expect(await check()).toBe(0);
    expect(printed).toEqual(['nothing to check']);
    expect(asked).toEqual([]);

    await posting('new');
    expect(await check(['n'])).toBe(0);
    expect(asked).toEqual(['1 new. Check? [y / n]']);
  });

  // story 1 scenarios 4, 5, 6
  it('takes the open, new, ok and unclear postings of 14 days, newest first, after a yes', async () => {
    await posting('old', { seen: daysAgo(15) });
    await posting('older', { seen: daysAgo(3) });
    await posting('newer', { role: 'platform' });
    await posting('unclear', { location: 'unclear', seen: daysAgo(2) });
    await posting('dropped', { location: 'drop' });
    await posting('baseline', { baseline: true, role: 'manager' });
    await posting('closed', { closed: true });

    expect(await check(['what', 'new', 'y'])).toBe(0);

    expect(asked).toEqual([
      ...Array(3).fill('3 new. Check? [y / n]'),
      'Fit? [y / n / s]',
    ]);
    expect(called).toEqual(['newer', 'unclear', 'older']);
    expect(printed).toContain('3 checked: 3 fit, 0 do not fit, 0 unsure');
    expect((await readCheckRecord(db)).firstCheckAt).toEqual(NOW);
  });

  it.each(['n', null])('changes nothing on the reply %s', async (reply) => {
    await posting('A');
    expect(await check([reply])).toBe(0);
    expect(called).toEqual([]);
    expect(await experience()).toEqual({});
    expect((await readCheckRecord(db)).firstCheckAt).toBeNull();
  });

  it('counts each verdict and a failed call, and writes no alerted_at', async () => {
    for (const [i, t] of ['A', 'B', 'C', 'D'].entries())
      await posting(t, { seen: daysAgo(i + 1) });
    answers = { B: 'does not fit', C: 'failed', D: 'garbage' };

    expect(await check(['y'])).toBe(0);

    expect(printed).toContain(
      '3 checked: 1 fit, 1 do not fit, 1 unsure, 1 failed',
    );
    expect(await experience()).toEqual({
      A: 'fits/check',
      B: 'no/check',
      D: 'unsure/check',
    });
    const { rows } = await db.query(
      'SELECT 1 FROM postings WHERE alerted_at IS NOT NULL',
    );
    expect(rows).toEqual([]);
  });

  // spec 005-experience-fit FR-002
  it('counts the calls on one line, and removes it before the summary', async () => {
    await posting('A', { seen: daysAgo(1) });
    await posting('B', { seen: daysAgo(2) });
    answers = { A: 'failed' };
    const term = terminal('y');
    term.status = (line) => printed.push(`status ${line}`);

    await runCheck(db, term, {
      now: () => NOW,
      withTransaction: (tx, fn) => fn(tx),
      rubric: RUBRIC,
      facts: FACTS,
      run,
      env: {},
    });

    expect(printed).toEqual([
      'status checking 1 of 2',
      'status checking 2 of 2, 1 failed',
      'status ',
      '1 checked: 1 fit, 0 do not fit, 0 unsure, 1 failed',
    ]);
  });

  // B2, story 6 scenario 3
  it('saves each verdict before the next call', async () => {
    await posting('A', { seen: daysAgo(1) });
    await posting('B', { seen: daysAgo(2) });
    const stored: unknown[] = [];

    await runCheck(db, terminal('y'), {
      now: () => NOW,
      withTransaction: (tx, fn) => fn(tx),
      rubric: RUBRIC,
      facts: FACTS,
      run: async (...args) => {
        stored.push(await experience());
        return run(...args);
      },
      env: {},
    });

    expect(stored).toEqual([{}, { A: 'fits/check' }]);
  });

  // story 6 scenarios 1, 3, 9; SC-006
  it('stops after two failed calls, keeps the work and offers the rest', async () => {
    for (let i = 0; i < 5; i++)
      await posting(`p${i}`, { seen: daysAgo(i + 1) });
    answers = { p2: 'failed', p3: 'failed' };

    expect(await check()).toBe(1);

    expect(called).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(printed).toContain(
      'stopped: 2 of 5 checked. Run `claude` once by hand to see the error.',
    );
    expect(Object.keys(await experience())).toEqual(['p0', 'p1']);

    reset();
    answers = {};
    expect(await check()).toBe(0);
    expect(asked[0]).toBe('3 new. Check? [y / n]');
    expect(called).toEqual(['p2', 'p3', 'p4']);
  });
});

// spec 005-experience-fit D10, D19: story 4
describe('open questions', () => {
  beforeEach(async () => {
    await passEval();
    await posting('A', { seen: daysAgo(1) });
    await posting('B', { seen: daysAgo(2) });
    await posting('C', { seen: daysAgo(3) });
    answers = { A: 'unsure', B: 'unsure', C: 'unsure' };
  });

  it('asks each one after the calls and stores the answer with its label', async () => {
    expect(await check(['y', 'y', 'huh', 'n', 's'])).toBe(0);

    expect(asked.slice(1)).toEqual(Array(4).fill('Fit? [y / n / s]'));
    expect(printed.slice(1, 5)).toEqual(['A', 'Acme', 'https://x/A', 'why A']);
    expect(await experience()).toEqual({
      A: 'fits/owner',
      B: 'no/owner',
      C: 'unsure/check',
    });
    const { rows } = await db.query(
      `SELECT p.title, l.label, l.origin FROM labels l
       JOIN postings p ON p.id = l.posting_id ORDER BY p.title`,
    );
    expect(rows).toEqual([
      { title: 'A', label: 'fit', origin: 'check-answer' },
      { title: 'B', label: 'no', origin: 'check-answer' },
    ]);
  });

  it('asks a skipped or unanswered question again, with no call', async () => {
    await check(['y', null]);
    reset();

    expect(await check(['s', 's', 's'])).toBe(0);

    expect(asked).toEqual(Array(3).fill('Fit? [y / n / s]'));
    expect(called).toEqual([]);
    expect(printed).not.toContain('nothing to check');
  });

  it('asks them also after a stop', async () => {
    await posting('D', { seen: daysAgo(4) });
    await posting('E', { seen: daysAgo(5) });
    answers = { A: 'unsure', B: 'failed', C: 'failed' };

    expect(await check(['y', 'y'])).toBe(1);

    expect(await experience()).toEqual({ A: 'fits/owner' });
  });
});

// spec 005-experience-fit D19 (2026-12-23)
describe('questions on an unclear location', () => {
  beforeEach(() => passEval());

  it('asks one question for a fit and for an unsure, none for a no', async () => {
    const unclear = { location: 'unclear' };
    await posting('Fit', { ...unclear, seen: daysAgo(1) });
    await posting('Unsure', { ...unclear, seen: daysAgo(2) });
    await posting('No', { ...unclear, seen: daysAgo(3) });
    await db.query(
      "UPDATE postings SET location = 'Remote', location_reason = 'no country or time zone'",
    );
    answers = { Unsure: 'unsure', No: 'does not fit' };

    expect(await check(['y', 's', 's'])).toBe(0);

    expect(asked.slice(1)).toEqual(Array(2).fill('Fit? [y / n / s]'));
    expect(printed.slice(1)).toEqual(
      ['Fit', 'Unsure'].flatMap((t) => [
        t,
        'Acme',
        `https://x/${t}`,
        'location: Remote (no country or time zone)',
        `why ${t}`,
      ]),
    );
  });
});

// spec 005-experience-fit D6, D15: story 5
describe('re-check', () => {
  const MORE: Fact[] = [
    ...FACTS,
    { sourceFile: 'f.md', heading: 'NestJS', text: 'x', kind: 'strength' },
  ];

  beforeEach(async () => {
    await passEval();
    await posting('r1');
    await posting('r2');
    answers = { r1: 'does not fit', r2: 'does not fit' };
    await check();
    await posting('n1');
    answers = {};
    reset();
  });

  it('offers no rejected posting while the facts and rubric stay', async () => {
    await check(['n']);
    expect(asked).toEqual(['1 new. Check? [y / n]']);
  });

  it('checks new ones only on "new", and offers the rest again', async () => {
    await check(['new'], MORE);
    expect(asked).toEqual(['1 new, 2 to check again. Check? [y / new / n]']);
    expect(called).toEqual(['n1']);

    reset();
    answers = { r2: 'failed' };
    await check(['y'], MORE);
    expect(asked).toEqual(['2 to check again. Check? [y / n]']);

    reset();
    answers = {};
    await check(['y'], MORE);
    expect(called).toEqual(['r2']);
    expect(await experience()).toMatchObject({
      r1: 'fits/check',
      r2: 'fits/check',
    });
  });

  it('never offers a closed posting or one that the owner rejected', async () => {
    await db.query("UPDATE postings SET closed_at = now() WHERE title = 'r1'");
    await db.query(
      "UPDATE postings SET experience_source = 'owner', experience_fingerprint = NULL WHERE title = 'r2'",
    );
    await check(['n'], MORE);
    expect(asked).toEqual(['1 new. Check? [y / n]']);
  });
});

describe('preflight', () => {
  const folder = () => mkdtempSync(join(tmpdir(), 'radar-check-test-'));
  const lock = (term: Terminal, dir: string, fn: () => Promise<0 | 1>) =>
    withCheckLock(
      term,
      {
        folder: dir,
        now: () => NOW,
        isAlive: () => true,
        onSignal: () => () => {},
      },
      fn,
    );

  // story 1 scenario 9
  it('needs a terminal', async () => {
    const fn = vi.fn(async () => 0 as const);
    const term = { ...terminal(), isTTY: false };
    expect(await lock(term, folder(), fn)).toBe(1);
    expect(printed).toEqual(['radar check needs a terminal']);
    expect(fn).not.toHaveBeenCalled();
  });

  // story 6 scenario 8, research.md R7
  it('runs alone, and frees its lock after an error', async () => {
    const dir = folder();
    let inner: number | undefined;
    await lock(terminal(), dir, async () => {
      inner = await lock(terminal(), dir, async () => 0);
      return 0;
    });
    expect(inner).toBe(1);
    expect(printed).toEqual(['a check is running']);

    await expect(
      lock(terminal(), dir, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    // the run lock of feature 1 was never taken, so it is free
    expect((await acquireLock(dir, NOW, () => true)).status).toBe('acquired');
    expect(await lock(terminal(), dir, async () => 0)).toBe(0);
  });

  it('reads the rubric and the facts, or names the missing file', () => {
    const dir = folder();
    const rubric = join(dir, 'rubric.md');
    const profile = join(dir, 'profile.yaml');
    expect(() => loadCheckInput(rubric, profile)).toThrow(
      'rubric.md: missing or incomplete.',
    );
    writeFileSync(rubric, RUBRIC);
    expect(() => loadCheckInput(rubric, profile)).toThrow('profile.yaml');
    writeFileSync(
      profile,
      'version: v1\ntarget: x\nspokenLanguages: [english]\nfactSources:\n  - {path: f.md, split: h3}\n',
    );
    expect(() => loadCheckInput(rubric, profile)).toThrow('f.md');
    writeFileSync(join(dir, 'f.md'), '### React\n5 years\n');
    expect(loadCheckInput(rubric, profile)).toEqual({
      rubric: RUBRIC,
      facts: FACTS,
    });
  });
});

// one scheduled run that fetches each title with its location; returns the Telegram text
async function scheduled(postings: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'radar-check-run-'));
  writeFileSync(
    join(dir, 'companies.yaml'),
    '- {name: Acme, ats: lever, board: acme}\n',
  );
  writeFileSync(
    join(dir, 'profile.yaml'),
    'version: v1\ntarget: x\nspokenLanguages: [english]\nfactSources:\n  - {path: f.md, split: h3}\n',
  );
  vi.mocked(runDiscovery).mockResolvedValue({ added: 0, sources: {} });
  // without an earlier ok run, this run would be the company's first fetch (a baseline)
  await db.query(
    "INSERT INTO fetch_runs (company_id, started_at, finished_at, status) VALUES ($1, $2, $2, 'ok')",
    [companyId, daysAgo(10)],
  );
  const sent: string[] = [];
  const out = await runScheduled({
    now: () => NOW,
    folder: dir,
    openDb: async () => ({
      query: db.query.bind(db) as never,
      end: async () => {},
    }),
    withTransaction: (tx, fn) => fn(tx),
    fetch: (async (url: string, init?: { body?: string }) => {
      if (url.startsWith('https://api.telegram.org/')) {
        sent.push(JSON.parse(init!.body!).text);
        return { status: 200, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () =>
          Object.entries(postings).map(([t, location]) => ({
            id: t,
            text: t,
            categories: { location },
            hostedUrl: `https://x/${encodeURIComponent(t)}`,
            createdAt: NOW.getTime(),
            description: t,
            descriptionPlain: t,
            lists: [],
          })),
      };
    }) as unknown as typeof fetch,
    isAlive: () => true,
    runner: (async () => {}) as never,
    env: {
      TELEGRAM_BOT_TOKEN: '1:fake',
      TELEGRAM_CHAT_ID: '42',
      HOURLY_SUMMARY: '0',
    },
    companiesPath: join(dir, 'companies.yaml'),
    profilePath: join(dir, 'profile.yaml'),
    claude: async () => {
      throw new Error('the switch is off');
    },
    rubricPath: join(dir, 'rubric.md'),
  });
  return { out, text: sent.join('\n') };
}

// story 1 scenarios 1, 2, 3 and 11, story 4 scenarios 2 and 3: a check, then one scheduled run
describe('the next scheduled run', () => {
  // spec 005-experience-fit D12 (2026-12-22)
  it('counts and takes the never-sent backlog with the new postings', async () => {
    await passEval();
    await posting('Fresh');
    await posting('Backlog', { baseline: true, seen: daysAgo(20) });
    await mark('Backlog');
    await posting('Baseline', { baseline: true, seen: daysAgo(25) });
    await posting('Titled baseline', { baseline: true, role: 'manager' });
    expect(await countUnchecked(db, NOW)).toBe(3);

    expect(await check()).toBe(0);

    expect(asked[0]).toContain('3 new');
    expect(called).toEqual(['Fresh', 'Backlog', 'Baseline']);
  });

  it('sends a fit with its reason, keeps rejected ones back, and sends a sent one no more', async () => {
    await passEval();
    await posting(FILTERED, { role: 'platform' });
    await posting('Senior Frontend Engineer', { seen: daysAgo(2) });
    await posting('Frontend Engineer', { seen: daysAgo(3) });
    await posting('Frontend Developer', { seen: daysAgo(4) });
    await posting('React Developer', { seen: daysAgo(5) });
    await db.query(
      "UPDATE postings SET alerted_at = $1 WHERE title = 'Frontend Engineer'",
      [daysAgo(2)],
    );
    answers = {
      'Senior Frontend Engineer': 'does not fit',
      'Frontend Developer': 'unsure',
      'React Developer': 'unsure',
    };

    expect(await check(['y', 'y', 'n'])).toBe(0);
    expect(await countUnchecked(db, NOW)).toBe(0);

    const { out, text } = await scheduled({
      [FILTERED]: 'Warsaw',
      'Senior Frontend Engineer': 'Warsaw',
      'Frontend Engineer': 'Warsaw',
      'Frontend Developer': 'Warsaw',
      'React Developer': 'Warsaw',
    });

    expect(out).toEqual({ result: 'ok' });
    expect(text).toContain(`fits: why ${FILTERED}`);
    expect(text).toContain('fits: you said yes');
    expect(text).toContain('Frontend Developer');
    for (const t of [
      'Senior Frontend Engineer',
      'Frontend Engineer ·',
      'React Developer',
    ])
      expect(text).not.toContain(t);
  });

  // spec 005-experience-fit D19 (2026-12-23): only the owner's yes, or a later "ok" location, sends
  it('sends an unclear location only after a yes, once, and follows a later sync', async () => {
    await passEval();
    const titles = ['Yes', 'No', 'Skip', 'Unsure', 'NowOk', 'YesThenDrop'];
    for (const [i, t] of titles.entries())
      await posting(t, { location: 'unclear', seen: daysAgo(i + 1) });
    answers = { Unsure: 'unsure' };

    // one reply each, in title order; the input closes before the last one
    expect(await check(['y', 'y', 'n', 's', 's', 's', 'y'])).toBe(0);

    const fetched = {
      ...Object.fromEntries(titles.map((t) => [t, 'Remote'])),
      NowOk: 'Warsaw',
      YesThenDrop: 'Remote, Germany',
    };
    const { out, text } = await scheduled(fetched);

    expect(out).toEqual({ result: 'ok' });
    expect(text).toContain('· Yes ·');
    expect(text).toContain('fits: you said yes');
    expect(text).toContain('fits: why NowOk');
    for (const t of ['· No ·', 'Skip', 'Unsure', 'YesThenDrop'])
      expect(text).not.toContain(t);
    expect((await listOpenQuestions(db, NOW)).map((q) => q.title)).toEqual([
      'Skip',
      'Unsure',
    ]);

    expect((await scheduled(fetched)).text).toBe('');
  });
});
