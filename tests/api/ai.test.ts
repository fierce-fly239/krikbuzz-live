import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commentate } from "../../src/server/ai/commentary";
import { REFUSAL } from "../../src/server/ai/ask";
import { llm } from "../../src/server/ai/llm";
import { dbUp, startApi } from "./helpers";

describe.skipIf(!dbUp)("AI API", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterEach(() => void vi.restoreAllMocks());
  afterAll(() => api?.stop());

  const model = (text: string | null) => vi.spyOn(llm, "generate").mockResolvedValue(text === null ? null : { text, provider: "fake" });
  const ask = async (question: unknown) => api.call("POST", "/ask", undefined, { question });

  it("answers from the stored balls without calling the model", async () => {
    await api.bowl(4);
    await api.bowl("wd");
    const spy = model("nonsense");
    const res = await ask("What is the score?");
    expect(res).toMatchObject({ status: 200, body: { answer: "A 5/0 in 0.1 overs." } });
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses what the data can't answer, even if the model makes something up", async () => {
    model("CANNOT_ANSWER");
    expect((await ask("Who won the toss?")).body.answer).toBe(REFUSAL);
    model("It was bowled at 145 kph.");
    expect((await ask("How fast was that ball?")).body.answer).toBe(REFUSAL);
  });

  it("still answers politely when the AI is down", async () => {
    model(null);
    const res = await ask("Is this a good pitch?");
    expect(res.status).toBe(200);
    expect(res.body.answer).toMatch(/can't/);
  });

  it("answers 400 for a missing, empty or oversized question", async () => {
    for (const q of [undefined, "", "  ", "x".repeat(201), 7]) expect((await ask(q)).status).toBe(400);
  });

  it("blocks chat the word list misses, and lets chat through when the AI is down", async () => {
    const fan = await api.user();
    const say = (text: string) => api.call("POST", "/chat", fan.token, { text });
    model("BLOCK");
    expect((await say("people from your city are all thieves")).status).toBe(422);
    model("ALLOW");
    expect((await say("what a shot")).status).toBe(201);
    model(null);
    expect((await say("great over")).status).toBe(201);
    expect((await say("you bastard")).status).toBe(422);
  });

  it("stores a line for each ball, and replaces an unfaithful one with the plain line", async () => {
    model("A huge six into the crowd!");
    const { message } = await api.bowl(1);
    const line = await commentate(message);
    expect(line).toEqual({ type: "commentary", seq: message.seq, matchId: api.matchId, text: "z to x, 1 run." });
    const { balls } = (await api.call("GET", `/balls?since=${message.seq - 1}`)).body;
    expect(balls[0].commentary).toBe(line.text);
  });

  it("has no summary until an innings is finished", async () => {
    expect(await api.call("GET", "/summary")).toMatchObject({ status: 200, body: { summary: null } });
  });
});
