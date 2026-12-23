import { describe, expect, it } from "vitest";
import { hasBannedWord } from "../src/server/wordlist";

describe("word list moderation", () => {
  it.each([
    "fuck this", "you are a FUCKING idiot", "fuuuuuck", "f*ck off", "f*cking", "b**ch", "f u c k", "f.u.c.k", "sh1t", "what an a$$hole", "b!tch",
    "fu\u200bck", "fück you", "tu chutiya hai", "madarchod", "BSDK", "चूतिया है तू", "go kill yourself", "I'll kill you", "i will kill you",
  ])("blocks %s", (text) => expect(hasBannedWord(text)).toBe(true));

  it.each([
    "What a shot!", "killer ball from Bumrah", "He is murdering the bowling", "5 wickets in 10 overs!", "out for a duck",
    "short leg and silly point", "Classic assessment, pass the ball", "Scunthorpe cocktail grass", "need 12 off 6, 4 4 4 now",
    "kya shot hai yaar", "randomly dropped", "क्या शॉट है", "I a m b a c k", "* * *", "I will beat you 5-0", "W 0 1 4 wd", "Dickson and Hancock",
  ])("allows %s", (text) => expect(hasBannedWord(text)).toBe(false));
});
