import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { embedPending, embedTexts } from '../enrich/embed.ts';
import { loadFacts, loadProfile, storeFacts } from '../match/profile.ts';
import { buildMcpServer } from './mcp.ts';

beforeAll(() => embedTexts(['warm up']), 300_000);

const profile = loadProfile('profile.example.yaml');

describe('MCP server', () => {
  let db: pg.Client;
  let client: Client;
  let ids: Record<string, number>;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    const frontend =
      'Build React and TypeScript interfaces and grow our design system.';
    // [ats_job_id, title, verdict, baseline]
    const postings = [
      ['fe', 'Senior Frontend Engineer', 'ok', false],
      ['drop', 'Frontend Engineer', 'drop', false],
      ['base', 'Frontend Developer', 'ok', true],
    ] as const;
    ids = {};
    for (const [job, title, verdict, baseline] of postings) {
      const { rows: r } = await db.query(
        `INSERT INTO postings (company_id, ats_job_id, title, description_text, url, content_hash,
           location_verdict, first_seen_at, last_seen_at, baseline)
         VALUES ($1, $2, $3, $4, 'https://x/' || $2, $2, $5, now(), now(), $6) RETURNING id`,
        [rows[0].id, job, title, frontend, verdict, baseline],
      );
      ids[job] = r[0].id;
    }
    await embedPending(db);
    await storeFacts(db, loadFacts(profile).facts, profile.version);

    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await buildMcpServer(db, profile).connect(serverSide);
    client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    await db.query('ROLLBACK');
    await db.end();
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0].text;
    return { isError: result.isError ?? false, text };
  };

  it('offers the five tools', async () => {
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_posting',
      'label_posting',
      'match_context',
      'new_matches',
      'search_postings',
    ]);
  });

  it('lists new matches without drop or baseline postings', async () => {
    const { isError, text } = await call('new_matches', {});

    expect(isError).toBe(false);
    expect(
      JSON.parse(text).map((m: { postingId: number }) => m.postingId),
    ).toEqual([ids.fe]);
  });

  it('gives match context with only the stored strengths, and the gaps', async () => {
    await call('new_matches', {});
    const { rows } = await db.query(
      'SELECT top_fact_ids FROM matches WHERE posting_id = $1',
      [ids.fe],
    );

    const { isError, text } = await call('match_context', {
      postingId: ids.fe,
    });

    expect(isError).toBe(false);
    const context = JSON.parse(text);
    expect(context.posting.id).toBe(ids.fe);
    expect(context.strengths.map((f: { id: number }) => f.id)).toEqual(
      rows[0].top_fact_ids,
    );
    expect(context.gaps.map((f: { heading: string }) => f.heading)).toEqual([
      'Backend: one course, no production work',
    ]);
  });

  it('says why when a posting has no score', async () => {
    const { isError, text } = await call('match_context', {
      postingId: ids.drop,
    });

    expect(isError).toBe(true);
    expect(text).toContain('verdict drop');
  });

  it.each(['get_posting', 'match_context', 'label_posting'])(
    '%s answers an unknown posting with a clear error',
    async (tool) => {
      const { isError, text } = await call(tool, {
        postingId: 999_999_999,
        label: 'fit',
      });

      expect(isError).toBe(true);
      expect(text).toBe('no posting with id 999999999');
    },
  );

  it('stores a label', async () => {
    await call('label_posting', {
      postingId: ids.fe,
      label: 'fit',
      note: 'demo',
    });

    const { rows } = await db.query('SELECT label, note FROM labels');
    expect(rows).toEqual([{ label: 'fit', note: 'demo' }]);
  });

  it('searches postings', async () => {
    const { text } = await call('search_postings', {
      query: 'react design system',
    });

    expect(JSON.parse(text)[0].postingId).toBe(ids.fe);
  });
});
