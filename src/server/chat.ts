import type { ChatMessage } from "../shared/messages.js";
import type { AuthUser } from "./auth.js";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";
import { publish } from "./hub.js";
import { hasBannedWord } from "./wordlist.js";

const HISTORY = 50;

/** Throws 422 if the text is abusive. */
async function moderate(text: string): Promise<void> {
  if (hasBannedWord(text)) throw new HttpError(422, "That message breaks the chat rules. Keep it friendly.");
}

/** Checks, stores, then sends the message to every fan of the match. A blocked message is never stored. */
export async function postChat(matchId: string, user: AuthUser, text: string): Promise<ChatMessage> {
  await moderate(text);
  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    "INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at",
    [matchId, user.id, text],
  );
  const message: ChatMessage = {
    type: "chat", id: Number(rows[0].id), matchId, user: { id: user.id, name: user.name }, text, at: rows[0].created_at.toISOString(),
  };
  publish(matchId, message);
  return message;
}

/** The latest messages, oldest first. */
export async function recentChat(matchId: string): Promise<ChatMessage[]> {
  const { rows } = await pool.query<{ id: string; user_id: number; name: string; text: string; created_at: Date }>(
    `SELECT c.id, c.user_id, u.name, c.text, c.created_at FROM chat_messages c JOIN users u ON u.id = c.user_id
      WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`,
    [matchId, HISTORY],
  );
  return rows.reverse().map((r) => ({
    type: "chat", id: Number(r.id), matchId, user: { id: r.user_id, name: r.name }, text: r.text, at: r.created_at.toISOString(),
  }));
}
