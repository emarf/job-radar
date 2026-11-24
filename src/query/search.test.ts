import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { embedPending, embedTexts } from '../enrich/embed.ts';
import { rrf, search } from './search.ts';

beforeAll(() => embedTexts(['warm up']), 300_000);

describe('rrf', () => {
  it('ranks an id found by both searches above ids found by one', () => {
    const scores = rrf([
      [1, 2],
      [3, 2],
    ]);

    expect([...scores].sort((a, b) => b[1] - a[1])[0][0]).toBe(2);
  });
});

describe('search', () => {
  let db: pg.Client;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    // [ats_job_id, title, description, verdict, closed]
    const postings = [
      [
        'qa',
        'QA Automation Engineer',
        'We test our web app end to end with Playwright.',
        'ok',
        false,
      ],
      [
        'ui',
        'React UI Engineer',
        'Build user interfaces in the browser with React and CSS.',
        'ok',
        false,
      ],
      [
        'fork',
        'Forklift Operator',
        'Operate warehouse forklifts safely and keep the floor clean.',
        'ok',
        false,
      ],
      [
        'drop',
        'Frontend Developer',
        'Frontend work in our Berlin office.',
        'drop',
        false,
      ],
      [
        'closed',
        'Frontend Engineer',
        'Frontend work, role already filled.',
        'ok',
        true,
      ],
      [
        'data-waw',
        'Data Engineer',
        'Pipelines in Python and SQL.',
        'ok',
        false,
      ],
      [
        'data-krk',
        'Data Engineer',
        'Pipelines in Python and SQL.',
        'ok',
        false,
      ],
    ] as const;
    for (const [id, title, description, verdict, closed] of postings) {
      await db.query(
        `INSERT INTO postings (company_id, ats_job_id, title, description_text, url, content_hash,
           location_verdict, first_seen_at, last_seen_at, closed_at)
         VALUES ($1, $2, $3, $4, 'https://x/' || $2, $2, $5, now(), now(),
                 CASE WHEN $6 THEN now() END)`,
        [rows[0].id, id, title, description, verdict, closed],
      );
    }
    await embedPending(db);
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  const titles = (hits: { title: string }[]) => hits.map((h) => h.title);

  it('puts the exact keyword match first', async () => {
    const hits = await search(db, 'Playwright');

    expect(hits[0].title).toBe('QA Automation Engineer');
  });

  it('finds by meaning when no word matches', async () => {
    const hits = await search(db, 'frontend');

    expect(hits[0].title).toBe('React UI Engineer');
  });

  it('hides drop by default and shows it on request', async () => {
    expect(titles(await search(db, 'frontend'))).not.toContain(
      'Frontend Developer',
    );
    expect(
      titles(await search(db, 'frontend', { includeDropped: true })),
    ).toContain('Frontend Developer');
  });

  it('never returns closed postings', async () => {
    const hits = await search(db, 'frontend', { includeDropped: true });

    expect(titles(hits)).not.toContain('Frontend Engineer');
  });

  it('shows a role posted in several cities once', async () => {
    const hits = await search(db, 'data pipelines');

    expect(titles(hits).filter((t) => t === 'Data Engineer')).toHaveLength(1);
  });

  it('hides postings of inactive companies', async () => {
    await db.query(
      "UPDATE companies SET active = false WHERE board = 'test-co'",
    );

    expect(await search(db, 'Playwright')).toEqual([]);
  });
});
