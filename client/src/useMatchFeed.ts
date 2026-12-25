import { useCallback, useEffect, useRef, useState } from "react";
import type { BallMessage, ChatMessage, CommentaryMessage, LeaderboardRow, MatchInfo, SummaryMessage } from "../../src/shared/messages";
import { api } from "./api";
import { saveScorecard } from "./offline";

export type FeedStatus = "loading" | "syncing" | "live" | "reconnecting" | "error";

export interface MatchState { match: MatchInfo; balls: BallMessage[] }

const PING_MS = 10_000;
// A ball or a pong comes at least every 10 s, so this much silence means the connection is dead.
const SILENT_MS = 25_000;
const CHAT_KEPT = 100;

/** Merges by id, so a message that arrives over both REST and WebSocket shows once. */
function mergeChat(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...a, ...b].map((m) => [m.id, m]));
  return [...byId.values()].sort((x, y) => x.id - y.id).slice(-CHAT_KEPT);
}

/**
 * Loads the match, then keeps it live over WebSocket.
 * After any drop it reconnects with the last seq it has, so the server replays every missed ball first.
 */
export function useMatchFeed(matchId: string) {
  const [data, setData] = useState<MatchState | null>(null);
  const [status, setStatus] = useState<FeedStatus>("loading");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const lastSeq = useRef(0);
  // null = still loading
  const [chat, setChat] = useState<ChatMessage[] | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [summary, setSummary] = useState<SummaryMessage | null>(null);
  const [sideError, setSideError] = useState(false);

  /** Chat, leaderboard and summary are not replayed over WebSocket, so they are fetched again after every (re)connect. */
  const loadSide = useCallback(async () => {
    const path = `/api/matches/${encodeURIComponent(matchId)}`;
    try {
      const [c, l, s] = await Promise.all([
        api<{ messages: ChatMessage[] }>(`${path}/chat`),
        api<{ leaderboard: LeaderboardRow[] }>(`${path}/leaderboard`),
        api<{ summary: SummaryMessage | null }>(`${path}/summary`),
      ]);
      setChat((prev) => mergeChat(prev ?? [], c.messages));
      setLeaderboard(l.leaderboard);
      setSummary(s.summary);
      setSideError(false);
    } catch {
      setSideError(true);
    }
  }, [matchId]);

  useEffect(() => {
    let stopped = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let failures = 0;
    let lastHeard = 0;
    // Missed balls wait here until the replay is done, so hours of them cost one screen update, not thousands.
    let replay: BallMessage[] | null = null;

    function addBalls(incoming: BallMessage[]) {
      const fresh = incoming.filter((b) => b.seq > lastSeq.current); // the rest we already have
      if (!fresh.length) return;
      const { seq, loop } = fresh[fresh.length - 1];
      lastSeq.current = seq;
      // A new loop of the demo match starts a fresh scorecard.
      setData((prev) => prev && { ...prev, balls: [...prev.balls, ...fresh].filter((b) => b.loop === loop) });
    }

    function addCommentary({ seq, text }: CommentaryMessage) {
      const waiting = replay?.find((b) => b.seq === seq);
      if (waiting) waiting.commentary = text;
      setData((prev) => prev && { ...prev, balls: prev.balls.map((b) => (b.seq === seq ? { ...b, commentary: text } : b)) });
    }

    function scheduleReconnect() {
      if (stopped) return;
      clearTimeout(retryTimer);
      const delay = Math.min(10_000, 500 * 2 ** failures) + Math.random() * 500;
      failures += 1;
      retryTimer = setTimeout(connect, delay);
    }

    function connect() {
      if (stopped) return;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${proto}//${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq.current}`);
      ws = socket;
      lastHeard = Date.now();
      replay = [];
      setStatus((s) => (s === "loading" ? "syncing" : s));

      socket.onopen = () => {
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (!dropIfDead() && socket.readyState === WebSocket.OPEN) socket.send('{"type":"ping"}');
        }, PING_MS);
      };
      socket.onmessage = (event) => {
        if (ws !== socket) return;
        lastHeard = Date.now();
        const msg = JSON.parse(event.data as string);
        if (msg.type === "ball") {
          if (replay) replay.push(msg as BallMessage);
          else addBalls([msg as BallMessage]);
        }
        else if (msg.type === "commentary") addCommentary(msg as CommentaryMessage);
        else if (msg.type === "summary") setSummary(msg as SummaryMessage);
        else if (msg.type === "chat") setChat((prev) => mergeChat(prev ?? [], [msg as ChatMessage]));
        else if (msg.type === "leaderboard") setLeaderboard(msg.leaderboard as LeaderboardRow[]);
        else if (msg.type === "synced") {
          failures = 0;
          addBalls(replay ?? []);
          replay = null;
          setStatus("live");
          void loadSide();
        }
      };
      socket.onclose = () => {
        if (stopped || ws !== socket) return;
        clearInterval(pingTimer);
        setStatus("reconnecting");
        setSideError(true);
        scheduleReconnect();
      };
    }

    function reconnectNow() {
      failures = 0;
      clearTimeout(retryTimer);
      connect();
    }

    /** A phone that slept or changed network can hold a socket that looks open but is dead. */
    function dropIfDead(): boolean {
      if (!ws || ws.readyState !== WebSocket.OPEN || Date.now() - lastHeard < SILENT_MS) return false;
      const dead = ws;
      setStatus("reconnecting");
      reconnectNow(); // replaces `ws` first, so the old socket's late events are ignored
      dead.close();
      return true;
    }

    async function load() {
      try {
        const state = await api<MatchState>(`/api/matches/${encodeURIComponent(matchId)}`);
        if (stopped) return;
        lastSeq.current = state.balls.at(-1)?.seq ?? state.match.lastSeq;
        setData(state);
        setError("");
        connect();
      } catch (err) {
        if (stopped) return;
        setError((err as Error).message);
        setStatus("error");
      }
    }

    // Phones drop the socket when the network changes; reconnect at once instead of waiting out the backoff.
    function onOnline() {
      if (ws?.readyState === WebSocket.CLOSED) reconnectNow();
    }

    function onVisible() {
      if (document.visibilityState === "visible" && !dropIfDead()) onOnline();
    }

    void load();
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      ws?.close();
    };
  }, [matchId, attempt, loadSide]);

  // Saved for offline after every over, and when the fan leaves the app.
  const last = data?.balls.at(-1);
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => {
    const save = () => latest.current && saveScorecard(latest.current);
    save();
    document.addEventListener("visibilitychange", save);
    return () => document.removeEventListener("visibilitychange", save);
  }, [last?.loop, last?.innings, last?.over]);

  const retry = () => {
    setStatus("loading");
    setError("");
    setAttempt((n) => n + 1);
  };

  return { data, status, error, retry, chat, leaderboard, summary, sideError, retrySide: loadSide };
}
