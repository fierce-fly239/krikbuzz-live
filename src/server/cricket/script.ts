import {
  applyDelivery, createScorecard, isLegal,
  type Delivery, type ExtraType, type Scorecard, type WicketKind,
} from "../../shared/cricket.js";

export interface Team {
  name: string;
  /** Batting order, 11 players. */
  players: string[];
  /** Five bowlers by index into players; they bowl in turn, so each gets 4 overs and none bowls two in a row. */
  bowlers: number[];
  keeper: number;
}

// Fictional teams and players, so the demo never misquotes a real cricketer.
export const TEAMS: [Team, Team] = [
  {
    name: "Bengaluru Blazers",
    players: ["Arjun Rao", "Kabir Shetty", "Rohan Iyer", "Vikram Nair", "Dev Malhotra", "Imran Qureshi",
      "Siddharth Kulkarni", "Aditya Menon", "Harsh Patil", "Nikhil Reddy", "Farhan Sheikh"],
    bowlers: [6, 7, 8, 9, 10],
    keeper: 4,
  },
  {
    name: "Mumbai Monsoons",
    players: ["Yash Deshmukh", "Aman Joshi", "Rahul Pillai", "Kunal Bhatt", "Tanmay Gokhale", "Zaid Ansari",
      "Pranav Sawant", "Ishaan Chopra", "Om Thakur", "Karan Gill", "Manav Saxena"],
    bowlers: [5, 7, 8, 9, 10],
    keeper: 3,
  },
];

/** Small seeded PRNG (mulberry32): the same seed always gives the same match. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Outcome =
  | { kind: "runs"; runs: number }
  | { kind: "extra"; type: ExtraType; extras: number; runsBat: number }
  | { kind: "wicket"; how: WicketKind };

// Weights per delivery; the death overs (16-20) swing harder.
const NORMAL: [number, Outcome][] = [
  [34, { kind: "runs", runs: 0 }], [32, { kind: "runs", runs: 1 }], [9, { kind: "runs", runs: 2 }],
  [1, { kind: "runs", runs: 3 }], [10, { kind: "runs", runs: 4 }], [4, { kind: "runs", runs: 6 }],
  [3, { kind: "extra", type: "wd", extras: 1, runsBat: 0 }], [1, { kind: "extra", type: "nb", extras: 1, runsBat: 1 }],
  [1, { kind: "extra", type: "lb", extras: 1, runsBat: 0 }],
  [2, { kind: "wicket", how: "caught" }], [1.4, { kind: "wicket", how: "bowled" }],
  [0.8, { kind: "wicket", how: "lbw" }], [0.3, { kind: "wicket", how: "stumped" }],
];
const DEATH: [number, Outcome][] = NORMAL.map(([w, o]) => {
  if (o.kind === "runs" && o.runs >= 4) return [w * 1.6, o];
  if (o.kind === "wicket") return [w * 1.4, o];
  if (o.kind === "runs" && o.runs === 0) return [w * 0.8, o];
  return [w, o];
});

function pick(rand: () => number, table: [number, Outcome][]): Outcome {
  const total = table.reduce((s, [w]) => s + w, 0);
  let r = rand() * total;
  for (const [w, o] of table) {
    r -= w;
    if (r < 0) return o;
  }
  return table[0][1];
}

export interface MatchScript {
  teams: [string, string];
  deliveries: Delivery[];
  result: string;
}

/** Plays a full scripted T20 from a seed. The demo match bowls these deliveries in order, then loops. */
export function generateMatch(seed: number, teams: [Team, Team] = TEAMS): MatchScript {
  const rand = mulberry32(seed);
  const names: [string, string] = [teams[0].name, teams[1].name];
  const card: Scorecard = createScorecard(names);
  const deliveries: Delivery[] = [];

  for (const innings of [1, 2] as const) {
    const batting = teams[innings - 1];
    const bowling = teams[2 - innings];
    let next = 2;
    let striker = batting.players[0];
    let nonStriker = batting.players[1];

    while (!card.innings[innings - 1]?.complete) {
      const legalSoFar = card.innings[innings - 1]?.legalBalls ?? 0;
      const over = Math.floor(legalSoFar / 6);
      const bowler = bowling.players[bowling.bowlers[over % bowling.bowlers.length]];
      const outcome = pick(rand, over >= 15 ? DEATH : NORMAL);

      const d: Delivery = {
        innings, batter: striker, nonStriker, bowler,
        runsBat: 0, extras: 0, extraType: null, wicketKind: null, playerOut: null, fielder: null,
      };
      if (outcome.kind === "runs") d.runsBat = outcome.runs;
      else if (outcome.kind === "extra") {
        d.extraType = outcome.type;
        d.extras = outcome.extras;
        d.runsBat = outcome.runsBat;
      } else {
        d.wicketKind = outcome.how;
        d.playerOut = striker;
        if (outcome.how === "stumped") d.fielder = bowling.players[bowling.keeper];
        if (outcome.how === "caught") {
          const fielders = bowling.players.filter((p) => p !== bowler);
          d.fielder = rand() < 0.1 ? bowler : fielders[Math.floor(rand() * fielders.length)];
        }
      }
      if (!isLegal(d) && d.wicketKind) throw new Error("unreachable: wicket on an illegal ball");

      applyDelivery(card, d);
      deliveries.push(d);

      const inn = card.innings[innings - 1];
      if (inn.complete) break;
      striker = inn.striker ?? batting.players[next++];
      nonStriker = inn.nonStriker ?? batting.players[next++];
    }
  }
  return { teams: names, deliveries, result: card.result! };
}

/** Seed picked for a close finish (see tests/script.test.ts). Changing it changes the whole demo match. */
export const DEMO_SEED = 2096;
