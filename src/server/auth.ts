import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { RequestHandler } from "express";
import { config } from "./config.js";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";

export type Role = "fan" | "admin";
export interface AuthUser { id: number; email: string; name: string; role: Role }

declare global {
  namespace Express {
    interface Request { user?: AuthUser }
  }
}

export const hashPassword = (password: string) => bcrypt.hash(password, 10);
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: String(user.id), role: user.role }, config.jwtSecret, { expiresIn: "7d" });
}

/** Reads the Bearer token and loads the user from the DB, so a role change applies at once. */
export async function userFromToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    const { rows } = await pool.query<AuthUser>(
      "SELECT id, email, name, role FROM users WHERE id = $1",
      [Number(payload.sub)],
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : undefined;
  const user = await userFromToken(token);
  if (!user) return next(new HttpError(401, "Log in first"));
  req.user = user;
  next();
};

export function requireRole(role: Role): RequestHandler {
  return (req, _res, next) => {
    if (req.user?.role !== role) return next(new HttpError(403, `Only ${role}s can do this`));
    next();
  };
}

/** Creates the demo admin and fan from env vars if they don't exist yet. */
export async function seedDemoUsers(): Promise<void> {
  const seeds = [
    { ...config.admin, name: "Demo Admin", role: "admin" },
    { ...config.fan, name: "Demo Fan", role: "fan" },
  ];
  for (const s of seeds) {
    if (!s.email || !s.password) continue;
    await pool.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING`,
      [s.email.toLowerCase(), s.name, await hashPassword(s.password), s.role],
    );
  }
}
