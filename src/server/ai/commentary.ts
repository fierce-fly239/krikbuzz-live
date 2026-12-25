import { describeBall, type Delivery } from "../../shared/cricket.js";
import type { BallMessage, CommentaryMessage } from "../../shared/messages.js";
import { pool } from "../db.js";
import { cacheKey, readCache, writeCache } from "./cache.js";
import { isGrounded } from "./grounding.js";
import { llm } from "./llm.js";

export const COMMENTATOR = `You write live cricket commentary for a T20 match app.
Write exactly one sentence, at most 18 words, about the ball described, the way an excited commentator talks: vary the opening, use strong verbs, and react to what the ball means for batter and bowler.
Don't open with "X bowls to Y". Mention the score only when a wicket falls or the ball goes for 4 or 6.
Use only the facts given. They do not say where the ball went, what shot was played, how fast or what kind of delivery it was, or how the crowd reacted, so never mention those.
Never add any number, name or milestone that is not in the facts. Write scores as digits, like 45/2.
Reply with the sentence only: no quotes, no emoji, no markdown.`;

// Details a commentator would add but the ball data doesn't have.
const INVENTED = new RegExp(`\\b(${[
  "covers?", "point", "mid-?(wicket|on|off)", "long-?(on|off)", "(square|fine|deep) leg", "third man", "slips?", "gully", "leg side", "off side", "gap",
  "ropes?", "stands?", "crowd", "roar\\w*", "yorkers?", "bouncers?", "full toss", "googly", "slower ball", "good length", "short ball", "swing\\w*", "seam\\w*", "spin\\w*",
  "driv\\w+", "pull(s|ed)?", "sweep\\w*", "swept", "hook(s|ed)?", "flick\\w*", "glanc\\w+", "edg\\w+", "nick\\w*", "nudg\\w+", "loft\\w*", "cuts?", "tapp?\\w*", "guid\\w+", "punch\\w*", "pace", "kph", "kmph", "mph", "met(er|re)s?",
].join("|")})\\b`, "i");

export function ballFacts(b: BallMessage): string[] {
  return [`Result of the ball: ${describeBall(b)}`, `Runs from this ball: ${b.runsBat + b.extras}`, `Score after it: ${b.score.runs}/${b.score.wickets}`];
}

/** The position is part of the key: two dot balls in a row have the same facts but should not share a line. */
export const lineKey = (b: BallMessage) => cacheKey("ball", [`${b.innings} ${b.over}.${b.ball}`, ...ballFacts(b)].join("\n"));

/** Rejects a line that says something the ball data doesn't. */
export function isFaithful(line: string, b: BallMessage): boolean {
  if (line.length > 180 || line.includes("\n") || INVENTED.test(line)) return false;
  const has = (word: RegExp) => word.test(line);
  if (has(/\b(six|maximum)\b/i) && b.runsBat !== 6) return false;
  if (has(/\bfour\b/i) && b.runsBat !== 4) return false;
  if (has(/\bboundary\b/i) && b.runsBat < 4) return false;
  if (has(/\b(wicket|dismiss\w*|departs?|caught|catch|lbw|stumped|stumping|trap\w*)\b/i) && !b.wicketKind) return false;
  if (b.playerOut && !has(/\b(out|wicket|gone|dismiss\w*|departs?|falls?|bowled|caught|lbw|stumped|strikes?)\b/i)) return false;
  return isGrounded(line, ballFacts(b), [b.batter, b.bowler, ...(b.fielder ? [b.fielder] : [])]);
}

// Gemini's free tier allows 15 calls a minute and 500 a day, shared with chat checks and questions. So: at most
// one AI line every 10 s. Balls in between get the plain line now, and their AI line when the demo comes round again.
const PACE_MS = 10_000;
let nextCallAt = 0;
// A ball the model keeps getting wrong stays with its plain line instead of eating the day's quota.
const MAX_REJECTED = 3;
const rejected = new Map<string, number>();

async function write(b: BallMessage): Promise<string> {
  const plain = describeBall(b as Delivery);
  const facts = ballFacts(b).join("\n");
  const key = lineKey(b);
  const cached = await readCache(key);
  if (cached && isFaithful(cached, b)) return cached; // checked again, so a stricter check also clears old lines
  if (Date.now() < nextCallAt || (rejected.get(key) ?? 0) >= MAX_REJECTED) return plain;
  nextCallAt = Date.now() + PACE_MS;
  const reply = await llm.generate({ system: COMMENTATOR, prompt: facts, maxTokens: 120, timeoutMs: 8000, background: true });
  if (!reply) return plain;
  if (!isFaithful(reply.text, b)) {
    rejected.set(key, (rejected.get(key) ?? 0) + 1);
    return plain;
  }
  await writeCache(key, reply.text, reply.provider);
  return reply.text;
}

/** Writes and stores the line for a ball that has already gone out to the fans. */
export async function commentate(b: BallMessage): Promise<CommentaryMessage> {
  const text = await write(b);
  await pool.query("UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2", [b.matchId, b.seq, text]);
  return { type: "commentary", seq: b.seq, matchId: b.matchId, text };
}
