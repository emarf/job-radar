import { describe, expect, it } from 'vitest';
import { classifyLocation } from './location.ts';

describe('classifyLocation', () => {
  it.each([
    // location, remote, text, expected verdict, expected reason
    ['Warsaw, Poland', null, '', 'ok', 'Warsaw'],
    ['Warszawa (Hybrid)', false, '', 'ok', 'Warsaw'],
    ['Warsaw / Berlin (Hybrid)', null, '', 'ok', 'Warsaw'],
    ['Remote - Poland', true, '', 'ok', 'remote in Poland'],
    ['Kraków (Remote)', null, '', 'ok', 'remote in Poland'],
    ['Remote, EU', true, '', 'ok', 'remote in EU'],
    ['Remote, EMEA', null, '', 'ok', 'remote in EU'],
    [
      'Remote, United States; Remote, Poland',
      null,
      '',
      'ok',
      'remote in Poland',
    ],
    ['Kraków (Hybrid)', null, '', 'drop', 'on-site or hybrid outside Warsaw'],
    ['Łódź', false, '', 'drop', 'on-site or hybrid outside Warsaw'],
    ['Berlin (Hybrid)', false, '', 'drop', 'on-site or hybrid outside Warsaw'],
    ['Bangalore, India', null, '', 'drop', 'on-site or hybrid outside Warsaw'],
    ['Kraków', null, '', 'unclear', 'Poland, remote not stated'],
    ['Remote', true, '', 'unclear', 'no country or time zone'],
    [
      'Remote, United Kingdom',
      null,
      '',
      'drop',
      'remote outside Poland (united kingdom)',
    ],
    ['Germany (Remote)', null, '', 'drop', 'remote outside Poland (germany)'],
    ['Remote - Mexico', true, '', 'drop', 'remote outside Poland (mexico)'],
    ['Remote, AMER', null, '', 'drop', 'remote outside Poland (amer)'],
    ['Remote, Global', true, '', 'unclear', 'no country or time zone'],
    ['Remote (Europe, UK)', null, '', 'ok', 'remote in EU'],
    ['', null, '', 'unclear', 'no location'],
    ['Remote - US', true, '', 'drop', 'US location'],
    ['Remote, U.S.', true, '', 'drop', 'US location'],
    ['Warsaw', null, 'UI polish is a must.', 'ok', 'Warsaw'],
    [
      'New York / San Francisco',
      null,
      '',
      'drop',
      'on-site or hybrid outside Warsaw',
    ],
    ['Remote', true, 'You must be based in the US', 'drop', 'US only'],
    ['Remote', true, 'Overlap with PST hours', 'drop', 'US time zone'],
    // Linear's European posting has a US pay sentence: the location wins
    [
      'Europe',
      true,
      'For US-based candidates, the range is…',
      'ok',
      'remote in EU',
    ],
    [
      'Wroclaw',
      null,
      'Overlap with EST hours',
      'unclear',
      'Poland, remote not stated',
    ],
    ['Remote, EU', true, 'Fluent Polish required', 'drop', 'Polish required'],
    ['Remote, EU', true, 'German C1 required', 'drop', 'German required'],
    ['Remote, EU', true, 'Spanish is required', 'drop', 'Spanish required'],
    ['Remote, EU', true, 'Native-level Swedish', 'drop', 'Swedish required'],
    [
      'Warsaw, Poland',
      null,
      'Native Polish is a must',
      'drop',
      'Polish required',
    ],
  ] as const)(
    '%s (remote=%s, "%s") → %s',
    (location, remote, text, verdict, reason) => {
      expect(classifyLocation(location, remote, text, ['english'])).toEqual({
        verdict,
        reason,
      });
    },
  );

  it('keeps postings that require a language the candidate speaks', () => {
    const v = classifyLocation(
      'Remote, EU',
      true,
      'Fluent English and fluent Polish',
      ['english', 'polish'],
    );
    expect(v.verdict).toBe('ok');
  });

  it('does not drop for a language that is only a plus', () => {
    const v = classifyLocation(
      'Remote, EU',
      true,
      'German is a plus. Fluent English.',
      ['english'],
    );
    expect(v.verdict).toBe('ok');
  });

  it('does not treat "join us", "best" or French "est" as US signals', () => {
    const v = classifyLocation(
      'Remote, EU',
      true,
      "Join us! The best team, interested in growth. C'est une équipe.",
      ['english'],
    );
    expect(v.verdict).toBe('ok');
  });
});
