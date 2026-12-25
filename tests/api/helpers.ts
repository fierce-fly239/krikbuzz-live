// Runs the real Express app against the local Postgres, on a throwaway match so the demo match is untouched.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createApp } from "../../src/server/app";
import { signToken, type AuthUser, type Role } from "../../src/server/auth";
import { recordBall } from "../../src/server/balls";
import { attachHub, publish } from "../../src/server/hub";
import { migrate, pool } from "../../src/server/db";
import { applyDelivery, createScorecard, positionOf, type Delivery } from "../../src/shared/cricket";

export const dbUp = await pool.query("SELECT 1").then(() => true, () => false);
if (!dbUp) console.warn("No local Postgres: API tests skipped. See README to start one.");

export async function startApi() {
  await migrate();
  const server: Server = createServer(createApp());
  const closeHub = attachHub(server);
  await new Promise<void>((done) => server.listen(0, done));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const matchId = `test-${randomUUID()}`;
  const userIds: number[] = [];
  await pool.query("INSERT INTO matches (id, title, team_a, team_b) VALUES ($1, 'Test', 'A', 'B')", [matchId]);

  const card = createScorecard(["A", "B"]);
  let idx = 0;

  return {
    base,
    matchId,
    async user(role: Role = "fan"): Promise<{ id: number; token: string }> {
      const { rows } = await pool.query<AuthUser>(
        "INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Test Fan', 'x', $2) RETURNING id, email, name, role",
        [`${randomUUID()}@test.local`, role],
      );
      userIds.push(rows[0].id);
      return { id: rows[0].id, token: signToken(rows[0]) };
    },
    async call(method: string, path: string, token?: string, body?: unknown) {
      const res = await fetch(`${base}/api/matches/${matchId}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, headers: res.headers, body: await res.json() };
    },
    /** Bowls one ball: runs off the bat, or a wide. */
    async bowl(runs: number | "wd") {
      const d: Delivery = {
        innings: 1, batter: "x", nonStriker: "y", bowler: "z",
        runsBat: runs === "wd" ? 0 : runs, extras: runs === "wd" ? 1 : 0, extraType: runs === "wd" ? "wd" : null,
        wicketKind: null, playerOut: null, fielder: null,
      };
      const pos = positionOf(card, d);
      applyDelivery(card, d);
      return recordBall({ matchId, loop: 1, scriptIdx: idx++, ...pos, delivery: d, inn: card.innings[0] });
    },
    /** Opens a socket and collects every message it gets. */
    async socket(query = "") {
      const ws = new WebSocket(`${base.replace("http", "ws")}/ws?matchId=${matchId}${query}`);
      const messages: any[] = [];
      ws.on("message", (raw) => messages.push(JSON.parse(raw.toString())));
      await new Promise((done, fail) => ws.once("open", done).once("error", fail));
      return {
        ws,
        messages,
        async waitFor(type: string, count = 1) {
          const got = () => messages.filter((m) => m.type === type);
          for (let i = 0; i < 100 && got().length < count; i++) await new Promise((r) => setTimeout(r, 20));
          return got();
        },
      };
    },
    publish: (message: { type: string; seq?: number }) => publish(matchId, message),
    async stop() {
      closeHub();
      for (const table of ["predictions", "chat_messages", "balls"]) await pool.query(`DELETE FROM ${table} WHERE match_id = $1`, [matchId]);
      await pool.query("DELETE FROM matches WHERE id = $1", [matchId]);
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
      await new Promise((done) => server.close(done));
      await pool.end();
    },
  };
}
