import { describe, expect, it } from "vitest";
import {
  applyDelivery, buildScorecard, createScorecard, formatOvers, positionOf, requiredRate, runRate,
  type Delivery,
} from "../src/shared/cricket.js";

const TEAMS: [string, string] = ["A", "B"];

function ball(over: Partial<Delivery> = {}): Delivery {
  return {
    innings: 1, batter: "a1", nonStriker: "a2", bowler: "b1",
    runsBat: 0, extras: 0, extraType: null, wicketKind: null, playerOut: null, fielder: null, ...over,
  };
}

describe("overs and run rate", () => {
  it("formats legal balls as overs", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(117)).toBe("19.3");
  });

  it("gives runs per over to 2 decimals and 0 before any legal ball", () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(10, 6)).toBe(10);
    expect(runRate(34, 21)).toBe(9.71);
  });
});

describe("applyDelivery", () => {
  it("does not count wides and no-balls as balls, but adds their runs", () => {
    const card = buildScorecard(TEAMS, [
      ball({ runsBat: 1 }),
      ball({ extraType: "wd", extras: 1, batter: "a2", nonStriker: "a1" }),
      ball({ extraType: "nb", extras: 1, runsBat: 4, batter: "a2", nonStriker: "a1" }),
    ]);
    const inn = card.innings[0];
    expect(inn.legalBalls).toBe(1);
    expect(inn.runs).toBe(7);
    expect(inn.extras).toBe(2);
    expect(formatOvers(inn.legalBalls)).toBe("0.1");
  });

  it("counts a no-ball as faced by the batter but not a wide", () => {
    const card = buildScorecard(TEAMS, [
      ball({ extraType: "wd", extras: 1 }),
      ball({ extraType: "nb", extras: 1, runsBat: 2 }),
    ]);
    expect(card.innings[0].batters[0]).toMatchObject({ name: "a1", runs: 2, balls: 1 });
  });

  it("charges wides and no-balls to the bowler but not leg byes", () => {
    const card = buildScorecard(TEAMS, [
      ball({ extraType: "wd", extras: 1 }),
      ball({ extraType: "lb", extras: 1 }),
      ball({ runsBat: 4, batter: "a2", nonStriker: "a1" }),
    ]);
    expect(card.innings[0].bowlers[0]).toMatchObject({ name: "b1", runs: 5, legalBalls: 2 });
    applyDelivery(card, ball({ bowler: "b2" }));
    expect(card.innings[0].bowler).toBe("b2");
    expect(card.innings[0].runs).toBe(6);
  });

  it("swaps strike on odd runs and at the end of the over", () => {
    const card = createScorecard(TEAMS);
    applyDelivery(card, ball({ runsBat: 1 }));
    expect(card.innings[0].striker).toBe("a2");
    for (let i = 0; i < 5; i++) applyDelivery(card, ball({ batter: "a2", nonStriker: "a1" }));
    // over done: a1 now faces
    expect(card.innings[0].striker).toBe("a1");
  });

  it("puts the over and ball number on each delivery, wides keeping the count", () => {
    const card = createScorecard(TEAMS);
    expect(positionOf(card, ball())).toEqual({ over: 1, ball: 1 });
    for (let i = 0; i < 6; i++) applyDelivery(card, ball());
    expect(positionOf(card, ball({ extraType: "wd", extras: 1 }))).toEqual({ over: 2, ball: 0 });
    applyDelivery(card, ball({ extraType: "wd", extras: 1 }));
    expect(positionOf(card, ball())).toEqual({ over: 2, ball: 1 });
  });

  it("records the wicket for the bowler and leaves the slot empty for the new batter", () => {
    const card = buildScorecard(TEAMS, [ball({ wicketKind: "caught", playerOut: "a1", fielder: "b5" })]);
    const inn = card.innings[0];
    expect(inn.wickets).toBe(1);
    expect(inn.bowlers[0].wickets).toBe(1);
    expect(inn.batters[0].out).toBe("c b5 b b1");
    expect(inn.striker).toBeNull();
    expect(inn.nonStriker).toBe("a2");
  });

  it("ends innings 1 after 20 overs and sets the target", () => {
    const card = createScorecard(TEAMS);
    for (let i = 0; i < 120; i++) applyDelivery(card, ball({ runsBat: 1 }));
    expect(card.innings[0].complete).toBe(true);
    expect(card.target).toBe(121);
    expect(() => applyDelivery(card, ball({ runsBat: 1 }))).toThrow();
  });

  it("ends the chase as soon as the target is passed, with a wickets margin", () => {
    const card = createScorecard(TEAMS);
    for (let i = 0; i < 10; i++) applyDelivery(card, ball({ wicketKind: "bowled", playerOut: "a1" }));
    expect(card.target).toBe(1);
    applyDelivery(card, ball({ innings: 2, wicketKind: "lbw", playerOut: "a1" }));
    applyDelivery(card, ball({ innings: 2, runsBat: 4 }));
    expect(card.result).toBe("B won by 9 wickets");
    expect(requiredRate(card)).toBeNull();
  });

  it("gives a runs margin, a tie, and the required rate during a chase", () => {
    const card = createScorecard(TEAMS);
    for (let i = 0; i < 120; i++) applyDelivery(card, ball({ runsBat: i < 10 ? 1 : 0 }));
    expect(card.target).toBe(11);
    applyDelivery(card, ball({ innings: 2, runsBat: 4 }));
    expect(requiredRate(card)).toBe(round2((7 * 6) / 119));
    const tie = structuredClone(card);
    for (let i = 0; i < 119; i++) applyDelivery(card, ball({ innings: 2 }));
    expect(card.result).toBe("A won by 6 runs");
    applyDelivery(tie, ball({ innings: 2, runsBat: 6 }));
    for (let i = 0; i < 118; i++) applyDelivery(tie, ball({ innings: 2 }));
    expect(tie.result).toBe("Match tied");
  });
});

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
