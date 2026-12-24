import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose root is client/.
export default defineConfig({
  test: {
    root: ".",
    include: ["tests/**/*.test.ts"],
    // Always the local database, never the one in .env. API tests skip themselves if it isn't running.
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz",
      DATABASE_CA: "",
      JWT_SECRET: "test-secret",
      // No real AI calls from tests.
      GEMINI_API_KEY: "",
      GROQ_API_KEY: "",
    },
  },
});
