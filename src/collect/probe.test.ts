import { describe, expect, it } from 'vitest';
import { probe, slugCandidates } from './probe.ts';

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
