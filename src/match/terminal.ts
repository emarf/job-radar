// The terminal of the check commands, an input so that tests can script it (spec 005-experience-fit D18).
export type Terminal = {
  isTTY: boolean;
  ask: (question: string) => Promise<string | null>; // null when the input is closed
  print: (line: string) => void;
};
