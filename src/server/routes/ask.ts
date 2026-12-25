import { Router } from "express";
import { z } from "zod";
import { ask } from "../ai/ask.js";
import { latestSummary } from "../ai/summary.js";
import { findMatch } from "../balls.js";
import { tooMany } from "../errors.js";
import { createRateLimiter } from "../rateLimit.js";

export const askRouter = Router();

const askBody = z.object({ question: z.string().trim().min(1).max(200) });

// Asking needs no login, so the limit is per address. Fans behind one Wi-Fi share it, so it is generous.
const hitAsk = createRateLimiter(20, 60_000);

askRouter.post("/:id/ask", async (req, res) => {
  const { question } = askBody.parse(req.body);
  const match = await findMatch(req.params.id);
  const waitMs = hitAsk(req.ip ?? "unknown");
  if (waitMs > 0) throw tooMany(res, waitMs, "That's a lot of questions!");
  res.json({ answer: await ask(match, question) });
});

askRouter.get("/:id/summary", async (req, res) => {
  res.json({ summary: await latestSummary(await findMatch(req.params.id)) });
});
