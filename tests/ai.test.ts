import { describe, expect, it } from "vitest";
import { isFaithful, lineKey } from "../src/server/ai/commentary";
import { inningsFacts } from "../src/server/ai/facts";
import { isGrounded, numbersIn } from "../src/server/ai/grounding";
import { createLlm, ProviderError, type Provider } from "../src/server/ai/llm";
import { parseStory, plainStory } from "../src/server/ai/summary";
import { buildScorecard } from "../src/shared/cricket";
import { demoBalls, script } from "./demoBalls";

const task = { system: "", prompt: "", maxTokens: 10, timeoutMs: 50 };
const provider = (name: string, generate: Provider["generate"]): Provider & { calls: number } => {
  const p = { name, calls: 0, generate: (t: typeof task, s: AbortSignal) => (p.calls++, generate(t, s)) };
  return p;
};

describe("AI providers", () => {
  it("uses the backup when the first fails, and lets the first rest for as long as it asked", async () => {
    let clock = 0;
    const a = provider("a", async () => { throw new ProviderError("429", 60_000); });
    const b = provider("b", async () => " hello ");
    const llm = createLlm([a, b], () => clock);
    expect(await llm.generate(task)).toEqual({ text: "hello", provider: "b" });
    await llm.generate(task);
    expect(a.calls).toBe(1);
    clock = 60_000;
    await llm.generate(task);
    expect(a.calls).toBe(2);
  });

  it("gives null when all are down, slow or missing", async () => {
    const slow = provider("slow", (_t, signal) => new Promise((_ok, fail) => signal.addEventListener("abort", () => fail(signal.reason))));
    expect(await createLlm([slow]).generate(task)).toBeNull();
    expect(await createLlm([]).generate(task)).toBeNull();
  });

  it("keeps background trouble away from fans' questions", async () => {
    const p = provider("p", async (t) => { if (t.background) throw new Error("quota"); return "ok"; });
    const llm = createLlm([p]);
    expect(await llm.generate({ ...task, background: true })).toBeNull();
    expect(await llm.generate(task)).toMatchObject({ text: "ok" });
  });
});

describe("numbers", () => {
  it("reads digits, decimals and words", () => {
    expect(numbersIn("45/2 in 12.4 overs, twenty more. No one hit a six.")).toEqual([45, 2, 12.4, 20]);
  });
  it("doesn't end a sentence at a decimal point", () => {
    expect(isGrounded("The rate is 8.50.", ["Run rate 8.50"], [])).toBe(true);
  });
});

describe("commentary check", () => {
  const balls = demoBalls();
  const four = balls.find((b) => b.runsBat === 4)!;
  const single = balls.find((b) => b.runsBat === 1 && !b.extraType)!;
  const dot = balls.find((b) => b.runsBat === 0 && !b.extraType && !b.wicketKind)!;
  const out = balls.find((b) => b.wicketKind === "bowled")!;

  it("accepts lines that stick to the ball", () => {
    expect(isFaithful(`${four.batter} finds the boundary for four off ${four.bowler}!`, four)).toBe(true);
    expect(isFaithful(`${out.bowler} strikes, and ${out.playerOut} is bowled!`, out)).toBe(true);
    expect(isFaithful(`Just a single for ${single.batter}, and it's ${single.score.runs}/${single.score.wickets}.`, single)).toBe(true);
  });

  it.each([
    ["the wrong boundary", (b = four) => [`${b.batter} smashes a six!`, b] as const],
    ["a boundary that wasn't", () => [`${single.batter} finds the boundary!`, single] as const],
    ["a wicket that wasn't", () => [`${single.batter} is caught!`, single] as const],
    ["a wicket left out", () => [`${out.bowler} keeps it tight.`, out] as const],
    ["a shot the data doesn't have", () => [`${four.batter} drives through the covers for four!`, four] as const],
    ["a real player at the start", () => [`Dhoni takes ${single.bowler} for a single.`, single] as const],
    ["a dot ball told like a wicket", () => [`${dot.bowler} traps ${dot.batter}!`, dot] as const],
    ["a shot for a single", () => [`${single.batter} nudges ${single.bowler} for a single.`, single] as const],
    ["a made-up milestone", () => [`${four.batter} brings up his 50 with a four!`, four] as const],
    ["another player", () => [`Lovely four, says Sachin Tendulkar!`, four] as const],
  ])("rejects %s", (_what, make) => {
    const [line, ball] = make();
    expect(isFaithful(line, ball)).toBe(false);
  });

  it("every ball of the match gets its own cached line", () => {
    expect(new Set(balls.map(lineKey)).size).toBe(balls.length);
  });
});

describe("innings summary", () => {
  const balls = demoBalls();
  const card = buildScorecard(script.teams, balls);

  it("reads a summary and three highlights, and nothing else", () => {
    expect(parseStory("A good innings.\n- one\n- two\n* three")).toEqual({ text: "A good innings.", highlights: ["one", "two", "three"] });
    expect(parseStory("Text\n- one\n- two")).toBeNull();
    expect(parseStory("")).toBeNull();
  });

  it("has a plain version that passes the same check as the AI's", () => {
    for (const inn of card.innings) {
      const { text, highlights } = plainStory(card, inn, balls);
      expect(highlights).toHaveLength(3);
      const facts = [...inningsFacts(inn, balls), `${card.target} ${card.result}`];
      const players = [...inn.batters, ...inn.bowlers].map((p) => p.name);
      expect(isGrounded(text, facts, players)).toBe(true);
    }
  });
});
