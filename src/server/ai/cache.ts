import { createHash } from "node:crypto";
import { pool } from "../db.js";

export const cacheKey = (kind: string, facts: string) => `${kind}:${createHash("sha256").update(facts).digest("hex").slice(0, 32)}`;

export async function readCache(key: string): Promise<string | null> {
  const { rows } = await pool.query<{ text: string }>("SELECT text FROM ai_cache WHERE key = $1", [key]);
  return rows[0]?.text ?? null;
}

export async function writeCache(key: string, text: string, provider: string): Promise<void> {
  await pool.query("INSERT INTO ai_cache (key, text, provider) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET text = excluded.text, provider = excluded.provider", [key, text, provider]);
}
