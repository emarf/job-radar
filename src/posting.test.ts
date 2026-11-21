import { describe, expect, it } from 'vitest';
import { contentHash, htmlToText, type Posting } from './posting.ts';

function makePosting(overrides: Partial<Posting> = {}): Posting {
  return {
    atsJobId: '1',
    title: 'Frontend Engineer',
    location: 'Warsaw',
    remote: null,
    department: null,
    url: 'https://example.com/jobs/1',
    descriptionText: 'React and TypeScript',
    salaryText: null,
    publishedAt: null,
    ...overrides,
  };
}

describe('htmlToText', () => {
  it('strips tags and decodes entities', () => {
    expect(htmlToText('<p>React &amp; TS</p>')).toBe('React & TS');
  });

  it('turns null into an empty string', () => {
    expect(htmlToText(null)).toBe('');
  });
});

describe('contentHash', () => {
  it('ignores whitespace-only changes', () => {
    const a = makePosting({
      descriptionText: htmlToText('<p>React\n\n   TS</p>'),
    });
    const b = makePosting({ descriptionText: htmlToText('<p>React TS</p>') });
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it('changes when the title changes', () => {
    const a = makePosting({ title: 'Frontend Engineer' });
    const b = makePosting({ title: 'Backend Engineer' });
    expect(contentHash(a)).not.toBe(contentHash(b));
  });
});
