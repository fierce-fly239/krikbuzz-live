// Cricket scoring rules shared by the server (simulator, Ask the match) and the client (live scorecard).
// Everything here is pure: the same list of deliveries always gives the same scorecard.

export type ExtraType = "wd" | "nb" | "lb" | "b";
export type WicketKind = "bowled" | "caught" | "lbw" | "stumped";

/** One delivery as bowled. Names are the batters at the crease when the ball was bowled. */
export interface Delivery {
  innings: 1 | 2;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicketKind: WicketKind | null;
  playerOut: string | null;
  fielder: string | null;
}

export interface BatterLine { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null }
export interface BowlerLine { name: string; legalBalls: number; runs: number; wickets: number }

export interface InningsCard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  /** Batters at the crease after the last ball; null where a new batter has yet to walk in. */
  striker: string | null;
  nonStriker: string | null;
  /** Who bowled the last ball. */
  bowler: string | null;
  complete: boolean;
}

export interface Scorecard {
  teams: [string, string];
  innings: InningsCard[];
  target: number | null;
  result: string | null;
}

export const OVERS = 20;
export const MAX_LEGAL_BALLS = OVERS * 6;
export const MAX_WICKETS = 10;

/** Wides and no-balls are not balls: they don't count towards the over. */
export const isLegal = (d: Pick<Delivery, "extraType">) => d.extraType !== "wd" && d.extraType !== "nb";

export const formatOvers = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

/** Runs per over, to 2 decimals. 0 before the first legal ball. */
export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

/** Runs per over still needed in a chase, or null when it does not apply. */
export function requiredRate(card: Scorecard): number | null {
  const second = card.innings[1];
  if (!second || card.target === null || second.complete) return null;
  const ballsLeft = MAX_LEGAL_BALLS - second.legalBalls;
  const need = card.target - second.runs;
  return ballsLeft > 0 ? Math.round((need * 600) / ballsLeft) / 100 : null;
}

export function createScorecard(teams: [string, string]): Scorecard {
  return { teams, innings: [], target: null, result: null };
}

function newInnings(innings: 1 | 2, teams: [string, string]): InningsCard {
  const battingTeam = innings === 1 ? teams[0] : teams[1];
  const bowlingTeam = innings === 1 ? teams[1] : teams[0];
  return {
    innings, battingTeam, bowlingTeam, runs: 0, wickets: 0, legalBalls: 0, extras: 0,
    batters: [], bowlers: [], striker: null, nonStriker: null, bowler: null, complete: false,
  };
}

/**
 * Where a delivery falls, before it is applied: the over (1-based) and its legal ball number in that over.
 * A wide or no-ball keeps the count, so "3.2 wd" follows "3.2".
 */
export function positionOf(card: Scorecard, d: Delivery): { over: number; ball: number } {
  const done = card.innings[d.innings - 1]?.legalBalls ?? 0;
  return { over: Math.floor(done / 6) + 1, ball: (done % 6) + (isLegal(d) ? 1 : 0) };
}

function batterLine(inn: InningsCard, name: string): BatterLine {
  let line = inn.batters.find((b) => b.name === name);
  if (!line) {
    line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null };
    inn.batters.push(line);
  }
  return line;
}

function bowlerLine(inn: InningsCard, name: string): BowlerLine {
  let line = inn.bowlers.find((b) => b.name === name);
  if (!line) {
    line = { name, legalBalls: 0, runs: 0, wickets: 0 };
    inn.bowlers.push(line);
  }
  return line;
}

function dismissal(d: Delivery): string {
  switch (d.wicketKind) {
    case "bowled": return `b ${d.bowler}`;
    case "lbw": return `lbw b ${d.bowler}`;
    case "caught": return d.fielder && d.fielder !== d.bowler ? `c ${d.fielder} b ${d.bowler}` : `c & b ${d.bowler}`;
    case "stumped": return `st ${d.fielder ?? "keeper"} b ${d.bowler}`;
    default: return "out";
  }
}

