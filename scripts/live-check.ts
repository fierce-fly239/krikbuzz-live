// Two checks against a running server, about a minute in all:
//   npm run live-check                          (the live link)
//   npm run live-check http://localhost:3000
// 1. 50 fans watch for 45 s: every ball must reach every fan within 1 s.
// 2. Meanwhile 10 more fans drop off at random and come back with their last seq: no ball missed, doubled or out of order.
import { WebSocket } from "ws";

const base = process.argv[2] ?? "https://krikbuzz-live-woiv.onrender.com";
const FANS = 50;
const DROPPERS = 10;
const WATCH_MS = 45_000;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const { match } = await (await fetch(`${base}/api/matches/demo`)).json();

interface Fan { ws: WebSocket; seqs: number[]; arrivals: Map<number, number> }

/** Resolves once the server says the replay is done. */
function join(since: number, fan: Omit<Fan, "ws"> = { seqs: [], arrivals: new Map() }): Promise<Fan> {
  return new Promise((done, fail) => {
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws?matchId=demo&since=${since}`);
    let live = false;
    ws.on("error", fail);
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === "ball") {
        fan.seqs.push(m.seq);
        if (live) {
          fan.arrivals.set(m.seq, Date.now());
          bowledAt.set(m.seq, Date.parse(m.at));
        }
      } else if (m.type === "synced") {
        live = true;
        done({ ...fan, ws });
      }
    });
  });
}
const bowledAt = new Map<number, number>();

const fans = await Promise.all(Array.from({ length: FANS }, () => join(match.lastSeq)));
const start = Math.max(...fans.map((f) => f.seqs.at(-1) ?? match.lastSeq));
console.log(`${base}\n${fans.length} fans connected, watching for ${WATCH_MS / 1000} s from ball ${start + 1}`);

let drops = 0;
async function dropper(i: number): Promise<number[]> {
  let fan = await join(match.lastSeq);
  const end = Date.now() + WATCH_MS - 5000;
  for (let round = 0; Date.now() < end; round++) {
    await sleep(2000 + ((i * 700 + round * 900) % 4000));
    fan.ws.terminate(); // like a phone losing its network: no goodbye
    drops++;
    await sleep(1000 + ((i * 1300 + round * 1700) % 9000));
    fan = await join(fan.seqs.at(-1) ?? match.lastSeq, fan);
  }
  await sleep(3500);
  fan.ws.close();
  return fan.seqs;
}
const [dropped] = await Promise.all([
  Promise.all(Array.from({ length: DROPPERS }, (_, i) => dropper(i))),
  sleep(WATCH_MS),
]);
await sleep(1000); // let the last ball reach everyone
for (const f of fans) f.ws.close();

const inOrder = (seqs: number[]) => seqs[0] === match.lastSeq + 1 && seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1);
const seen = [...new Set(fans.flatMap((f) => [...f.arrivals.keys()]))].filter((s) => s > start).sort((a, b) => a - b);
const spread: number[] = [];
const total: number[] = [];
let missing = 0;
for (const seq of seen) {
  const times = fans.flatMap((f) => f.arrivals.get(seq) ?? []);
  missing += FANS - times.length;
  spread.push(Math.max(...times) - Math.min(...times));
  total.push(Math.max(...times) - bowledAt.get(seq)!);
}
const max = (list: number[]) => Math.max(...list);
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

const ordered = fans.every((f) => inOrder(f.seqs));
const replayed = dropped.every(inOrder);
console.log(`Balls bowled while watching: ${seen.length}, deliveries expected: ${seen.length * FANS}, missing: ${missing}, all in order: ${ordered}`);
console.log(`First fan to last fan: median ${median(spread)} ms, worst ${max(spread)} ms`);
console.log(`Stored in the database to reaching the last fan: median ${median(total)} ms, worst ${max(total)} ms (needs this computer's clock to be right)`);
console.log(`Reconnects: ${drops} drops by ${DROPPERS} fans, every missed ball replayed once and in order: ${replayed}`);
const pass = seen.length > 0 && missing === 0 && ordered && replayed && max(spread) < 1000 && max(total) < 1000;
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
