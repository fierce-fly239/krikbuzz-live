// The model is told to use only the facts it is given. This file checks that it did.

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100, thousand: 1000,
  first: 1, second: 2, third: 3, once: 1, twice: 2, thrice: 3, single: 1, double: 2, triple: 3,
  duck: 0,
};

// The first word of a sentence always has a capital, so a stranger's name there can't be spotted by its shape.
// These are the ones a model is likely to bring in from real cricket.
const REAL_PLAYERS = new Set(
  ("ashwin babar bairstow boult buttler bumrah chahal cummins dhawan dhoni dravid gambhir ganguly gavaskar gayle gill hardik jadeja jaiswal "
    + "kohli kuldeep kumble lara maxwell miandad msd narine pandya pollard ponting rabada raina rashid rohit russell sachin sehwag shami siraj "
    + "smith starc stokes suryakumar tendulkar virat wasim warne warner williamson yuvraj").split(" "),
);

const words = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];

export function numbersIn(text: string): number[] {
  const digits = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  // In "no one" and "1 six" the second word is not a count.
  const spelled = words(text.replace(/\bno one\b|(?<=\b(1|a|another) )(four|six)\b/gi, "")).filter((w) => Object.hasOwn(NUMBER_WORDS, w)).map((w) => NUMBER_WORDS[w]);
  return [...digits, ...spelled];
}

export const mentions = (text: string, player: string) => {
  const said = new Set(words(text));
  return words(player).some((part) => said.has(part));
};

/**
 * True if every number and every name in `text` comes from the facts.
 * In a sentence about a player, a number must come from that player's own facts or from the match
 * totals, so one batter's runs can't be given to another.
 */
export function isGrounded(text: string, facts: string[], players: string[]): boolean {
  const known = new Set(words(facts.join(" ")));
  // Dots inside numbers ("12.4") don't end a sentence.
  for (const sentence of text.split(/[!?;\n]+|\.(?!\d)/)) {
    const about = players.filter((p) => mentions(sentence, p));
    const usable = about.length
      ? facts.filter((f) => about.some((p) => mentions(f, p)) || !players.some((p) => mentions(f, p)))
      : facts;
    const allowed = new Set(numbersIn(usable.join("\n")));
    if (numbersIn(sentence).some((n) => !allowed.has(n))) return false;
    // A capital letter in mid-sentence is a name: it has to be one we know.
    const names = [...sentence.trim().matchAll(/(?<=\S\s+["'(]*)\p{Lu}\p{L}+/gu)].map((m) => m[0].toLowerCase());
    if (words(sentence).some((w) => REAL_PLAYERS.has(w) && !known.has(w))) return false;
    if (names.some((n) => !known.has(n) && !Object.hasOwn(NUMBER_WORDS, n))) return false;
  }
  return true;
}
