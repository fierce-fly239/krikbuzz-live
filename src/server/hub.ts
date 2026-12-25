import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer, WebSocket } from "ws";
import { ballsAfter, getMatch } from "./balls.js";

/** Any message the hub fans out. Only balls carry a seq that must arrive in order. */
export interface HubMessage { type: string; seq?: number }

interface Fan {
  ws: WebSocket;
  matchId: string;
  /** While true, live messages wait in `pending` so they can't overtake the replay. */
  replaying: boolean;
  pending: HubMessage[];
  lastSeq: number;
  alive: boolean;
}

const HEARTBEAT_MS = 30_000;
// A fan this far behind on a slow phone gets dropped and replays on reconnect, instead of eating server memory.
const MAX_BUFFERED_BYTES = 1_000_000;

// About 200 KB, well under the limit above.
const REPLAY_PAGE = 500;

const rooms = new Map<string, Set<Fan>>();
const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

/** Sends one message to every fan of a match. The JSON is built once, not once per fan. */
export function publish(matchId: string, message: HubMessage): void {
  const fans = rooms.get(matchId);
  if (!fans) return;
  const data = JSON.stringify(message);
  for (const fan of fans) {
    if (fan.replaying) fan.pending.push(message);
    // This fan is missing balls, e.g. ones bowled by the old instance during a deploy: fetch them first.
    else if (message.type === "ball" && message.seq! > fan.lastSeq + 1) void catchUp(fan);
    else deliver(fan, message, data);
  }
}

function deliver(fan: Fan, message: HubMessage, data = JSON.stringify(message)): void {
  if (fan.ws.readyState !== WebSocket.OPEN) return;
  if (message.type === "ball") {
    // Dedupe: a ball already sent during replay is not sent again.
    if (message.seq! <= fan.lastSeq) return;
    fan.lastSeq = message.seq!;
  }
  if (fan.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    fan.ws.terminate();
    return;
  }
  fan.ws.send(data);
}

function reject(socket: Duplex, status: number, text: string) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * WebSocket at /ws?matchId=<id>&since=<seq>.
 * With `since`, the fan first gets every stored ball after that seq, in order, then live balls.
 * Live balls that arrive during the replay are held back and deduped by seq.
 */
export function attachHub(server: Server): () => void {
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Without a listener, a caller that hangs up while we look up the match would crash the server.
    socket.on("error", () => socket.destroy());
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== "/ws") return reject(socket, 404, "Not Found");
      const matchId = url.searchParams.get("matchId") ?? "";
      const sinceParam = url.searchParams.get("since");
      const since = sinceParam === null || sinceParam === "" ? null : Number(sinceParam);
      if (!matchId || (since !== null && (!Number.isSafeInteger(since) || since < 0))) {
        return reject(socket, 400, "Bad Request");
      }
      const match = await getMatch(matchId);
      if (!match) return reject(socket, 404, "Not Found");
      wss.handleUpgrade(req, socket, head, (ws) => void onConnect(ws, matchId, since, Number(match.last_seq)));
    })().catch((err) => {
      console.error("[hub] upgrade", err);
      reject(socket, 500, "Internal Server Error");
    });
  });

  const heartbeat = setInterval(() => {
    for (const fans of rooms.values()) {
      for (const fan of fans) {
        if (!fan.alive) {
          fan.ws.terminate();
          continue;
        }
        fan.alive = false;
        fan.ws.ping();
      }
    }
  }, HEARTBEAT_MS);

  return () => {
    clearInterval(heartbeat);
    // 1012 = service restart: clients reconnect with their last seq and replay what they missed.
    for (const fans of rooms.values()) for (const fan of fans) fan.ws.close(1012, "Server restarting");
    wss.close();
  };
}

async function onConnect(ws: WebSocket, matchId: string, since: number | null, lastSeqAtConnect: number) {
  const fan: Fan = { ws, matchId, replaying: since !== null, pending: [], lastSeq: since ?? lastSeqAtConnect, alive: true };
  // Join the room before reading the replay, so no ball can fall in the gap between the two.
  let fans = rooms.get(matchId);
  if (!fans) rooms.set(matchId, (fans = new Set()));
  fans.add(fan);

  ws.on("pong", () => (fan.alive = true));
  ws.on("close", () => {
    fans.delete(fan);
    if (fans.size === 0) rooms.delete(matchId);
  });
  ws.on("error", () => ws.terminate());
  ws.on("message", (raw) => {
    fan.alive = true;
    let msg: { type?: unknown } | null; // "null" is valid JSON too
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    // Browsers can't send WebSocket pings, so the client sends this every 30 s to keep proxies from idling us out.
    if (msg?.type === "ping") ws.send(JSON.stringify({ type: "pong" }));
  });

  ws.send(JSON.stringify({ type: "hello", matchId, lastSeq: lastSeqAtConnect, since }));
  if (since !== null) await catchUp(fan);
}

/** Sends every stored ball after fan.lastSeq in order, then whatever went live meanwhile. */
async function catchUp(fan: Fan): Promise<void> {
  const { ws } = fan;
  fan.replaying = true;
  try {
    let replayed = 0;
    for await (const page of ballsAfter(fan.matchId, fan.lastSeq, REPLAY_PAGE)) {
      for (const ball of page) deliver(fan, ball);
      replayed += page.length;
      // A slow phone sets the pace. If it is gone, the heartbeat closes the socket and this ends.
      while (ws.bufferedAmount > 0 && ws.readyState === WebSocket.OPEN) await sleep(20);
      if (ws.readyState !== WebSocket.OPEN) return;
    }
    for (const message of fan.pending) deliver(fan, message);
    ws.send(JSON.stringify({ type: "synced", replayed, lastSeq: fan.lastSeq }));
  } catch (err) {
    console.error("[hub] replay", err);
    ws.close(1011, "Replay failed");
  } finally {
    fan.pending = [];
    fan.replaying = false;
  }
}
