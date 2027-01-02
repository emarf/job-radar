// Rule-based location verdicts for a candidate who lives in Warsaw and cannot relocate:
// office or hybrid only in Warsaw, otherwise remote from Poland or the EU.
// shortcut: keyword lists only, no geocoding; extend the lists when `radar new --all` shows a wrong verdict.

export type LocationVerdict = {
  verdict: 'ok' | 'drop' | 'unclear';
  reason: string;
};

// The candidate's languages come from profile.yaml (spokenLanguages); this is the fallback without one.
export const DEFAULT_SPOKEN_LANGUAGES = ['english'];

// \b only knows ASCII letters and would miss "łódź", so word edges are written as Unicode lookarounds
const word = (alternatives: string) =>
  new RegExp(`(?<!\\p{L})(${alternatives})(?!\\p{L})`, 'u');

const WARSAW = word('warsaw|warszawa');
const POLAND = word(
  'poland|polska|warsaw|warszawa|krak[oó]w|cracow|wroc[lł]aw|gda[nń]sk|pozna[nń]|[lł][oó]d[zź]|katowice|gdynia|lublin|szczecin',
);
const EU = /\b(eu|europe|european union|emea|cet|cest)\b/;
const REMOTE_WORD = /\bremote\b/;
// Countries, regions and big cities that are not Poland. "Remote, Germany" usually means living in Germany.
// shortcut: a list, not a geocoder; add names when `radar new --all` shows "no country or time zone" for one.
const FOREIGN_NAMES =
  'united kingdom|uk|england|scotland|wales|ireland|germany|deutschland|france|spain|portugal|italy|netherlands|' +
  'belgium|luxembourg|austria|switzerland|sweden|norway|denmark|finland|iceland|estonia|latvia|lithuania|' +
  'czech republic|czechia|slovakia|hungary|romania|bulgaria|greece|croatia|serbia|slovenia|ukraine|belarus|' +
  'moldova|georgia|armenia|macedonia|kosovo|albania|bosnia|montenegro|cyprus|malta|dubai|turkey|t[uü]rkiye|israel|uae|united arab emirates|saudi arabia|egypt|south africa|' +
  'nigeria|kenya|india|pakistan|bangladesh|sri lanka|singapore|malaysia|indonesia|philippines|vietnam|' +
  'thailand|japan|korea|china|hong kong|taiwan|australia|new zealand|canada|mexico|brazil|argentina|chile|' +
  'colombia|peru|uruguay|costa rica|amer|americas|north america|latam|latin america|apac|asia|anz|mena|' +
  'middle east|africa|london|berlin|munich|hamburg|paris|amsterdam|dublin|stockholm|copenhagen|oslo|helsinki|' +
  'barcelona|madrid|lisbon|zurich|vienna|prague|budapest|bucharest|toronto|vancouver|montreal|new york|' +
  'san francisco|seattle|austin|boston|chicago|denver|los angeles|tel aviv|bangalore|bengaluru|sydney|' +
  'melbourne|tokyo';
const FOREIGN = word(FOREIGN_NAMES);
const HYBRID_OR_ONSITE = /\b(hybrid|on-?site|in office|office-based)\b/;

// \b after a dot only matches before a letter, so u.s. sits outside the \b…\b group
const US_LOCATION = /\b(us|usa|united states)\b|\bu\.s\./;
const US_ONLY_TEXT =
  /\b(based in the (us|united states)|us only|us-based|usa only|united states only|reside in the (us|united states)|authorized to work in the (us|united states))\b/;
// A location can offer remote as one of several options: "Berlin or Remote", "Remote / Berlin".
// "Remote (US)" or "Remote - Germany" is not that: there the place limits the remote work.
const OPTION_SEPARATOR = /\bor\b|[/|;]/;
const REMOTE_OPTION = /^(fully )?remote$/;
// What the text says about where a remote person may be.
// The text is lower case, so a bare "us" is the pronoun: only "the us" is the country here.
const FOREIGN_PLACE = `(?:the )?(${FOREIGN_NAMES}|usa|united states|(?<=the )us)(?!\\p{L})`;
// only words about the remote job may stand between "remote" and the place
const REMOTE =
  '\\bremote(?:[ -](?:work|working|role|position|job|is|are|available|possible))*[ :,-]{1,3}';
