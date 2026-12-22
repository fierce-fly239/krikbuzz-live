import { describe, expect, it } from "vitest";
import { DEMO_SEED, generateMatch } from "../src/server/cricket/script.js";
import { buildScorecard, MAX_LEGAL_BALLS } from "../src/shared/cricket.js";

describe("scripted demo match", () => {
  const match = generateMatch(DEMO_SEED);
  const card = buildScorecard(match.teams, match.deliveries);

  it("is the same match every time for the same seed", () => {
    expect(generateMatch(DEMO_SEED)).toEqual(match);
    expect(generateMatch(DEMO_SEED + 1).deliveries).not.toEqual(match.deliveries);
  });

  it("plays two complete innings that replay to the scripted result", () => {
    expect(card.innings).toHaveLength(2);
    expect(card.innings.every((i) => i.complete)).toBe(true);
    expect(card.result).toBe(match.result);
    for (const inn of card.innings) expect(inn.legalBalls).toBeLessThanOrEqual(MAX_LEGAL_BALLS);
  });

  it("never lets a bowler bowl more than 4 overs or two overs in a row", () => {
    for (const innings of [1, 2]) {
      const byOver = new Map<number, string>();
      let legal = 0;
      for (const d of match.deliveries.filter((d) => d.innings === innings)) {
        byOver.set(Math.floor(legal / 6), d.bowler);
        if (d.extraType !== "wd" && d.extraType !== "nb") legal++;
      }
      const overs = [...byOver.values()];
      overs.forEach((b, i) => i > 0 && expect(b).not.toBe(overs[i - 1]));
      for (const b of new Set(overs)) expect(overs.filter((x) => x === b).length).toBeLessThanOrEqual(4);
    }
  });

  it("ends in a close finish (the reason this seed was chosen)", () => {
    expect(match.result).toBe("Mumbai Monsoons won by 2 wickets");
  });
});
