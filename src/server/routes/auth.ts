import { Router } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { checkPassword, hashPassword, requireAuth, signToken, type AuthUser } from "../auth.js";
import { HttpError, tooMany } from "../errors.js";
import { createRateLimiter } from "../rateLimit.js";
import { hasBannedWord } from "../wordlist.js";

const signupBody = z.object({
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(100),
  name: z.string().trim().min(1).max(50),
});
const loginBody = z.object({
  email: z.string().min(1).max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(100),
});

export const authRouter = Router();

// Generous, because a whole college can share one address.
const hitSignup = createRateLimiter(100, 10 * 60_000);
// Slows down password guessing. Per address and account, so nobody can lock another fan out.
const hitLogin = createRateLimiter(20, 60_000);

authRouter.post("/signup", async (req, res) => {
  const { email, password, name } = signupBody.parse(req.body);
  const waitMs = hitSignup(req.ip ?? "unknown");
  if (waitMs > 0) throw tooMany(res, waitMs, "Too many new accounts from here.");
  // Names show up in chat and on the leaderboard, so they follow the chat rules.
  if (hasBannedWord(name)) throw new HttpError(422, "Please pick a different name");
  const { rows } = await pool.query<AuthUser>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [email, name, await hashPassword(password)],
  );
  if (!rows[0]) throw new HttpError(409, "An account with this email already exists");
  res.status(201).json({ token: signToken(rows[0]), user: rows[0] });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = loginBody.parse(req.body);
  const waitMs = hitLogin(`${req.ip} ${email}`);
  if (waitMs > 0) throw tooMany(res, waitMs, "Too many login tries.");
  const { rows } = await pool.query<AuthUser & { password_hash: string }>(
    "SELECT id, email, name, role, password_hash FROM users WHERE email = $1",
    [email],
  );
  const found = rows[0];
  if (!found || !(await checkPassword(password, found.password_hash))) {
    throw new HttpError(401, "Wrong email or password");
  }
  const { password_hash: _, ...user } = found;
  res.json({ token: signToken(user), user });
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});
