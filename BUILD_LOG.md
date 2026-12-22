# Build log

Every bug hit while building, what broke, why, and the fix.

## 21 Dec 2026

- **Aiven project name taken.** Creating the project as `krikbuzz-live` failed with "New project name is not available".
  Aiven project names are global across all accounts. Fix: named it `krikbuzz-live-vk`.
- **First commit of the server did not build on its own.** `app.ts` imported `routes/auth.ts`, which landed one
  commit later. Harmless for the deploy (Render builds the tip), noted so history reads honestly.

## 22 Dec 2026

- **`vitest` found no tests.** It picked up `vite.config.ts`, whose `root` is `client/`, so it searched only there.
  Fix: a separate `vitest.config.ts` with the repo root and `tests/**/*.test.ts`.
- **Shared scoring code outside the server build.** The client and server both need the scoring rules, but the
  server `tsconfig` had `rootDir: src/server`. Fix: `rootDir: src`, build `src/server` and `src/shared` into `dist/`.
- **Crease showed the wrong bowler.** It took the last bowler in the bowling card, which is ordered by first
  appearance, not the bowler of the current over. Spotted on the live link at 11.4 overs. Fix: the scorecard now
  tracks `bowler` (who bowled the last ball) and the crease reads that; covered by a unit test.
- **Two instances bowling at once.** Render starts the new instance before stopping the old one on every deploy,
  so two simulators could hand out balls together. Fix: only the holder of a Postgres advisory lock bowls; the
  other waits and takes over when the lock is freed. Tested locally: second instance answers `503` to simulate,
  takes over within 2 s of the first stopping, and the seq has no gaps or duplicates.