/** Applies one delivery to the scorecard in place. Throws on a delivery that can't happen now. */
export function applyDelivery(card: Scorecard, d: Delivery): Scorecard {
  if (card.result) throw new Error("Match is over");
  let inn = card.innings[d.innings - 1];
  if (!inn) {
    if (d.innings === 2 && !card.innings[0]?.complete) throw new Error("Innings 1 is not over");
    inn = newInnings(d.innings, card.teams);
    card.innings.push(inn);
  }
  if (inn.complete) throw new Error(`Innings ${d.innings} is over`);

  const legal = isLegal(d);
  const total = d.runsBat + d.extras;
  inn.runs += total;
  inn.extras += d.extras;
  if (legal) inn.legalBalls += 1;

  const batter = batterLine(inn, d.batter);
  batterLine(inn, d.nonStriker);
  batter.runs += d.runsBat;
  if (d.extraType !== "wd") batter.balls += 1; // a no-ball counts as faced, a wide does not
  if (d.runsBat === 4) batter.fours += 1;
  if (d.runsBat === 6) batter.sixes += 1;

  const bowler = bowlerLine(inn, d.bowler);
  inn.bowler = d.bowler;
  if (legal) bowler.legalBalls += 1;
  // Byes and leg byes are not charged to the bowler; wides and no-balls are.
  bowler.runs += d.runsBat + (d.extraType === "wd" || d.extraType === "nb" ? d.extras : 0);

  let striker: string | null = d.batter;
  let nonStriker: string | null = d.nonStriker;
  if (d.wicketKind && d.playerOut) {
    inn.wickets += 1;
    bowler.wickets += 1;
    batterLine(inn, d.playerOut).out = dismissal(d);
    if (d.playerOut === striker) striker = null;
    else if (d.playerOut === nonStriker) nonStriker = null;
  }

  // Runs actually run swap the ends on an odd number; a wide's first run is the penalty, not a run.
  const ran = d.extraType === "wd" ? d.extras - 1 : d.extraType === "lb" || d.extraType === "b" ? d.extras : d.runsBat;
  if (ran % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  if (legal && inn.legalBalls % 6 === 0) [striker, nonStriker] = [nonStriker, striker];
  inn.striker = striker;
  inn.nonStriker = nonStriker;

  if (d.innings === 1) {
    if (inn.wickets >= MAX_WICKETS || inn.legalBalls >= MAX_LEGAL_BALLS) {
      inn.complete = true;
      card.target = inn.runs + 1;
    }
  } else {
    const target = card.target!;
    if (inn.runs >= target) {
      inn.complete = true;
      const left = MAX_WICKETS - inn.wickets;
      card.result = `${inn.battingTeam} won by ${left} wicket${left === 1 ? "" : "s"}`;
    } else if (inn.wickets >= MAX_WICKETS || inn.legalBalls >= MAX_LEGAL_BALLS) {
      inn.complete = true;
      const margin = target - 1 - inn.runs;
      card.result = margin === 0 ? "Match tied" : `${inn.bowlingTeam} won by ${margin} run${margin === 1 ? "" : "s"}`;
    }
  }
  return card;
}

export function buildScorecard(teams: [string, string], deliveries: Delivery[]): Scorecard {
  const card = createScorecard(teams);
  for (const d of deliveries) applyDelivery(card, d);
  return card;
}

/** One plain line for a ball. Also the commentary whenever the AI has none. */
export function describeBall(b: Delivery): string {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicketKind) {
    const how = b.wicketKind === "caught" ? `caught${b.fielder ? ` by ${b.fielder}` : ""}` : b.wicketKind;
    return `${who}, OUT! ${b.playerOut} ${how}.`;
  }
  if (b.extraType === "wd") return `${who}, wide.`;
  if (b.extraType === "nb") return `${who}, no-ball${b.runsBat ? `, ${b.runsBat} off the bat` : ""}.`;
  if (b.extraType === "lb") return `${who}, ${b.extras} leg bye${b.extras === 1 ? "" : "s"}.`;
  if (b.extraType === "b") return `${who}, ${b.extras} bye${b.extras === 1 ? "" : "s"}.`;
  if (b.runsBat === 4) return `${who}, FOUR!`;
  if (b.runsBat === 6) return `${who}, SIX!`;
  if (b.runsBat === 0) return `${who}, no run.`;
  return `${who}, ${b.runsBat} run${b.runsBat === 1 ? "" : "s"}.`;
}
