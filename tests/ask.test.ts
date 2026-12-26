import { describe, expect, it } from "vitest";
import { answerFromData, checkReply, REFUSAL } from "../src/server/ai/ask";
import { matchFacts } from "../src/server/ai/facts";
import { buildScorecard } from "../src/shared/cricket";
import { demoBalls, script } from "./demoBalls";

const m = matchFacts(script.teams, demoBalls(200)); // part-way through the chase
const [first, second] = m.card.innings;
const best = [...first.batters, ...second.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
const say = (q: string) => answerFromData(q, m);

describe("questions answered straight from the data", () => {
  it.each(["who is the top scorer?", "Who's the highest scorer in this match", "Who has scored the most runs so far?", "top scorer"])("%s", (q) => {
    expect(say(q)).toContain(`${best.name}: ${best.runs} run`);
  });

  it.each(["who took the most wickets?", "Which bowler has the best figures?", "best bowling figures"])("%s", (q) => {
    const top = [...first.bowlers, ...second.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    expect(say(q)).toContain(top.name);
  });

  it("keeps to the team or innings that was named", () => {
    const top1 = [...first.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    expect(say("top scorer for Bengaluru Blazers")).toContain(top1.name);
    expect(say("who was the top scorer in the first innings?")).toContain(top1.name);
    expect(say("best bowler for Bengaluru?")).toContain([...second.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0].name);
    expect(say("best figures for Bengaluru?")).toBe(say("best bowler for Bengaluru?"));
    expect(say("What is the Bengaluru score?")).toContain(`${first.runs}/${first.wickets}`);
  });

  it("answers score, target, rates, wickets, extras, sixes and the last over", () => {
    expect(say("What's the score?")).toContain(`${second.runs}/${second.wickets}`);
    expect(say("what is the target?")).toContain(String(m.card.target));
    expect(say("How many runs are needed to win?")).toContain(String(m.card.target! - second.runs));
    expect(say("required run rate?")).toMatch(/\d+\.\d\d/);
    expect(say("how many wickets have fallen?")).toContain(`${second.wickets} wicket`);
    expect(say("how many sixes in this match?")).toContain(`${[...first.batters, ...second.batters].reduce((n, b) => n + b.sixes, 0)} six`);
    expect(say("Which over was the most expensive?")).toMatch(/^The most expensive over in this match was over \d+ of innings [12]: \d+ runs off /);
    expect(say("who is winning?")).toContain("no result yet");
    expect(say("What happened in the last over?")).toMatch(/^Over \d+ by .+ went for \d+ run/);
    expect(say("what happened on the last ball?")).toContain(m.balls.at(-1)!.batter);
  });

  it("counts wides, no-balls and dot balls", () => {
    const count = (keep: (b: (typeof m.balls)[number]) => boolean) => m.balls.filter(keep).length;
    expect(say("How many wides were bowled?")).toMatch(new RegExp(`^${count((b) => b.extraType === "wd")} wides? in this match`));
    expect(say("how many no-balls so far?")).toMatch(new RegExp(`^${count((b) => b.extraType === "nb")} no-balls? in this match`));
    expect(say("How many dot balls so far?")).toMatch(new RegExp(`^${count((b) => b.runsBat === 0 && b.extras === 0)} dot balls? in this match`));
  });

  it("names every batter level on the most sixes or fours", () => {
    const all = [...first.batters, ...second.batters];
    for (const [q, key] of [["Who has hit the most sixes?", "sixes"], ["who hit the most fours", "fours"]] as const) {
      const most = Math.max(...all.map((b) => b[key]));
      for (const b of all) expect(say(q)!.includes(b.name)).toBe(b[key] === most);
    }
  });

  it("answers about one player", () => {
    const b = first.batters[0];
    expect(say(`How many runs did ${b.name} score?`)).toContain(`${b.runs} run`);
    expect(say(`how is ${b.name.split(" ")[0]} doing?`)).toContain(b.name);
    const w = first.bowlers[0];
    expect(say(`how many wickets has ${w.name} taken`)).toContain(`${w.wickets} wicket`);
  });

  it("names the winner once the match is over", () => {
    const done = matchFacts(script.teams, demoBalls());
    expect(answerFromData("who won?", done)).toContain(script.result);
  });

  // These look like easy ones, but the data doesn't have the answer.
  it.each([
    "who is the top scorer in IPL history?", "who will win?", "who is the second highest scorer?", "what was the score yesterday?",
    "what is the weather?", "how many runs did Virat Kohli score?", "who is not batting?", "how many sixes did Kohli hit",
    "how fast was the last ball?", "average score at this ground?", "who won the toss?", "",
  ])("leaves %j to the model, which has to refuse", (q) => {
    expect(say(q)).toBeNull();
  });

  it("does not crash before the first ball", () => {
    expect(answerFromData("score?", matchFacts(script.teams, []))).toBeNull();
  });
});

describe("checking the model's reply", () => {
  const [a, b] = [...first.batters].sort((x, y) => y.runs - x.runs);

  it("accepts an answer that matches the fact sheet", () => {
    expect(checkReply(`${a.name} scored ${a.runs} runs off ${a.balls} balls.`, m)).toContain(a.name);
    expect(checkReply(`The target is ${m.card.target}.`, m)).not.toBe(REFUSAL);
  });

  it.each([
    ["a made-up number", `${a.name} scored 999 runs.`],
    ["a number in words", `${a.name} hit ninety runs.`],
    ["another player's number", `${b.name} scored ${a.runs} runs.`],
    ["a real cricketer", "The best batter is Virat Kohli."],
    ["the model giving up", "CANNOT_ANSWER"],
    ["the model giving up politely", "Sorry, CANNOT_ANSWER."],
    ["abuse", "You are a bastard."],
  ])("refuses %s", (_what, reply) => {
    expect(checkReply(reply, m)).toBe(REFUSAL);
  });
});

it("every fact line agrees with the scorecard", () => {
  const card = buildScorecard(script.teams, script.deliveries.slice(0, 200));
  for (const inn of card.innings) for (const p of inn.batters) expect(m.lines.join("\n")).toContain(`${p.name}: ${p.runs} run`);
});
