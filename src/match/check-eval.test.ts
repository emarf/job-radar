import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { readCheckRecord } from '../query/experience.ts';
import {
  CHECK_VERSION,
  DESIGN_DATE,
  fingerprint,
  type ExperienceVerdict,
} from './check-input.ts';
import { evalNumbers, missingLabels, runEval } from './check-eval.ts';
import type { ProcessRunner } from './claude-runner.ts';
import type { Terminal } from './terminal.ts';

// local times, counted from the design date so that they stay valid when it moves
const day = (offset: number) =>
  new Date(
    DESIGN_DATE.getFullYear(),
    DESIGN_DATE.getMonth(),
    DESIGN_DATE.getDate() + offset,
    12,
    0,
  );
const NOW = day(7);

type Label = 'fit' | 'no';
const item = (
  label: Label,
  verdict: ExperienceVerdict,
  roleReason: string | null = null,
  labeledAt = day(1),
) => ({ label, verdict, roleReason, labeledAt });

const many = <T>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));

// 30 labels, 11 fit: the check rejects `rejected` fits and is unsure on `unsure` of the nos
const set = (rejected: number, unsure: number) => [
  ...many(11, (i) => item('fit', i < rejected ? 'no' : 'fits')),
  ...many(19, (i) => item('no', i < unsure ? 'unsure' : 'no', 'manager')),
];

describe('missingLabels', () => {
  const labels = (fits: number, nos: number) => [
    ...many(fits, () => ({ label: 'fit' as const })),
    ...many(nos, () => ({ label: 'no' as const })),
  ];

  it.each([
    [11, 18, 'need 1 more labels'],
    [3, 27, 'need 2 more fit labels'],
    [29, 1, 'need 4 more no labels'],
    [5, 25, null],
  ])('%i fit and %i no: %s', (fits, nos, need) => {
    expect(missingLabels(labels(fits, nos))).toBe(need);
  });
});

// spec 005-experience-fit D13
describe('evalNumbers', () => {
  it('counts agreement, rejected fits, unsure and the title rule', () => {
    const items = [...set(1, 3)];
    items[29] = item('no', 'fits', 'manager', day(5));

    expect(evalNumbers(items)).toEqual({
      labels: 30,
      fits: 11,
      nos: 19,
      oldest: day(1),
      newest: day(5),
      agreed: 25,
      fitsRejected: 1,
      unsure: 3,
      titleRuleAgreed: 30,
      passed: true,
    });
  });

  it('passes with 2 of 11 fits rejected and fails with 3', () => {
    expect(evalNumbers(set(2, 0)).passed).toBe(true);
    expect(evalNumbers(set(3, 0)).passed).toBe(false);
  });

  it('passes with 24 of 30 and fails with 23', () => {
    expect(evalNumbers(set(0, 6))).toMatchObject({ agreed: 24, passed: true });
    expect(evalNumbers(set(0, 7))).toMatchObject({ agreed: 23, passed: false });
  });

  it('fails with too few labels, even when all agree', () => {
    expect(evalNumbers(set(0, 0).slice(1)).passed).toBe(false);
  });
});