const LIMITED_TO_FOREIGN = [
  // "must be based in Germany", "must reside in the UK"
  `\\bmust (?:be )?(?:based|located|resident|residing|reside|live|living|work) (?:in|within) ${FOREIGN_PLACE}`,
  // "remote within Germany only"
  `${REMOTE}(?:in|within|from) ${FOREIGN_PLACE} only\\b`,
  // "remote only within Germany"
  `${REMOTE}only (?:in|within|from) ${FOREIGN_PLACE}`,
].map((pattern) => new RegExp(pattern, 'u'));
const ALLOWS_EUROPE = /\b(eu|europe|european union|emea)\b/;
const IN_EUROPE =
  /\b(based|located|remote|remotely|reside|resident|residing|live|living|work|working|anywhere|elsewhere) (in|within|across|from) (the )?(eu|europe|european union|emea)\b/;
// "our customers are based in Europe" says nothing about the candidate
const NOT_THE_CANDIDATE = /\b(customers?|clients?|offices?|investors?)\b/;
const SENTENCE_END = /[.!?](?=\s)|[\n•]/;
// a line break inside a sentence: after a comma or a joining word, or before a lower-case letter
const HARD_WRAP =
  /(?<=,|\b(?:in|within|from|or|and|the))[ \t\r]*\n[ \t]*|[ \t\r]*\n[ \t]*(?=\p{Ll})/gu;

// abbreviations are matched case-sensitively on the original text: "est" is a French word
const US_TIME_ZONE_ABBR = /\b(PST|PDT|EST|EDT|CST|CDT|MST|MDT)\b/;
const US_TIME_ZONE_NAMES = /\b(pacific|eastern|central|mountain) time\b/;

const LANGUAGES =
  'english|polish|german|french|spanish|italian|portuguese|dutch|swedish|norwegian|danish|finnish|' +
  'czech|slovak|hungarian|romanian|bulgarian|greek|turkish|hebrew|arabic|russian|ukrainian|' +
  'japanese|chinese|mandarin|cantonese|korean|hindi';
// "fluent German", "native-level Spanish" / "Swedish is required", "French C1"; "German is a plus" does not match
const REQUIRED_LANGUAGE = new RegExp(
  `\\b(?:fluent|fluency in|native|native-level|proficient|proficiency in|excellent|business[- ]level|professional)\\s+(${LANGUAGES})\\b` +
    `|\\b(${LANGUAGES})\\s+(?:language\\s+)?(?:is\\s+)?(?:required|mandatory|a must|c1|c2|b2|native|fluency)\\b`,
  'gi',
);

type Input = {
  location: string; // lowercased
  remote: boolean | null;
  text: string; // lowercased
  rawText: string;
  spokenLanguages: string[];
};

type Rule = {
  verdict: LocationVerdict['verdict'];
  reason: string | ((input: Input) => string);
  test: (input: Input) => boolean;
};

// Order matters: the first matching rule wins. Hard "no" first, then the "yes" rules, then on-site elsewhere.
const RULES: Rule[] = [
  // a posting that also lists Poland or the EU is not US-only, whatever its text says: one sentence like
  // "for US-based candidates, the range is…" would otherwise hide a European job
  {
    verdict: 'drop',
    reason: 'US location',
    test: ({ location: l }) =>
      US_LOCATION.test(l) && !offersRemote(l) && !POLAND.test(l) && !EU.test(l),
  },
  {
    verdict: 'drop',
    reason: 'US only',
    test: ({ location: l, text }) =>
      US_ONLY_TEXT.test(text) && !POLAND.test(l) && !EU.test(l),
  },
  {
    verdict: 'drop',
    reason: 'US time zone',
    test: ({ location: l, text, rawText }) =>
      (US_TIME_ZONE_ABBR.test(rawText) || US_TIME_ZONE_NAMES.test(text)) &&
      !POLAND.test(l) &&
      !EU.test(l),
  },
  {
    verdict: 'drop',
    reason: (input) => `${missingLanguage(input)} required`,
    test: (input) => missingLanguage(input) !== null,
  },
  {
    verdict: 'ok',
    reason: 'Warsaw',
    test: ({ location }) => WARSAW.test(location),
  },
  {
    verdict: 'ok',
    reason: 'remote in Poland',
    test: ({ location, remote }) =>
      isRemote(location, remote) && POLAND.test(location),
  },
  {
    verdict: 'ok',
    reason: 'remote in EU',
    test: ({ location, remote }) =>
      isRemote(location, remote) && EU.test(location),
  },
  // remote is offered as its own option, so the other places do not decide; the text does
  {
    verdict: 'drop',
    reason: ({ rawText }) => `remote limited to ${foreignLimit(rawText)}`,
    test: ({ location, rawText }) =>
      offersRemote(location) &&
      foreignLimit(rawText) !== null &&
      !allowsEurope(rawText),
  },
  {
    verdict: 'ok',
    reason: 'remote option, Europe allowed in the text',
    test: ({ location, rawText }) =>
      offersRemote(location) &&
      allowsEurope(rawText) &&
      foreignLimit(rawText) === null,
  },
  {
    verdict: 'unclear',
    reason: 'remote option, country not stated',
    test: ({ location }) => offersRemote(location),
  },
  {
    verdict: 'drop',
    reason: 'on-site or hybrid outside Warsaw',
    test: ({ location: l, remote }) =>
      l !== '' &&
      (HYBRID_OR_ONSITE.test(l) ||
        remote === false ||
        // a plain foreign city with no remote mention; a Polish city alone stays unclear below
        (!isRemote(l, remote) && !POLAND.test(l))),
  },
  // remote, but in a named place that is not Poland
  {
    verdict: 'drop',
    reason: ({ location }) =>
      `remote outside Poland (${location.match(FOREIGN)![1]})`,
    test: ({ location }) => FOREIGN.test(location) && !POLAND.test(location),
  },
  {
    verdict: 'unclear',
    reason: 'Poland, remote not stated',
    test: ({ location }) => POLAND.test(location),
  },
];

