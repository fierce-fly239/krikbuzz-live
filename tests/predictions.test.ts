import { describe, expect, it } from "vitest";
import { bucketOf, openOver, pointsFor, type LastBall } from "../src/shared/predictions";

const after = (innings: 1 | 2, over: number, legalBalls: number, runs = 50, wickets = 2): LastBall => ({
  loop: 3, innings, over, score: { runs, wickets, legalBalls },
});

describe("points", () => {
  it("puts runs in the right bucket at every edge", () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketOf)).toEqual(["0-5", "0-5", "6-10", "6-10", "11+", "11+"]);
  });

  it("gives 10 for the right bucket, 3 for the one next to it, 0 for the far one", () => {
    expect(pointsFor("6-10", 8)).toBe(10);
    expect(pointsFor("0-5", 8)).toBe(3);
    expect(pointsFor("11+", 8)).toBe(3);
    expect(pointsFor("0-5", 14)).toBe(0);
    expect(pointsFor("11+", 2)).toBe(0);
  });
});

describe("open over", () => {
  it("starts with over 1 of innings 1", () => {
    expect(openOver(null, 0)).toEqual({ loop: 1, innings: 1, over: 1 });
  });

  it("locks an over at its first ball, even when that ball is a wide", () => {
    expect(openOver(after(1, 6, 36), 50).over).toBe(7); // over 6 done, 7 not started
    expect(openOver(after(1, 7, 36), 50).over).toBe(8); // over 7 began with a wide: still 36 legal balls
  });

  it("moves to the chase during the last over, or as soon as a side is all out", () => {
    expect(openOver(after(1, 20, 115), 150)).toEqual({ loop: 3, innings: 2, over: 1 });
    expect(openOver(after(1, 14, 80, 90, 10), 90)).toEqual({ loop: 3, innings: 2, over: 1 });
  });

  it("moves to the next match once the chase is won, and not on a tied score", () => {
    expect(openOver(after(2, 15, 87, 151), 150)).toEqual({ loop: 4, innings: 1, over: 1 });
    expect(openOver(after(2, 15, 87, 150), 150)).toEqual({ loop: 3, innings: 2, over: 16 });
  });
});
