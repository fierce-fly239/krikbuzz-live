// First moderation layer: instant, free and always on, even when the LLM is down.
// Whole words only, so "Scunthorpe", "cocktail" and cricket talk like "killer ball" get through.

// Matched at the start of a word: "fuck" also catches "fucking" and "fucker".
const STEMS = [
  "fuck", "motherfuck", "bitch", "cunt", "whore", "slut", "nigger", "nigga", "faggot", "asshole", "arsehole", "dickhead",
  "bastard", "wanker", "retard", "bullshit",
  "chutiy", "chutiya", "madarchod", "maderchod", "behenchod", "bhenchod", "banchod", "bhosdi", "bhosdik", "bhosad", "gaandu", "harami", "haramzad",
  "चूतिय", "मादरचोद", "बहनचोद", "भोसड़ी", "गांडू", "हरामी", "हरामज़ाद", "रंडी",
];
// Matched only as a complete word, because longer words that start this way are harmless.
const WORDS = [
  "ass", "shit", "shitty", "dick", "cock", "pussy", "fag", "rape", "rapist", "kys", "fck", "fuk", "stfu",
  "randi", "gandu", "gaand", "lund", "lauda", "lawda", "lodu", "mc", "bc", "bsdk", "kutta", "kutte", "kutiya", "kamina", "kamine",
];
const PHRASES = [
  /\bkill (yourself|urself|yourselves)\b/,
  /\b(i will|i ll|ill|i am going to|i m going to|im going to|gonna) (kill|murder|stab) (you|u|ur|your)\b/,
  /\bgo (and )?die\b/,
  /\b(hope|wish) (you|u) die\b/,
];

const LOOKALIKES: Record<string, string> = { "@": "a", "4": "a", "3": "e", "1": "i", "!": "i", "0": "o", $: "s", "5": "s", "7": "t" };

const squeeze = (word: string) => word.replace(/(.)\1+/gu, "$1");
const SQUEEZED_STEMS = STEMS.map(squeeze);

function isBadWord(word: string): boolean {
  if (STEMS.some((s) => word.startsWith(s)) || WORDS.includes(word)) return true;
  // "fuuuuck", "bitchhh"
  if (/(.)\1\1/u.test(word) && (SQUEEZED_STEMS.some((s) => squeeze(word).startsWith(s)) || WORDS.includes(squeeze(word)))) return true;
  // "f*cking", "b**ch": every star stands for one letter
  if (/^\p{L}+\*/u.test(word)) return STEMS.some((s) => [...s].every((c, i) => word[i] === c || word[i] === "*"));
  return false;
}

export function hasBannedWord(text: string): boolean {
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "") // invisible characters used to split words
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // é -> e; Hindi vowel signs are left alone
    .normalize("NFC");
  // Digits and symbols become letters only inside a word, so "5 wickets" and "10!" stay as they are.
  const letters = plain.replace(/[^\s]*\p{L}[^\s]*/gu, (w) => w.replace(/[@431!0$57](?=.*\p{L})/gu, (c) => LOOKALIKES[c]));
  const words = letters.split(/[^\p{L}\p{M}*]+/u).filter(Boolean);
  // "f u c k" and "f.u.c.k": join runs of single letters back into a word.
  const joined = words.join(" ").replace(/(?<!\S)\S(?: \S)+(?!\S)/gu, (run) => run.replaceAll(" ", ""));
  return [...words, ...joined.split(" ")].some(isBadWord) || PHRASES.some((p) => p.test(words.join(" ")));
}
