import { applyDelivery, createScorecard, positionOf } from "../src/shared/cricket";
import type { BallMessage } from "../src/shared/messages";
import { DEMO_SEED, generateMatch } from "../src/server/cricket/script";

export const script = generateMatch(DEMO_SEED);

/** The demo match as stored balls, up to and including ball `count`. */
export function demoBalls(count = script.deliveries.length): BallMessage[] {
  const card = createScorecard(script.teams);
  return script.deliveries.slice(0, count).map((d, i) => {
    const pos = positionOf(card, d);
    applyDelivery(card, d);
    const inn = card.innings[d.innings - 1];
    return {
      ...d, ...pos, type: "ball", seq: i + 1, matchId: "demo", loop: 1, commentary: null, at: "",
      score: { runs: inn.runs, wickets: inn.wickets, legalBalls: inn.legalBalls },
    };
  });
}
