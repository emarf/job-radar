import { describe, expect, it } from 'vitest';
import { lagReportText } from './lag-report.ts';

describe('lagReportText', () => {
  it('prints count, three intervals, left-out and adapters', () => {
    const out = lagReportText({
      count: 12,
      publishedToSeen: { median: 1800, max: 7200 },
      seenToAlerted: { median: 600, max: 3600 },
      publishedToAlerted: { median: 2400, max: 90000 },
      futurePublished: 2,
      noPublishedAt: [{ ats: 'personio', count: 4 }],
    });
    expect(out).toBe(
      [
        'Alerted postings: 12',
        'Published → first seen: median 30m, worst 2.0h',
        'First seen → alerted: median 10m, worst 1.0h',
        'Published → alerted: median 40m, worst 1.0d',
        'Left out of the publication intervals (published after first seen): 2',
        'Adapters without published_at: personio (4)',
      ].join('\n'),
    );
  });

  it('handles an empty window', () => {
    const out = lagReportText({
      count: 0,
      publishedToSeen: null,
      seenToAlerted: null,
      publishedToAlerted: null,
      futurePublished: 0,
      noPublishedAt: [],
    });
    expect(out).toContain('Published → first seen: no data');
    expect(out).toContain('Adapters without published_at: none');
  });
});