describe('runEval', () => {
  let db: pg.Client;
  let companyId: number;
  let printed: string[];
  let asked: string[];
  let calls: number;
  // the check's answer by posting title
  let verdicts: Map<string, 'fits' | 'does not fit' | 'unsure' | 'failed'>;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    for (const t of ['companies', 'postings', 'labels', 'check_record'])
      await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
    await db.query('SET LOCAL search_path TO pg_temp, public');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Acme', 'lever', 'acme') RETURNING id",
    );
    companyId = rows[0].id;
    printed = [];
    asked = [];
    calls = 0;
    verdicts = new Map();
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  async function labeled(
    title: string,
    label: Label,
    o: { origin?: string | null; at?: Date; role?: string } = {},
  ) {
    const { rows } = await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, role_reason,
         location_verdict, first_seen_at, last_seen_at)
       VALUES ($1, $2, $2, 'https://x/' || $2, 'h', $3, 'ok', $4, $4) RETURNING id`,
      [companyId, title, o.role ?? null, day(0)],
    );
    await db.query(
      `INSERT INTO labels (posting_id, label, origin, created_at) VALUES ($1, $2, $3, $4)`,
      [
        rows[0].id,
        label,
        o.origin === undefined ? 'check-label' : o.origin,
        o.at ?? day(1),
      ],
    );
  }

  // fit-0..fit-10 and no-0..no-18; the check agrees on all of them
  async function thirty() {
    for (let i = 0; i < 11; i++) {
      await labeled(`fit-${i}`, 'fit');
      verdicts.set(`fit-${i}`, 'fits');
    }
    for (let i = 0; i < 19; i++) {
      await labeled(`no-${i}`, 'no', { role: 'manager' });
      verdicts.set(`no-${i}`, 'does not fit');
    }
  }

  const run: ProcessRunner = async (_file, _args, { input }) => {
    calls++;
    const title = /"title":"([^"]+)"/.exec(input)![1];
    const verdict = verdicts.get(title)!;
    if (verdict === 'failed') return { code: 1, stdout: 'no such plan' };
    return {
      code: 0,
      stdout: JSON.stringify({
        subtype: 'success',
        structured_output: { verdict, reason: `why ${title}` },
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

  const evaluate = (term = terminal('y')) =>
    runEval(db, term, {
      now: () => NOW,
      rubric: 'the rubric',
      facts: [],
      run,
      env: {},
    });

  it('makes no call with 29 new labels; older and unmarked labels do not count', async () => {
    for (let i = 0; i < 29; i++) await labeled(`p${i}`, i < 11 ? 'fit' : 'no');
    await labeled('old', 'no', { at: day(-2) });
    await labeled('unmarked', 'no', { origin: null });

    expect(await evaluate()).toBe(1);

    expect(printed).toEqual(['need 1 more labels']);
    expect(asked).toEqual([]);
    expect(calls).toBe(0);
  });

  it('makes no call with 3 fits of 30', async () => {
    for (let i = 0; i < 30; i++) await labeled(`p${i}`, i < 3 ? 'fit' : 'no');

    expect(await evaluate()).toBe(1);

    expect(printed).toEqual(['need 2 more fit labels']);
    expect(calls).toBe(0);
  });

  it.each(['n', null])('makes no call on the reply %s', async (reply) => {
    await thirty();

    expect(await evaluate(terminal('what', reply))).toBe(0);

    expect(asked).toEqual(
      Array(2).fill('30 calls (30 labels, 0 answers to unsure). Run? [y / n]'),
    );
    expect(calls).toBe(0);
  });

  it('prints the numbers and the differences, stores a pass and no verdict', async () => {
    await thirty();
    verdicts.set('fit-0', 'does not fit');
    verdicts.set('no-0', 'fits');
    verdicts.set('no-1', 'unsure');
    verdicts.set('no-2', 'unsure');
    verdicts.set('no-3', 'unsure');
    await labeled('hard', 'fit', { origin: 'check-answer' });
    verdicts.set('hard', 'fits');

    expect(await evaluate()).toBe(0);

    expect(asked).toEqual([
      '31 calls (30 labels, 1 answers to unsure). Run? [y / n]',
    ]);
    expect(calls).toBe(31);
    const date = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(printed.slice(0, 9)).toEqual([
      `labels: 30 (11 fit, 19 no), ${date(day(1))} to ${date(day(1))}`,
      'agreed: 25 of 30, needed 24',
      'fits rejected: 1 of 11, allowed 2',
      'unsure: 3',
      'the title rule agrees: 30 of 30',
      'result: pass',
      'answers to unsure: agreed 1 of 1',
      'differ:',
      expect.stringMatching(
        /^ {2}#\d+ Acme — fit-0: you fit, check does not fit \(why fit-0\)$/,
      ),
    ]);
    expect(printed.slice(9).map((l) => l.replace(/#\d+/, '#'))).toEqual([
      '  # Acme — no-0: you no, check fits (why no-0)',
      '  # Acme — no-1: you no, check unsure (why no-1)',
      '  # Acme — no-2: you no, check unsure (why no-2)',
      '  # Acme — no-3: you no, check unsure (why no-3)',
    ]);
    expect((await readCheckRecord(db)).eval).toEqual({
      at: NOW.toISOString(),
      version: CHECK_VERSION,
      fingerprint: fingerprint('the rubric', []),
      passed: true,
      labels: 30,
      fits: 11,
      nos: 19,
      oldest: day(1).toISOString(),
      newest: day(1).toISOString(),
      agreed: 25,
      fitsRejected: 1,
      unsure: 3,
      titleRuleAgreed: 30,
    });
    const { rows } = await db.query(
      'SELECT id FROM postings WHERE experience_verdict IS NOT NULL',
    );
    expect(rows).toEqual([]);
  });

  it('stores a fail result', async () => {
    await thirty();
    for (let i = 0; i < 3; i++) verdicts.set(`fit-${i}`, 'does not fit');

    expect(await evaluate()).toBe(0);

    expect(printed).toContain('result: fail');
    expect((await readCheckRecord(db)).eval?.passed).toBe(false);
  });

  // research.md R6
  it('stores nothing when one call failed, and says why', async () => {
    await thirty();
    verdicts.set('fit-4', 'failed');

    expect(await evaluate()).toBe(1);

    expect(calls).toBe(30);
    expect(printed).toEqual([
      '1 of 30 calls failed, so there is no result. The last eval stays. Run radar check eval again.',
    ]);
    expect((await readCheckRecord(db)).eval).toBeNull();
  });

  // spec 005-experience-fit FR-002: numbers only, no title or company
  it('counts the calls on one line, and removes it before the result', async () => {
    await thirty();
    const term = terminal('y');
    term.status = (line) => printed.push(`status ${line}`);

    expect(await evaluate(term)).toBe(0);

    expect(printed.slice(0, 31)).toEqual([
      ...many(30, (i) => `status checking ${i + 1} of 30`),
      'status ',
    ]);
    expect(printed[31]).toMatch(/^labels: 30 /);
  });

  // spec 005-experience-fit D17
  it('stops after two failed calls in a row and stores nothing', async () => {
    await thirty();
    for (const title of verdicts.keys()) verdicts.set(title, 'failed');

    expect(await evaluate()).toBe(1);

    expect(calls).toBe(2);
    expect(printed).toEqual([
      'stopped: 0 of 30 checked. Run `claude` once by hand to see the error.',
      '2 of 30 calls failed, so there is no result. The last eval stays. Run radar check eval again.',
    ]);
    expect((await readCheckRecord(db)).eval).toBeNull();
  });
});
