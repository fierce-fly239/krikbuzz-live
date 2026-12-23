import { expect, it } from "vitest";
import { createRateLimiter } from "../src/server/rateLimit";

it("allows 5 in any 10 s window per user, then opens up as old hits expire", () => {
  let t = 0;
  const hit = createRateLimiter(5, 10_000, () => t);
  for (let i = 0; i < 5; i++) {
    expect(hit("a")).toBe(0);
    t += 1000;
  }
  expect(hit("a")).toBe(5000); // first hit was at 0, now is 5000
  expect(hit("b")).toBe(0); // other users are not affected
  t = 10_000;
  expect(hit("a")).toBe(0);
  expect(hit("a")).toBe(1000); // sliding: the hit at 1000 is still inside the window
});
