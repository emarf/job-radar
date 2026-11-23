import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { parseSince } from './new-postings.ts';
import { search } from './search.ts';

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

// shortcut: one pg.Client serves every request one query at a time; switch to pg.Pool if the API gets real traffic.
export function buildApp(db: pg.Client): FastifyInstance {
  const app = Fastify();

  app.get<{ Querystring: ListQuery }>(
    '/postings',
    { schema: LIST_SCHEMA },
    async (req, reply) => {
      const { q, since, includeDropped, cursor, limit } = req.query;
      let sinceDate: Date | undefined;
      let after: [string, number] | undefined;
      try {
        sinceDate = since ? parseSince(since, new Date()) : undefined;
        after = cursor ? decodeCursor(cursor) : undefined;
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }

      if (q) {
        // ranked results have no stable order to page through, so one page only
        const hits = await search(
          db,
          q,
          { since: sinceDate, includeDropped },
          limit,
        );
        return {
          items: hits.map(({ postingId, ...rest }) => ({
            id: postingId,
            ...rest,
          })),
          nextCursor: null,
        };
      }

      // Keyset pagination: "rows after the last one I saw", not OFFSET, so new postings
      // arriving between pages never shift rows into a repeat or a gap.
      const { rows } = await db.query<{
        id: number;
        cursorTs: string;
      }>(
        `SELECT p.id, c.name AS company, p.title, p.location,
                p.location_verdict AS verdict, p.url, p.first_seen_at AS "firstSeenAt",
                p.first_seen_at::text AS "cursorTs"
         FROM postings p JOIN companies c ON c.id = p.company_id
         WHERE p.closed_at IS NULL
           AND ($1::timestamptz IS NULL OR p.first_seen_at >= $1)
           AND ($2 OR p.location_verdict <> 'drop')
           AND ($3::timestamptz IS NULL OR (p.first_seen_at, p.id) < ($3, $4))
         ORDER BY p.first_seen_at DESC, p.id DESC
         LIMIT $5`,
        // one extra row tells whether another page exists
        [
          sinceDate ?? null,
          includeDropped,
          after?.[0] ?? null,
          after?.[1] ?? null,
          limit + 1,
        ],
      );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(({ cursorTs, ...item }) => item),
        nextCursor:
          rows.length > limit && last
            ? encodeCursor(last.cursorTs, last.id)
            : null,
      };
    },
  );

  app.get<{ Params: { id: number } }>(
    '/postings/:id',
    {
      schema: {
        params: {
          type: 'object',
          properties: { id: { type: 'integer' } },
          required: ['id'],
        },
      },
    },
    async (req, reply) => {
      const { rows } = await db.query(
        `SELECT p.id, c.name AS company, p.title, p.location,
                p.location_verdict AS verdict, p.location_reason AS reason, p.url,
                p.description_text AS description, p.first_seen_at AS "firstSeenAt",
                p.closed_at AS "closedAt"
         FROM postings p JOIN companies c ON c.id = p.company_id
         WHERE p.id = $1`,
        [req.params.id],
      );
      if (rows.length === 0)
        return reply.code(404).send({ error: 'posting not found' });
      return rows[0];
    },
  );

  return app;
}

// The timestamp travels as Postgres text: a JS Date would cut microseconds and could skip rows.
function encodeCursor(ts: string, id: number): string {
  return Buffer.from(JSON.stringify([ts, id])).toString('base64url');
}

function decodeCursor(cursor: string): [string, number] {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      Array.isArray(value) &&
      typeof value[0] === 'string' &&
      Number.isInteger(value[1])
    )
      return [value[0], value[1]];
  } catch {
    // falls through to the error below
  }
  throw new Error('invalid cursor');
}
