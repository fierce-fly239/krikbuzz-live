import { useEffect, useState } from "react";
import { api } from "./api";

const UNTIL_KEY = "krikbuzz.alertsUntil";
const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Turns wicket notifications on or off. They arrive even when the app is closed. */
export function Alerts({ matchId, loop }: { matchId: string; loop: number }) {
  // The server stops sending after this replay of the match, so the button goes back to "off" then too.
  const [until, setUntil] = useState(() => Number(localStorage.getItem(UNTIL_KEY) ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/matches/${encodeURIComponent(matchId)}/alerts`;
  const on = until >= loop;

  useEffect(() => {
    // The fan may have blocked notifications in the browser since the last visit.
    if (supported && Notification.permission !== "granted") save(0);
  }, []);

  function save(loop: number) {
    setUntil(loop);
    if (loop) localStorage.setItem(UNTIL_KEY, String(loop));
    else localStorage.removeItem(UNTIL_KEY);
  }

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      const { pushManager } = await navigator.serviceWorker.ready;
      const existing = await pushManager.getSubscription();
      if (on) {
        if (existing) {
          await api(path, { method: "DELETE", body: { endpoint: existing.endpoint } });
          await existing.unsubscribe();
        }
        return save(0);
      }
      if ((await Notification.requestPermission()) !== "granted") {
        return setError("Notifications are blocked. Allow them for this site in your browser settings.");
      }
      const { key } = await api<{ key: string }>("/api/alerts/key");
      const subscription = existing ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
      const { endpoint, keys } = subscription.toJSON();
      const { untilLoop } = await api<{ untilLoop: number }>(path, { body: { endpoint, keys } });
      save(untilLoop);
    } catch (err) {
      setError(`Couldn't change wicket alerts. ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return null;
  return (
    <div className="alerts">
      <button type="button" className="quiet" aria-pressed={on} disabled={busy} onClick={() => void toggle()}>
        {busy ? (on ? "Turning off…" : "Turning on…") : on ? "Wicket alerts on" : "Get wicket alerts"}
      </button>
      {on && <small className="muted">For this match and the next one</small>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
