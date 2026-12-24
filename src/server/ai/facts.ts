import {
  buildScorecard, describeBall, formatOvers, MAX_LEGAL_BALLS, OVERS, requiredRate, runRate,
  type BatterLine, type BowlerLine, type InningsCard, type Scorecard,
} from "../../shared/cricket.js";
import type { BallMessage } from "../../shared/messages.js";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : word.endsWith("x") ? "es" : "s"}`;

export const batterFact = (b: BatterLine) =>
  `${b.name}: ${plural(b.runs, "run")} off ${plural(b.balls, "ball")}, ${plural(b.fours, "four")}, ${plural(b.sixes, "six")}, ${b.out ?? "not out"}`;

export const bowlerFact = (b: BowlerLine) =>
  `${b.name}: ${plural(b.wickets, "wicket")} for ${plural(b.runs, "run")} in ${formatOvers(b.legalBalls)} overs, economy ${runRate(b.runs, b.legalBalls).toFixed(2)}`;

export const scoreFact = (inn: InningsCard) => `${inn.battingTeam} ${inn.runs}/${inn.wickets} in ${formatOvers(inn.legalBalls)} overs`;

/** Best first: most runs, then fewest balls. */
export const byRuns = (a: BatterLine, b: BatterLine) => b.runs - a.runs || a.balls - b.balls;
/** Best first: most wickets, then fewest runs. */
export const byWickets = (a: BowlerLine, b: BowlerLine) => b.wickets - a.wickets || a.runs - b.runs;

export interface OverLine { innings: number; over: number; bowler: string; runs: number; wickets: number }

export function overLines(balls: BallMessage[]): OverLine[] {
  const overs = new Map<string, OverLine>();
  for (const b of balls) {
    const key = `${b.innings}-${b.over}`;
    const line = overs.get(key) ?? { innings: b.innings, over: b.over, bowler: b.bowler, runs: 0, wickets: 0 };
    line.runs += b.runsBat + b.extras;
    if (b.wicketKind) line.wickets += 1;
    overs.set(key, line);
  }
  return [...overs.values()];
}

/** Everything the data says about one innings, one fact per line. */
export function inningsFacts(inn: InningsCard, balls: BallMessage[]): string[] {
  const mine = balls.filter((b) => b.innings === inn.innings);
  return [
    `Innings ${inn.innings}: ${scoreFact(inn)}${inn.complete ? ", innings over" : ", still batting"}. Run rate ${runRate(inn.runs, inn.legalBalls).toFixed(2)}. Extras ${inn.extras}.`,
    ...inn.batters.map((b) => `${inn.battingTeam} batter ${batterFact(b)}, strike rate ${b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : "0"}`),
    ...inn.bowlers.map((b) => `${inn.bowlingTeam} bowler ${bowlerFact(b)}`),
    ...mine.filter((b) => b.wicketKind).map((b) => `Wicket ${b.score.wickets}: ${b.playerOut} out at ${b.score.runs}/${b.score.wickets}, after ${formatOvers(b.score.legalBalls)} overs, bowler ${b.bowler}`),
    ...overLines(mine).map((o) => `Innings ${o.innings} over ${o.over} by ${o.bowler}: ${plural(o.runs, "run")}, ${plural(o.wickets, "wicket")}`),
  ];
}

export interface MatchFacts { card: Scorecard; balls: BallMessage[]; players: string[]; lines: string[] }

/** The fact sheet for "Ask the match". The model sees this and nothing else. */
export function matchFacts(teams: [string, string], balls: BallMessage[]): MatchFacts {
  const card = buildScorecard(teams, balls);
  const now = card.innings.at(-1);
  const players = [...new Set(card.innings.flatMap((i) => [...i.batters, ...i.bowlers].map((p) => p.name)))];
  const lines = [`Match: ${teams[0]} vs ${teams[1]}, a T20 with ${OVERS} overs per innings. ${teams[0]} batted first.`];
  if (!now) return { card, balls, players, lines: [...lines, "No ball has been bowled yet."] };

  if (card.target !== null) lines.push(`Target for ${teams[1]}: ${card.target}`);
  const rate = requiredRate(card);
  if (card.target !== null && rate !== null) {
    lines.push(`${teams[1]} need ${plural(card.target - now.runs, "run")} off ${plural(MAX_LEGAL_BALLS - now.legalBalls, "ball")}, required run rate ${rate.toFixed(2)}`);
  }
  lines.push(card.result ? `Result: ${card.result}` : "Result: none yet, the match is still being played");
  if (now.striker) lines.push(`On strike now: ${now.striker}`);
  if (now.nonStriker) lines.push(`At the other end: ${now.nonStriker}`);
  lines.push(`Bowled the last ball: ${now.bowler}`);
  for (const inn of card.innings) lines.push(...inningsFacts(inn, balls));
  lines.push(...balls.slice(-12).map((b) => `Recent ball, innings ${b.innings}, ${b.over - 1}.${b.ball}: ${describeBall(b)}`));
  return { card, balls, players, lines };
}
