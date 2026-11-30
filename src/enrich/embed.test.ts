import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  companyBoilerplate,
  EMBED_DIM,
  embedPending,
  embedTexts,
  textForEmbedding,
} from './embed.ts';

// vectors are normalized, so the dot product is the cosine similarity
const cosine = (a: number[], b: number[]) =>
  a.reduce((sum, x, i) => sum + x * b[i], 0);

// the first run on a machine downloads the model, which takes longer than a test's 5 s
beforeAll(() => embedTexts(['warm up']), 300_000);

describe('embedTexts', () => {
  it('gives one vector of 384 numbers per text', async () => {
    const vectors = await embedTexts(['React developer', 'Forklift operator']);

    expect(vectors).toHaveLength(2);
    expect(vectors.every((v) => v.length === EMBED_DIM)).toBe(true);
  });

  it('puts similar texts closer together', async () => {
    const [react, frontend, forklift] = await embedTexts([
      'React developer',
      'Frontend engineer React',
      'Forklift operator',
    ]);

    expect(cosine(react, frontend)).toBeGreaterThan(cosine(react, forklift));
  });
});

describe('companyBoilerplate', () => {
  const about = 'We build data software. We value ownership.';

  it('drops sentences shared by different roles, keeps the role text', () => {
    const postings = ['Frontend Engineer', 'Backend Engineer', 'Designer'].map(
      (title) => ({
        title,
        description: `${about} You will work as ${title}.`,
      }),
    );
    const boilerplate = companyBoilerplate(postings);

    expect(
      textForEmbedding(
        'Frontend Engineer',
        postings[0].description,
        boilerplate,
      ),
    ).toBe('Frontend Engineer\nYou will work as Frontend Engineer.');
  });

  it('keeps the text of one role copied per city', () => {
    const copy = {
      title: 'Senior Developer',
      description: `${about} Build CMS integrations.`,
    };
    const boilerplate = companyBoilerplate([copy, copy, copy, copy]);

    expect(boilerplate.size).toBe(0);
  });
});

describe('embedPending', () => {
  let db: pg.Client;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at, last_seen_at, closed_at)
       VALUES ($1, 'open', 'React developer', 'https://x/1', 'h1', now(), now(), NULL),
              ($1, 'closed', 'Old job', 'https://x/2', 'h2', now(), now(), now())`,
      [rows[0].id],
    );
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  it('embeds open postings once and again after their text changes', async () => {
    const progress: [number, number][] = [];
    expect(
      await embedPending(db, (done, pending) => progress.push([done, pending])),
    ).toBe(1); // the closed one is skipped
    expect(progress).toEqual([[1, 1]]);
    expect(await embedPending(db)).toBe(0);

    await db.query(
      "UPDATE postings SET content_hash = 'h1-changed' WHERE ats_job_id = 'open'",
    );
    expect(await embedPending(db)).toBe(1);
  });
});
