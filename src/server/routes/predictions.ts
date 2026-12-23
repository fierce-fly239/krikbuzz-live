import { Router } from "express";
import { z } from "zod";
import { OVERS } from "../../shared/cricket.js";
import { BUCKETS } from "../../shared/predictions.js";
import { requireAuth } from "../auth.js";
import { findMatch } from "../balls.js";
import { leaderboard, myPredictions, predict } from "../predictions.js";

export const predictionsRouter = Router();

const predictionBody = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(OVERS),
  bucket: z.enum(BUCKETS),
});

/** Predict the runs in the next over. 409 if that over is locked or already predicted. */
predictionsRouter.post("/:id/predictions", requireAuth, async (req, res) => {
  const { innings, over, bucket } = predictionBody.parse(req.body);
  const match = await findMatch(String(req.params.id));
  res.status(201).json({ prediction: await predict(match.id, req.user!.id, innings, over, bucket) });
});

predictionsRouter.get("/:id/predictions/me", requireAuth, async (req, res) => {
  const match = await findMatch(String(req.params.id));
  res.json(await myPredictions(match.id, req.user!.id));
});

predictionsRouter.get("/:id/leaderboard", async (req, res) => {
  const match = await findMatch(req.params.id);
  res.json({ leaderboard: await leaderboard(match.id) });
});
