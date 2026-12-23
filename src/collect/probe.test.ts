import { describe, expect, it } from 'vitest';
import { probe, probeBoards, slugCandidates } from './probe.ts';

describe('slugCandidates', () => {
  it('joins the words with and without dashes', () => {
    expect(slugCandidates('CD Projekt RED')).toEqual([
      'cdprojektred',
      'cd-projekt-red',
    ]);
  });

  it('gives one slug for a one-word name and drops Polish letters', () => {
    expect(slugCandidates('Żabka')).toEqual(['zabka']);
    expect(slugCandidates('Łódź Tech')).toEqual(['lodztech', 'lodz-tech']);
  });
});

describe('probe', () => {
  it('reports the boards that have postings and skips errors and empty boards', async () => {
    const fetchFn = (async (url: string) => {
      if (url === 'https://api.lever.co/v0/postings/acme?mode=json')
        return Response.json([
          {
            id: 'x',
            text: 'Engineer',
            categories: {},
            hostedUrl: 'https://jobs.lever.co/acme/x',
            createdAt: 0,
            description: '',
            lists: [],
          },
        ]);
      if (url.includes('smartrecruiters'))
        return Response.json({ offset: 0, totalFound: 0, content: [] });
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    expect(await probe('Acme', fetchFn)).toEqual([
      { ats: 'lever', board: 'acme', postings: 1 },
    ]);
  });
});

describe('probeBoards', () => {
  const answer = (status: number) =>
    (async (url: string) =>
      url.includes('smartrecruiters')
        ? Response.json({ offset: 0, totalFound: 0, content: [] })
        : new Response('x', { status })) as unknown as typeof fetch;

  it('does not count 404 and 410 as failures', async () => {
    expect(await probeBoards('Acme', answer(404))).toEqual({
      hits: [],
      failures: 0,
    });
    expect((await probeBoards('Acme', answer(410))).failures).toBe(0);
  });

  it('counts 5xx and network errors as failures', async () => {
    expect((await probeBoards('Acme', answer(503))).failures).toBeGreaterThan(
      0,
    );
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect((await probeBoards('Acme', down)).failures).toBeGreaterThan(0);
  });

  it('reads the unknown-board answers of Traffit, BambooHR and Recruitee as misses', async () => {
    const fetchFn = (async (url: string) => {
      if (url.includes('traffit')) return new Response('x', { status: 503 });
      if (url.includes('recruitee')) return new Response('x', { status: 403 });
      // BambooHR redirects to its home page: HTML where JSON is expected
      if (url.includes('bamboohr')) return new Response('<!doctype html>');
      if (url.includes('smartrecruiters'))
        return Response.json({ offset: 0, totalFound: 0, content: [] });
      return new Response('x', { status: 404 });
    }) as unknown as typeof fetch;
    expect(await probeBoards('Acme', fetchFn)).toEqual({
      hits: [],
      failures: 0,
    });
  });
});
