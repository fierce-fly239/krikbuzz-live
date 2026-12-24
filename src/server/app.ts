import express from "express";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { askRouter } from "./routes/ask.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { matchesRouter } from "./routes/matches.js";
import { predictionsRouter } from "./routes/predictions.js";
import { errorHandler } from "./errors.js";

const clientDir = fileURLToPath(new URL("../client", import.meta.url));

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Render's proxy adds the caller's address; without this every fan would look like the proxy.
  app.set("trust proxy", true);
  app.use(express.json({ limit: "10kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/matches", predictionsRouter);
  app.use("/api/matches", chatRouter);
  app.use("/api/matches", askRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // The built React client (dist/client) is served from the same origin as the API.
  if (existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get(/^(?!\/(api|ws)\b).*/, (_req, res) => res.sendFile("index.html", { root: clientDir }));
  }

  app.use(errorHandler);
  return app;
}
