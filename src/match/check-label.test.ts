import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { labelSession } from './check-label.ts';
import type { Terminal } from './terminal.ts';

let db: pg.Client;
let companyId: number;
let printed: string[];
let asked: string[];
let transactions: number;

const NOW = new Date(2026, 11, 22, 10, 0);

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
  transactions = 0;
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

// `n` postings that the title rule passed, then `m` that it dropped
async function postings(n: number, m: number) {
  for (let i = 0; i < n + m; i++)
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
         location_verdict, location_reason, role_reason, first_seen_at, last_seen_at)
       VALUES ($1, $2, $2, 'Warsaw', 'https://x/' || $2, 'h', 'ok', 'secret-location-reason', $3, $4, $4)`,
      [
        companyId,
        i < n ? `passed-${i}` : `dropped-${i}`,
        i < n ? null : 'secret-role-reason',
        new Date(2026, 11, 20, 12, 0),
      ],
    );
}

// answers each question with the reply for the posting that was printed last
const terminal = (
  reply: (title: string, n: number) => string | null,
): Terminal => ({
  isTTY: true,
  ask: async (q) => {
    asked.push(q);
    const last = printed.findLast((l) => /(passed|dropped)-\d+$/.test(l));
    return reply(/(passed|dropped)-\d+/.exec(last ?? '')![0], asked.length);
  },
  print: (line) => printed.push(line),
});

const label = (term: Terminal) =>
  labelSession(db, term, {
    now: () => NOW,
    withTransaction: (tx, fn) => {
      transactions++;
      return fn(tx);
    },
  });

const stored = async () =>
  (
    await db.query(
      `SELECT p.title, l.label, l.origin, p.experience_verdict AS verdict,
              p.experience_source AS source
       FROM labels l JOIN postings p ON p.id = l.posting_id ORDER BY p.id`,
    )
  ).rows;

const count = (rows: { title: string }[], prefix: string) =>
  rows.filter((r) => r.title.startsWith(prefix)).length;

// spec 005-experience-fit D14
describe('labelSession', () => {
  it('offers 30 of 40, 15 from each group, and shows no verdict or reason', async () => {
    await postings(20, 20);

    await label(terminal((_, n) => (n <= 10 ? 'y' : 'n')));

    const rows = await stored();
    expect(rows).toHaveLength(30);
    expect(count(rows, 'passed')).toBe(15);
    expect(count(rows, 'dropped')).toBe(15);
    expect(asked).toEqual(Array(30).fill('Fit? [y / n / s]'));
    expect(printed.slice(0, 4)).toEqual([
      expect.stringMatching(/^passed-\d+$/),
      'Acme',
      'Warsaw',
      expect.stringMatching(/^https:\/\/x\/passed-\d+$/),
    ]);
    expect(printed.join('\n')).not.toMatch(/secret|score|does not fit/);
    expect(printed.at(-1)).toBe('30 labels (10 fit, 20 no)');
    expect(transactions).toBe(30);
  });

  it('prints a long link uncut, without control or direction characters', async () => {
    await postings(1, 0);
    const url = `https://x/jobs/${'a'.repeat(130)}?gh_jid=1&gh_src=2`;
    await db.query('UPDATE postings SET url = $1', [`${url}\u202e\n`]);

    await label(terminal(() => 's'));

    expect(printed[3]).toBe(`${url}  `);
  });

  it('writes the label with its origin and the verdict of the owner', async () => {
    await postings(1, 1);

    await label(terminal((title) => (title === 'passed-0' ? 'y' : 'n')));

    expect(await stored()).toEqual([
      {
        title: 'passed-0',
        label: 'fit',
        origin: 'check-label',
        verdict: 'fits',
        source: 'owner',
      },
      {
        title: 'dropped-1',
        label: 'no',
        origin: 'check-label',
        verdict: 'no',
        source: 'owner',
      },
    ]);
  });

  it('keeps the answers of a stopped session and offers the rest', async () => {
    await postings(20, 20);

    await label(terminal((_, n) => (n <= 10 ? 'n' : null)));
    expect(await stored()).toHaveLength(10);
    expect(printed.slice(-2)).toEqual([
      '10 labels (0 fit, 10 no)',
      'need 20 more labels',
    ]);

    asked = [];
    await label(terminal((_, n) => (n <= 8 ? 'y' : 'n')));
    const rows = await stored();
    expect(asked).toHaveLength(20);
    expect(count(rows, 'passed')).toBe(15);
    expect(count(rows, 'dropped')).toBe(15);
  });

  it('fills from the other group when one is too small', async () => {
    await postings(40, 2);

    await label(terminal((_, n) => (n <= 5 ? 'y' : 'n')));

    const rows = await stored();
    expect(rows).toHaveLength(30);
    expect(count(rows, 'dropped')).toBe(2);
  });

  it('offers more than 30 while the fits are too few', async () => {
    await postings(20, 20);

    await label(terminal((_, n) => (n <= 30 ? (n <= 3 ? 'y' : 'n') : 'y')));

    expect(await stored()).toHaveLength(32);
    expect(printed.at(-1)).toBe('32 labels (5 fit, 27 no)');
  });

  it('asks again on another reply, and s stores nothing', async () => {
    await postings(2, 0);

    await label(terminal((_, n) => ['maybe', 's', ' Y '][n - 1]));

    expect(asked).toHaveLength(3);
    expect(await stored()).toHaveLength(1);
    expect(printed.slice(-2)).toEqual([
      '1 labels (1 fit, 0 no)',
      'need 29 more labels',
    ]);
  });
});
