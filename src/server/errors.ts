import type { ErrorRequestHandler, Response } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** A 429 that says how long to wait, in the message and in the Retry-After header. */
export function tooMany(res: Response, waitMs: number, message: string): HttpError {
  const seconds = Math.ceil(waitMs / 1000);
  res.set("Retry-After", String(seconds));
  return new HttpError(429, `${message} Try again in ${seconds} s`);
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err); // too late to answer: Express closes the connection
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  } else if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Body must be valid JSON" });
  } else if (err?.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: err.status === 413 ? "That is too long" : "Bad request" });
  } else {
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  }
};