export function classifyLocation(
  location: string,
  remote: boolean | null,
  text: string,
  spokenLanguages: string[] = DEFAULT_SPOKEN_LANGUAGES,
): LocationVerdict {
  const input: Input = {
    location: location.toLowerCase(),
    remote,
    text: text.toLowerCase(),
    rawText: text,
    spokenLanguages: spokenLanguages.map((l) => l.toLowerCase()),
  };
  const rule = RULES.find((r) => r.test(input));
  if (rule) {
    const reason =
      typeof rule.reason === 'string' ? rule.reason : rule.reason(input);
    return { verdict: rule.verdict, reason };
  }
  return {
    verdict: 'unclear',
    reason: input.location ? 'no country or time zone' : 'no location',
  };
}

// The first language the posting requires that the candidate does not speak, or null
// Runs on the original text: a language name is capitalized, so "UI polish is a must" is not Polish.
// shortcut: a posting that writes "fluent polish" in lower case is missed; fine while none do.
function missingLanguage({ rawText, spokenLanguages }: Input): string | null {
  for (const match of rawText.matchAll(REQUIRED_LANGUAGE)) {
    const word = match[1] ?? match[2];
    if (word[0] === word[0].toLowerCase()) continue;
    const language = word.toLowerCase();
    if (!spokenLanguages.includes(language)) {
      return language[0].toUpperCase() + language.slice(1);
    }
  }
  return null;
}

function offersRemote(location: string): boolean {
  const options = location.split(OPTION_SEPARATOR).map((o) => o.trim());
  return options.length > 1 && options.some((o) => REMOTE_OPTION.test(o));
}

// The text in lower case, by sentence. The dots of "e.g.", "i.e." and "U.S." do not end one.
function sentences(rawText: string): string[] {
  return rawText
    .replace(HARD_WRAP, ' ')
    .toLowerCase()
    .replace(/\b(e\.g\.|i\.e\.)/g, '')
    .replace(/\bu\.s\.(a\.)?/g, 'usa')
    .split(SENTENCE_END);
}

// The foreign place that the text limits the work to, or null. A sentence that also allows
// Europe or Poland is not a limit.
function foreignLimit(rawText: string): string | null {
  for (const sentence of sentences(rawText)) {
    if (ALLOWS_EUROPE.test(sentence) || POLAND.test(sentence)) continue;
    for (const pattern of LIMITED_TO_FOREIGN) {
      const match = pattern.exec(sentence);
      if (match) return match[1];
    }
  }
  return null;
}

// Does the text say that the candidate can be in Europe?
function allowsEurope(rawText: string): boolean {
  return sentences(rawText).some((sentence) => {
    const match = IN_EUROPE.exec(sentence);
    // only the words before the phrase name its subject: "anywhere in Europe, no office" counts
    return (
      match !== null && !NOT_THE_CANDIDATE.test(sentence.slice(0, match.index))
    );
  });
}

function isRemote(location: string, remote: boolean | null): boolean {
  return remote === true || REMOTE_WORD.test(location);
}
