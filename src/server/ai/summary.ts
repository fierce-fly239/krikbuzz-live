import { buildScorecard, type InningsCard, type Scorecard } from "../../shared/cricket.js";
import type { BallMessage, SummaryMessage } from "../../shared/messages.js";
import { ballsOfLastLoops, type MatchRow } from "../balls.js";
import { cacheKey, readCache, writeCache } from "./cache.js";
import { batterFact, bowlerFact, byRuns, byWickets, inningsFacts, overLines, plural, scoreFact } from "./facts.js";
import { isGrounded } from "./grounding.js";
import { llm } from "./llm.js";

export const SUMMARISER = `You summarise one innings of a T20 cricket match for fans.
Reply in exactly 4 lines. Line 1: a summary of the innings in one or two sentences, at most 40 words.
Lines 2 to 4: three different highlights, each starting with "- ", at most 20 words each.
Use only the facts given. Never add, work out or round a number: every number you write must appear in the facts.
Do not describe shots, the pitch, the weather or the crowd. Plain text, no markdown. Write numbers as digits.`;

interface Story { text: string; highlights: string[] }

/** "Summary, then three '- ' lines", or null if the model didn't keep to that. */
export function parseStory(reply: string): Story | null {
  const lines = reply.split("\n").map((l) => l.trim()).filter(Boolean);
  const highlights = lines.slice(1).map((l) => l.replace(/^[-*•]\s*/, ""));
  return lines.length === 4 && highlights.every((h, i) => h && h !== lines[i + 1]) ? { text: lines[0], highlights } : null;
}

export function plainStory(card: Scorecard, inn: InningsCard, balls: BallMessage[]): Story {
  const bat = [...inn.batters].sort(byRuns)[0];
  const bowl = [...inn.bowlers].sort(byWickets)[0];
  const over = overLines(balls.filter((b) => b.innings === inn.innings)).sort((a, b) => b.runs - a.runs)[0];
  return {
    text: `${scoreFact(inn)}. ${inn.innings === 1 ? `${inn.bowlingTeam} need ${card.target} to win.` : `${card.result}.`}`,
    highlights: [
      `Top scorer ${batterFact(bat)}.`,
      `Best bowler ${bowlerFact(bowl)}.`,
      `Biggest over: over ${over.over} by ${over.bowler} went for ${plural(over.runs, "run")}.`,
    ],
  };
}

/** The summary of the last finished innings. Only calls the AI when `write` is set and nothing is cached. */
async function summarise(match: MatchRow, balls: BallMessage[], innings: 1 | 2, write: boolean): Promise<SummaryMessage> {
  const card = buildScorecard([match.team_a, match.team_b], balls);
  const inn = card.innings[innings - 1];
  const facts = [
    ...inningsFacts(inn, balls),
    innings === 1 ? `Target for ${inn.bowlingTeam}: ${card.target}` : `Target was ${card.target}. Result: ${card.result}`,
  ];
  const key = cacheKey("innings", facts.join("\n"));
  let story = parseStory((await readCache(key)) ?? "");
  if (!story && write) {
    const reply = await llm.generate({ system: SUMMARISER, prompt: facts.join("\n"), maxTokens: 400, timeoutMs: 15_000, background: true });
    const players = [...inn.batters, ...inn.bowlers].map((p) => p.name);
    if (reply && isGrounded(reply.text.replace(/^- /gm, ""), facts, players)) {
      story = parseStory(reply.text);
      if (story) await writeCache(key, reply.text, reply.provider);
    }
  }
  story ??= plainStory(card, inn, balls);
  return { type: "summary", matchId: match.id, loop: balls[0].loop, innings, team: inn.battingTeam, score: `${inn.runs}/${inn.wickets}`, ...story };
}

/** False when the storage guard has cut the start off an old loop: half a match would give a wrong scorecard. */
const startsAtBallOne = (b: BallMessage) =>
  b.innings === 1 && b.score.legalBalls <= 1 && b.score.runs === b.runsBat + b.extras;

/** The most recent innings to finish. At the start of a new demo loop that is the previous match's chase. */
export async function latestSummary(match: MatchRow, write = false): Promise<SummaryMessage | null> {
  const all = await ballsOfLastLoops(match.id, 2);
  const newest = all.at(-1)?.loop;
  for (const loop of [newest, newest! - 1]) {
    const balls = all.filter((b) => b.loop === loop);
    if (!balls.length || !startsAtBallOne(balls[0])) continue;
    const done = buildScorecard([match.team_a, match.team_b], balls).innings.filter((i) => i.complete).at(-1);
    if (done) return summarise(match, balls, done.innings, write);
  }
  return null;
}
