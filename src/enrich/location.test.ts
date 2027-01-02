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

  const OPTION_OK = [
    'ok',
    'remote option, Europe allowed in the text',
  ] as const;
  const OPTION_UNCLEAR = [
    'unclear',
    'remote option, country not stated',
  ] as const;
  const ONSITE = ['drop', 'on-site or hybrid outside Warsaw'] as const;

  describe.each([true, false, null])('remote option, remote=%s', (remote) => {
    it.each([
      // location, text, expected [verdict, reason]
      ['Berlin or Remote', 'Based in Europe', OPTION_OK],
      ['Remote or Berlin', 'Based in Europe', OPTION_OK],
      ['Berlin / Remote', 'Work from anywhere in the EU.', OPTION_OK],
      ['Berlin | Remote', 'You can be located in EMEA', OPTION_OK],
      ['Berlin; Remote', 'Live anywhere in Europe, no office', OPTION_OK],
      ['US or Remote', 'Based in Europe', OPTION_OK],
      [
        'Berlin or Remote',
        'You must be based in Germany or elsewhere in Europe.',
        OPTION_OK,
      ],
      [
        'Berlin or Remote',
        'Remote within Germany only.',
        ['drop', 'remote limited to germany'],
      ],
      [
        'Remote or Berlin',
        'You must be based in Germany. Our customers are based in Europe.',
        ['drop', 'remote limited to germany'],
      ],
      [
        'Berlin / Remote',
        'Candidates must reside in the UK',
        ['drop', 'remote limited to uk'],
      ],
      [
        'Berlin or Remote',
        'Remote only within Germany',
        ['drop', 'remote limited to germany'],
      ],
      [
        'Berlin or Remote',
        'Must be based in Germany or Poland',
        OPTION_UNCLEAR,
      ],
      ['Berlin or Remote', '', OPTION_UNCLEAR],
      ['Berlin / Remote', '', OPTION_UNCLEAR],
      ['Remote or Berlin', '', OPTION_UNCLEAR],
      ['Remote / Germany', '', OPTION_UNCLEAR],
      ['Berlin or Remote', 'Our customers are based in Europe', OPTION_UNCLEAR],
      ['Berlin or Remote', 'US only', ['drop', 'US only']],
      ['Berlin or Remote', 'Overlap with PST hours', ['drop', 'US time zone']],
      ['Berlin or Remote', 'German C1 required', ['drop', 'German required']],
      ['Berlin or Fully Remote', 'Based in Europe', OPTION_OK],
      ['Fully remote / Berlin', '', OPTION_UNCLEAR],
      [
        'US or Remote',
        'You must be located in the US.',
        ['drop', 'remote limited to us'],
      ],
      [
        'US or Remote',
        'You must live in the United States',
        ['drop', 'remote limited to united states'],
      ],
      [
        'US or Remote',
        'You must reside in the U.S. to apply.',
        ['drop', 'remote limited to usa'],
      ],
      [
        'US or Remote',
        'You must be located in USA',
        ['drop', 'remote limited to usa'],
      ],
      ['US or Remote', 'Remote only from us', OPTION_UNCLEAR],
      ['US or Remote', 'You must work within us', OPTION_UNCLEAR],
      [
        'Berlin or Remote',
        'Office staff must live in Berlin. Remote staff can be based anywhere in Europe.',
        OPTION_UNCLEAR,
      ],
      [
        'Berlin or Remote',
        'Fully remote role, visa sponsorship in Germany only.',
        OPTION_UNCLEAR,
      ],
      [
        'Berlin or Remote',
        'Remote work is possible within Germany only.',
        ['drop', 'remote limited to germany'],
      ],
      [
        'Berlin or Remote',
        'You must be based in Germany, e.g. Berlin, or anywhere in the EU.',
        OPTION_OK,
      ],
      [
        'Berlin or Remote',
        'You must be based in Germany, i.e. near us, or elsewhere in Europe.',
        OPTION_OK,
      ],
      [
        'US or Remote',
        'You must be located in the U.S. to apply.',
        ['drop', 'remote limited to usa'],
      ],
      [
        'Berlin or Remote',
        'Office staff must be based in Germany. Our customers are in the U.S. Remote staff can be based anywhere in Europe.',
        OPTION_UNCLEAR,
      ],
      [
        'Berlin or Remote',
        'Our clients are in the U.S. You can work from anywhere in Europe.',
        OPTION_OK,
      ],
      [
        'Berlin or Remote',
        'Our clients are in the U.S.A. You can work from anywhere in Europe.',
        OPTION_OK,
      ],
    ] as const)('%s, "%s"', (location, text, [verdict, reason]) => {
      expect(classifyLocation(location, remote, text)).toEqual({
        verdict,
        reason,
      });
    });
  });

  it.each([
    ['Remote (US)', true, ['drop', 'US location']],
    ['Remote (US)', false, ['drop', 'US location']],
    ['Remote (US)', null, ['drop', 'US location']],
    ['Hybrid Berlin', true, ONSITE],
    ['Hybrid Berlin', false, ONSITE],
    ['Hybrid Berlin', null, ONSITE],
    ['Berlin', false, ONSITE],
    ['Berlin', null, ONSITE],
    [
      'Berlin or Remote (Germany)',
      true,
      ['drop', 'remote outside Poland (berlin)'],
    ],
    [
      'Berlin or Remote (Germany)',
      null,
      ['drop', 'remote outside Poland (berlin)'],
    ],
    ['Berlin or Remote (Germany)', false, ONSITE],
    ['Remote - Germany', null, ['drop', 'remote outside Poland (germany)']],
    ['Remote', true, ['unclear', 'no country or time zone']],
    ['Remote', null, ['unclear', 'no country or time zone']],
    ['Remote', false, ONSITE],
  ] as const)(
    'no remote option: %s (remote=%s)',
    (location, remote, [verdict, reason]) => {
      expect(classifyLocation(location, remote, 'Based in Europe')).toEqual({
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
