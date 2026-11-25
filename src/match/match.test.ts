import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { embedPending, embedTexts } from '../enrich/embed.ts';
import { listMatches } from '../query/matches.ts';
import { matchAll, UNCLEAR_PENALTY } from './match.ts';
import { loadFacts, loadProfile, storeFacts } from './profile.ts';

beforeAll(() => embedTexts(['warm up']), 300_000);

const profile = loadProfile('profile.example.yaml');

describe('matchAll', () => {
  let db: pg.Client;
  let ids: Record<string, number>;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    const frontend =
      'Build React and TypeScript interfaces and grow our design system.';
    // [ats_job_id, title, description, verdict, closed, days ago]
    const postings = [
      ['fe', 'Senior Frontend Engineer', frontend, 'ok', false, 1],
      ['fe-unclear', 'Senior Frontend Engineer', frontend, 'unclear', false, 1],
      [
        'be',
        'Backend Engineer',
        'Go microservices, Kafka and PostgreSQL.',
        'ok',
        false,
        1,
      ],
      ['old', 'Frontend Developer', frontend, 'ok', false, 30],
      ['drop', 'Frontend Engineer', frontend, 'drop', false, 1],
      ['closed', 'Frontend Engineer', frontend, 'ok', true, 1],
    ] as const;
    ids = {};
    for (const [job, title, text, verdict, closed, daysAgo] of postings) {
      const { rows: r } = await db.query(
        `INSERT INTO postings (company_id, ats_job_id, title, description_text, url, content_hash,
           location_verdict, first_seen_at, last_seen_at, closed_at)
         VALUES ($1, $2, $3, $4, 'https://x/' || $2, $3 || $4, $5,
                 now() - $6 * interval '1 day', now(), CASE WHEN $7 THEN now() END)
         RETURNING id`,
        [rows[0].id, job, title, text, verdict, daysAgo, closed],
      );
      ids[job] = r[0].id;
    }
    await embedPending(db);
    await storeFacts(db, loadFacts(profile).facts, profile.version);
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  const scores = async () => {
    const { rows } = await db.query<{ posting_id: number; score: number }>(
      'SELECT posting_id, score FROM matches WHERE profile_version = $1',
      [profile.version],
    );
    return new Map(rows.map((r) => [r.posting_id, r.score]));
  };

  it('scores open postings only, never drop', async () => {
    expect(await matchAll(db, profile)).toBe(4);

    const scored = await scores();
    expect(scored.has(ids.drop)).toBe(false);
    expect(scored.has(ids.closed)).toBe(false);
  });

  it('scores a frontend posting above a backend one for a frontend target', async () => {
    await matchAll(db, profile);

    const scored = await scores();
    expect(scored.get(ids.fe)!).toBeGreaterThan(scored.get(ids.be)!);
  });

  it('takes the unclear penalty off the same text', async () => {
    await matchAll(db, profile);

    const scored = await scores();
    expect(scored.get(ids['fe-unclear'])!).toBeCloseTo(
      scored.get(ids.fe)! - UNCLEAR_PENALTY,
      6,
    );
  });

  it('keeps three strengths as evidence, never a gap', async () => {
    await matchAll(db, profile);

    const [top] = await listMatches(db, { version: profile.version, limit: 1 });
    expect(top.postingId).toBe(ids.fe);
    expect(top.topFacts.map((f) => f.heading).sort()).toEqual([
      'Built a shared component library used by four teams',
      'Cut page load time of a reporting dashboard by half',
      'Positioning',
    ]);
  });

  it('scores only postings first seen after since', async () => {
    const since = new Date(Date.now() - 7 * 86_400_000);

    expect(await matchAll(db, profile, since)).toBe(3);
    expect((await scores()).has(ids.old)).toBe(false);
  });

  it('lists a role posted twice once, the better-scored copy', async () => {
    await matchAll(db, profile);

    const items = await listMatches(db, {
      version: profile.version,
      limit: 10,
    });
    const frontend = items.filter(
      (m) => m.title === 'Senior Frontend Engineer',
    );
    expect(frontend.map((m) => m.postingId)).toEqual([ids.fe]);
  });

  it('refuses to score without facts for the version', async () => {
    await expect(
      matchAll(db, { ...profile, version: 'no-facts' }),
    ).rejects.toThrow('run radar facts first');
  });

  it('lists best first and loses the scores when the facts are stored again', async () => {
    await matchAll(db, profile);

    const items = await listMatches(db, {
      version: profile.version,
      limit: 10,
    });
    const sorted = [...items].sort((a, b) => b.score - a.score);
    expect(items.map((m) => m.postingId)).toEqual(
      sorted.map((m) => m.postingId),
    );

    await storeFacts(db, loadFacts(profile).facts, profile.version);
    expect((await scores()).size).toBe(0);
  });
});
