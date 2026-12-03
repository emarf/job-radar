// Technologies outside the candidate's stack that a posting asks for, shown next to it as "needs: Angular" so a
// React/TypeScript engineer sees the catch before opening it. A hint only: nothing is dropped or re-scored.
// Mentioned in the title, or at least twice in the text: on the candidate's 72 labels one mention of Python
// came 5 times in a fit and 12 in a no, two or more 1 and 5 ("we also use Python" is common in a fit).
// shortcut: keyword lists; "Go" is left out as a word ("go-to-market"), only "Golang" counts.

const word = (alternatives: string) =>
  new RegExp(`(?<!\\w)(?:${alternatives})(?!\\w)`, 'gi');

const TECHNOLOGIES: [name: string, pattern: RegExp][] = [
  ['React Native', word('react[- ]native')],
  ['Angular', word('angular(?:js)?')],
  ['Vue', word('vue(?:\\.?js)?')],
  ['Python', word('python|django|fastapi')],
  ['Go', word('golang')],
  ['Java', word('java|spring boot')],
  ['Kotlin', word('kotlin')],
  ['Swift', word('swift|swiftui')],
  ['PHP', word('php|laravel|symfony')],
  ['Ruby', word('ruby|rails')],
  ['.NET', word('\\.net|c#')],
  ['Rust', word('rust')],
  ['Scala', word('scala')],
  ['Elixir', word('elixir')],
];

export function offStackNeeds(title: string, text: string): string[] {
  return TECHNOLOGIES.filter(
    ([, pattern]) =>
      (title.match(pattern) ?? []).length > 0 ||
      (text.match(pattern) ?? []).length >= 2,
  ).map(([name]) => name);
}
