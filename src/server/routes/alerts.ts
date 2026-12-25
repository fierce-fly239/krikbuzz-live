import { Router } from "express";
import { z } from "zod";
import { alertsPublicKey, isPushEndpoint, subscribe, unsubscribe } from "../alerts.js";
import { findMatch } from "../balls.js";
import { tooMany } from "../errors.js";
import { createRateLimiter } from "../rateLimit.js";

export const alertsRouter = Router();

/** A base64url value that decodes to exactly `bytes` bytes. */
const key = (bytes: number) => z.base64url().refine((v) => Buffer.from(v, "base64url").length === bytes, "wrong length");
const endpoint = z.string().max(1000).refine(isPushEndpoint, "not a known push service");
const subscription = z.object({ endpoint, keys: z.object({ p256dh: key(65), auth: key(16) }) });

const hitSubscribe = createRateLimiter(20, 60_000);

/** The key a browser needs before it can subscribe. */
alertsRouter.get("/alerts/key", (_req, res) => {
  res.json({ key: alertsPublicKey });
});

alertsRouter.post("/matches/:id/alerts", async (req, res) => {
  const body = subscription.parse(req.body);
  const match = await findMatch(req.params.id);
  const waitMs = hitSubscribe(req.ip ?? "unknown");
  if (waitMs > 0) throw tooMany(res, waitMs, "Too many tries.");
  res.status(201).json({ untilLoop: await subscribe(match.id, body) });
});

alertsRouter.delete("/matches/:id/alerts", async (req, res) => {
  await unsubscribe(z.object({ endpoint }).parse(req.body).endpoint);
  res.json({ ok: true });
});
