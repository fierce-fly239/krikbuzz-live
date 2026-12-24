import { describeBall, type Delivery } from "../../shared/cricket.js";
import type { BallMessage, CommentaryMessage } from "../../shared/messages.js";
import { pool } from "../db.js";
import { cacheKey, readCache, writeCache } from "./cache.js";
import { isGrounded } from "./grounding.js";
import { llm } from "./llm.js";

const SYSTEM = `You write live cricket commentary for a T20 match app.
Write exactly one lively sentence, at most 20 words, about the ball described.
Use only the facts given. They do not say where the ball went, what shot was played, how fast or what kind of delivery it was, or how the crowd reacted, so never mention those.
Never add any number, name or milestone that is not in the facts. Write scores as digits, like 45/2.
Reply with the sentence only: no quotes, no emoji, no markdown.`;

// Details a commentator would add but the ball data doesn't have.
const INVENTED = new RegExp(`\\b(${[
  "covers?", "point", "mid-?(wicket|on|off)", "long-?(on|off)", "(square|fine|deep) leg", "third man", "slips?", "gully", "leg side", "off side", "gap",
  "ropes?", "stands?", "crowd", "roar\\w*", "yorkers?", "bouncers?", "full toss", "googly", "slower ball", "good length", "short ball", "swing\\w*", "seam\\w*", "spin\\w*",
  "driv\\w+", "pull(s|ed)?", "sweep\\w*", "swept", "hook(s|ed)?", "flick\\w*", "glanc\\w+", "edg\\w+", "nick\\w*", "pace", "kph", "kmph", "mph", "met(er|re)s?",
].join("|")})\\b`, "i");

export function ballFacts(b: BallMessage): string[] {
  return [`Result of the ball: ${describeBall(b)}`, `Runs from this ball: ${b.runsBat + b.extras}`, `Score after it: ${b.score.runs}/${b.score.wickets}`];
}

/** Rejects a line that says something the ball data doesn't. */
export function isFaithful(line: string, b: BallMessage): boolean {
  if (line.length > 180 || line.includes("\n") || INVENTED.test(line)) return false;
  const has = (word: RegExp) => word.test(line);
  if (has(/\b(six|maximum)\b/i) && b.runsBat !== 6) return false;
  if (has(/\bfour\b/i) && b.runsBat !== 4) return false;
  if (has(/\bboundary\b/i) && b.runsBat < 4) return false;
  if (has(/\b(wicket|dismiss\w*|departs?|caught|catch|lbw|stumped|stumping)\b/i) && !b.wicketKind) return false;
  if (b.playerOut && !has(/\b(out|wicket|gone|dismiss\w*|departs?|falls?|bowled|caught|lbw|stumped|strikes?)\b/i)) return false;
  return isGrounded(line, ballFacts(b), [b.batter, b.bowler, ...(b.fielder ? [b.fielder] : [])]);
}

// At most one AI line every 5 s, to stay inside the free quota. Balls in between get the plain line
// now, and their AI line when the demo match comes round again.
const PACE_MS = 5000;
let nextCallAt = 0;

async function write(b: BallMessage): Promise<string> {
  const plain = describeBall(b as Delivery);
  const facts = ballFacts(b).join("\n");
  const key = cacheKey("ball", facts);
  const cached = await readCache(key);
  if (cached) return cached;
  if (Date.now() < nextCallAt) return plain;
  nextCallAt = Date.now() + PACE_MS;
  const reply = await llm.generate({ system: SYSTEM, prompt: facts, maxTokens: 120, timeoutMs: 8000, background: true });
  if (!reply || !isFaithful(reply.text, b)) return plain;
  await writeCache(key, reply.text, reply.provider);
  return reply.text;
}

/** Writes and stores the line for a ball that has already gone out to the fans. */
export async function commentate(b: BallMessage): Promise<CommentaryMessage> {
  const text = await write(b);
  await pool.query("UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2", [b.matchId, b.seq, text]);
  return { type: "commentary", seq: b.seq, matchId: b.matchId, text };
}
