import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { findMatch } from "../balls.js";
import { postChat, recentChat } from "../chat.js";
import { HttpError } from "../errors.js";
import { createRateLimiter } from "../rateLimit.js";

export const chatRouter = Router();

const chatBody = z.object({ text: z.string().trim().min(1).max(280) });

// Blocked messages count too, so nobody can hammer the moderation.
const hitChat = createRateLimiter(5, 10_000);

chatRouter.post("/:id/chat", requireAuth, async (req, res) => {
  const { text } = chatBody.parse(req.body);
  const match = await findMatch(String(req.params.id));
  const waitMs = hitChat(req.user!.id);
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    res.set("Retry-After", String(seconds));
    throw new HttpError(429, `Slow down: 5 messages per 10 seconds. Try again in ${seconds} s`);
  }
  res.status(201).json({ message: await postChat(match.id, req.user!, text) });
});

chatRouter.get("/:id/chat", async (req, res) => {
  const match = await findMatch(req.params.id);
  res.json({ messages: await recentChat(match.id) });
});
