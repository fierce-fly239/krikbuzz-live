import { readFileSync, existsSync } from "node:fs";

// Load .env in local dev; on Render the variables come from the dashboard.
if (existsSync(".env")) process.loadEnvFile(".env");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: required("DATABASE_URL"),
  databaseCa: process.env.DATABASE_CA?.replace(/\\n/g, "\n") || undefined,
  jwtSecret: required("JWT_SECRET"),
  admin: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  geminiKey: process.env.GEMINI_API_KEY,
  groqKey: process.env.GROQ_API_KEY,
  fan: { email: process.env.FAN_EMAIL, password: process.env.FAN_PASSWORD },
};

export function readSchema(): string {
  return readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
}
