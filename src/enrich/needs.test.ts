import { describe, expect, it } from 'vitest';
import { offStackNeeds } from './needs.ts';

describe('offStackNeeds', () => {
  it('tags a technology named in the title', () => {
    expect(
      offStackNeeds('Senior Software Engineer - React Native', ''),
    ).toEqual(['React Native']);
  });

  it('tags a technology the text mentions at least twice, not once', () => {
    const twice = 'Our frontend is Angular. You know Angular well.';
    expect(offStackNeeds('Frontend Engineer', twice)).toEqual(['Angular']);
    expect(offStackNeeds('Frontend Engineer', 'We also use Python.')).toEqual(
      [],
    );
  });

  it('counts a framework as its language and keeps the list order', () => {
    expect(
      offStackNeeds(
        'Fullstack Engineer',
        'Django APIs, Python services. Vue and Vue.js.',
      ),
    ).toEqual(['Vue', 'Python']);
  });

  it('does not read JavaScript as Java or "go" as Go', () => {
    expect(
      offStackNeeds('Engineer', 'JavaScript, JavaScript. Ready to go, go go.'),
    ).toEqual([]);
  });

  it('matches .NET and C# despite the punctuation', () => {
    expect(offStackNeeds('Engineer', 'C# and .NET services')).toEqual(['.NET']);
  });
});
