import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp, startApi } from "./helpers";

describe.skipIf(!dbUp)("chat API", () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => void (api = await startApi()));
  afterAll(() => api?.stop());

  const say = (token: string | undefined, text: unknown) => api.call("POST", "/chat", token, { text });

  it("sends a message to every connected fan and stores it", async () => {
    const [a, b] = [await api.socket(), await api.socket()];
    const fan = await api.user();
    expect((await say(fan.token, "  What a shot!  ")).status).toBe(201);
    for (const s of [a, b]) {
      const [m] = await s.waitFor("chat");
      expect(m).toMatchObject({ text: "What a shot!", user: { id: fan.id, name: "Test Fan" } });
    }
    const { messages } = (await api.call("GET", "/chat")).body;
    expect(messages.at(-1).text).toBe("What a shot!");
  });

  it("answers 401 without a login and 400 for empty or oversized text", async () => {
    const fan = await api.user();
    expect((await say(undefined, "hi")).status).toBe(401);
    for (const text of ["", "   ", "x".repeat(281), 5]) expect((await say(fan.token, text)).status).toBe(400);
  });

  it("answers 422 for abuse, and nobody sees the message", async () => {
    const s = await api.socket();
    const fan = await api.user();
    expect((await say(fan.token, "you f*cking idiot")).status).toBe(422);
    await say(fan.token, "sorry");
    expect((await s.waitFor("chat")).map((m) => m.text)).toEqual(["sorry"]);
    const { messages } = (await api.call("GET", "/chat")).body;
    expect(messages.some((m: { text: string }) => m.text.includes("idiot"))).toBe(false);
  });

  it("answers 429 from the 6th message in 10 s, also when all are sent at once", async () => {
    const [fan, other] = [await api.user(), await api.user()];
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => say(fan.token, `msg ${i}`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    const limited = results.filter((r) => r.status === 429);
    expect(limited).toHaveLength(3);
    expect(Number(limited[0].headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await say(other.token, "still here")).status).toBe(201);
  });
});
