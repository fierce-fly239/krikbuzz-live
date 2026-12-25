import type { MatchState } from "./useMatchFeed";

export function registerServiceWorker(): void {
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Offline mode is not available:", err));
  }
}

/** Keeps the scorecard for the next time the app is opened without a network. The name matches CACHE in sw.js. */
export function saveScorecard(state: MatchState): void {
  if (!("caches" in window)) return;
  void caches.open("krikbuzz-v1")
    .then((cache) => cache.put(`/api/matches/${encodeURIComponent(state.match.id)}`, Response.json(state)))
    .catch(() => undefined); // no space or private mode: the app works the same, just not offline
}
