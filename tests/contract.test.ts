// The contest's required contract, checked against a running server:
//   npm run test:contract                                  (http://localhost:3000)
//   CONTRACT_URL=https://krikbuzz-live-woiv.onrender.com npm run test:contract
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { openOver } from "../src/shared/predictions";
import type { BallMessage } from "../src/shared/messages";

const BASE = process.env.CONTRACT_URL;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const post = (path: string, body?: unknown, token?: string) => call("POST", path, body, token);
const get = (path: string) => call("GET", path);
const login = async (email: string, password: string) => (await post("/auth/login", { email, password })).body.token as string;

/** Collects `count` balls from the WebSocket. */
function listen(since: number, count: number): Promise<BallMessage[]> {
  return new Promise((done, fail) => {
    const balls: BallMessage[] = [];
    const ws = new WebSocket(`${BASE!.replace("http", "ws")}/ws?matchId=demo&since=${since}`);
    ws.on("error", fail);
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "ball" && balls.push(message) === count) {
        ws.close();
        done(balls);
      }
    });
  });
}

describe.skipIf(!BASE)(`contract at ${BASE}`, { timeout: 40_000 }, () => {
  let fan: string;
  let admin: string;
  beforeAll(async () => {
    fan = await login("fan@krikbuzz.demo", process.env.FAN_PASSWORD ?? "fan-demo-123");
    admin = await login("admin@krikbuzz.demo", process.env.ADMIN_PASSWORD ?? "admin-demo-123");
    // A server started a moment ago has hardly bowled yet.
    if ((await get("/matches/demo")).body.match.lastSeq < 12) await post("/matches/demo/simulate", { balls: 12 }, admin);
  });

  it("GET /api/health", async () => {
    expect(await get("/health")).toEqual({ status: 200, body: { status: "ok" } });
  });

  it("signs up, logs in, and refuses bad input", async () => {
    const account = { email: `contract-${randomUUID()}@test.local`, password: "contract-test-1" };
    const signup = await post("/auth/signup", { ...account, name: "Contract Test" });
    expect(signup.status).toBe(201);
    expect(signup.body).toEqual({ token: expect.any(String), user: { id: expect.any(Number), email: account.email, name: "Contract Test", role: "fan" } });
    const again = await post("/auth/login", account);
    expect(again).toEqual({ status: 200, body: { token: expect.any(String), user: signup.body.user } });

    expect((await post("/auth/signup", { ...account, name: "Twice" })).status).toBe(409);
    expect((await post("/auth/signup", { email: "nope", password: "x", name: "" })).status).toBe(400);
    expect((await post("/auth/login", { ...account, password: "wrong-password" })).status).toBe(401);
  });

  it("GET /api/matches lists the demo match", async () => {
    const { matches } = (await get("/matches")).body;
    expect(matches).toContainEqual(expect.objectContaining({ id: "demo", status: "live", lastSeq: expect.any(Number) }));
  });

  it("GET /api/matches/:id/balls?since= returns every ball after seq, in order", async () => {
    const { lastSeq } = (await get("/matches/demo")).body.match;
    const { balls } = (await get(`/matches/demo/balls?since=${lastSeq - 10}`)).body;
    expect(balls.length).toBeGreaterThanOrEqual(10);
    balls.forEach((b: BallMessage, i: number) => expect(b).toMatchObject({ type: "ball", seq: lastSeq - 9 + i }));
    expect((await get("/matches/demo/balls?since=abc")).status).toBe(400);
    expect((await get("/matches/nope/balls?since=0")).status).toBe(404);
  });

  it("the WebSocket replays missed balls in order, then goes on live", async () => {
    const { lastSeq } = (await get("/matches/demo")).body.match;
    const balls = await listen(lastSeq - 5, 7); // at least one of the seven is live
    expect(balls.map((b) => b.seq)).toEqual(Array.from({ length: 7 }, (_, i) => lastSeq - 4 + i));
    expect(balls.every((b) => b.type === "ball")).toBe(true);
  });

  it("takes one prediction for the next over and refuses the rest", async () => {
    expect((await post("/matches/demo/predictions", { innings: 1, over: 1, bucket: "0-5" })).status).toBe(401);
    expect((await post("/matches/demo/predictions", { innings: 1, over: 1, bucket: "7" }, fan)).status).toBe(400);

    // Another try if the over starts between reading the ball and predicting.
    for (let tries = 0; tries < 3; tries++) {
      const { balls, scorecard } = (await get("/matches/demo")).body;
      const { innings, over } = openOver(balls.at(-1), scorecard.innings[0].runs);
      const pick = { innings, over, bucket: "6-10" };
      const results = await Promise.all([1, 2, 3].map(() => post("/matches/demo/predictions", pick, fan)));
      const codes = results.map((r) => r.status).sort();
      if (codes[0] === 409 && !/already/.test(results[0].body.error)) continue;
      expect(codes[0] === 409 || codes.join() === "201,409,409").toBe(true); // all 409: this fan had already picked
      return;
    }
    throw new Error("Never caught an open over");
  });

  it("GET /api/matches/:id/leaderboard", async () => {
    const { status, body } = await get("/matches/demo/leaderboard");
    expect(status).toBe(200);
    expect(body.leaderboard).toEqual(expect.any(Array));
  });

  it("chat needs a login, blocks abuse with 422 and slows a fan down with 429", async () => {
    expect((await post("/matches/demo/chat", { text: "hi" })).status).toBe(401);
    expect((await post("/matches/demo/chat", { text: "" }, fan)).status).toBe(400);
    expect((await post("/matches/demo/chat", { text: "you are a f*cking idiot" }, fan)).status).toBe(422);
    const codes = await Promise.all(Array.from({ length: 6 }, () => post("/matches/demo/chat", { text: "shut up you bastard" }, fan).then((r) => r.status)));
    expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(2);
  });

  it("answers from the match data and refuses what it can't know", async () => {
    const top = (await post("/matches/demo/ask", { question: "who is the top scorer?" })).body.answer;
    expect(top).toMatch(/top scorer|no runs|no balls/i);
    const refusal = (await post("/matches/demo/ask", { question: "What is Sachin Tendulkar's highest score?" })).body.answer;
    expect(refusal).toMatch(/can't (answer|work)/i); // the second one when no AI key is set
    expect((await post("/matches/demo/ask", { question: "" })).status).toBe(400);
  });

  it("only an admin can simulate", async () => {
    expect((await post("/matches/demo/simulate")).status).toBe(401);
    expect((await post("/matches/demo/simulate", {}, fan)).status).toBe(403);
    const { status, body } = await post("/matches/demo/simulate", {}, admin);
    expect(status).toBe(200);
    expect(body.balls).toHaveLength(1);
  });
});
