import type { Db } from '../db.ts';
import Fastify, { type FastifyInstance } from 'fastify';
import { parseSince } from '../query/new-postings.ts';
import { getPosting, listPostings, type PageEnd } from '../query/postings.ts';
import { listMatches } from '../query/matches.ts';
import { search } from '../query/search.ts';

type ListQuery = {
  q?: string;
  since?: string;
  includeDropped: boolean;
  cursor?: string;
  limit: number;
};

// Fastify checks the query against this before the handler runs: limit=101 or limit=abc → 400.
const LIST_SCHEMA = {
  querystring: {
    type: 'object',
    properties: {
      q: { type: 'string', minLength: 1 },
      since: { type: 'string' },
      includeDropped: { type: 'boolean', default: false },
      cursor: { type: 'string' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    },
    additionalProperties: false,
  },
} as const;

type MatchQuery = { since?: string; version?: string; limit: number };

const MATCH_SCHEMA = {
  querystring: {
    type: 'object',
    properties: {
      since: { type: 'string' },
      version: { type: 'string', minLength: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    },
    additionalProperties: false,
  },
} as const;

const ID_SCHEMA = {
  params: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, maximum: 2147483647 } }, // Postgres int range
    required: ['id'],
  },
} as const;

// shortcut: the server passes a pool of one connection, so requests run one query at a time; raise max if the
// API gets real traffic (search's SET then needs a client checked out per request).
export function buildApp(db: Db): FastifyInstance {
  const app = Fastify();

  app.get<{ Querystring: ListQuery }>(
    '/postings',
    { schema: LIST_SCHEMA },
    async (req, reply) => {
      const { q, since, includeDropped, cursor, limit } = req.query;
      let filters;
      let after: PageEnd | undefined;
      try {
        filters = {
          since: since ? parseSince(since, new Date()) : undefined,
          includeDropped,
        };
        after = cursor ? decodeCursor(cursor) : undefined;
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }

      if (q) {
        // ranked results have no stable order to page through, so one page only
        const hits = await search(db, q, filters, limit);
        return {
          items: hits.map(({ postingId, ...rest }) => ({
            id: postingId,
            ...rest,
          })),
          nextCursor: null,
        };
      }

      const { items, next } = await listPostings(db, filters, limit, after);
      return { items, nextCursor: next ? encodeCursor(next) : null };
    },
  );

  app.get<{ Querystring: MatchQuery }>(
    '/matches',
    { schema: MATCH_SCHEMA },
    async (req, reply) => {
      const { since, version, limit } = req.query;
      let sinceDate: Date | undefined;
      try {
        sinceDate = since ? parseSince(since, new Date()) : undefined;
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
      // ranked by score, one page only, like search results
      const items = await listMatches(db, { version, since: sinceDate, limit });
      return { items, nextCursor: null };
    },
  );

  app.get<{ Params: { id: number } }>(
    '/postings/:id',
    { schema: ID_SCHEMA },
    async (req, reply) => {
      const posting = await getPosting(db, req.params.id);
      if (!posting) return reply.code(404).send({ error: 'posting not found' });
      return posting;
    },
  );

  return app;
}

// The cursor is the page end packed into an opaque URL-safe string.
function encodeCursor(end: PageEnd): string {
  return Buffer.from(JSON.stringify([end.firstSeenAt, end.id])).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): PageEnd {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      Array.isArray(value) &&
      typeof value[0] === 'string' &&
      !Number.isNaN(Date.parse(value[0])) &&
      Number.isInteger(value[1])
    )
      return { firstSeenAt: value[0], id: value[1] };
  } catch {
    // falls through to the error below
  }
  throw new Error('invalid cursor');
}
