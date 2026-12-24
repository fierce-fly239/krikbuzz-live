import { useCallback, useEffect, useRef, useState } from "react";
import type { BallMessage, ChatMessage, CommentaryMessage, LeaderboardRow, MatchInfo, SummaryMessage } from "../../src/shared/messages";
import { api } from "./api";

export type FeedStatus = "loading" | "syncing" | "live" | "reconnecting" | "error";

interface MatchState { match: MatchInfo; balls: BallMessage[] }

const PING_MS = 30_000;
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

    function addBall(ball: BallMessage) {
      if (ball.seq <= lastSeq.current) return; // already have it
      lastSeq.current = ball.seq;
      setData((prev) => {
        if (!prev) return prev;
        const sameLoop = prev.balls.length === 0 || prev.balls[0].loop === ball.loop;
        // A new loop of the demo match starts a fresh scorecard.
        return { ...prev, balls: sameLoop ? [...prev.balls, ball] : [ball] };
      });
    }

    function addCommentary({ seq, text }: CommentaryMessage) {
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
      setStatus((s) => (s === "loading" ? "syncing" : s));

      socket.onopen = () => {
        pingTimer = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send('{"type":"ping"}'), PING_MS);
      };
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data as string);
        if (msg.type === "ball") addBall(msg as BallMessage);
        else if (msg.type === "commentary") addCommentary(msg as CommentaryMessage);
        else if (msg.type === "summary") setSummary(msg as SummaryMessage);
        else if (msg.type === "chat") setChat((prev) => mergeChat(prev ?? [], [msg as ChatMessage]));
        else if (msg.type === "leaderboard") setLeaderboard(msg.leaderboard as LeaderboardRow[]);
        else if (msg.type === "synced") {
          failures = 0;
          setStatus("live");
          void loadSide();
        }
      };
      socket.onclose = () => {
        clearInterval(pingTimer);
        if (stopped || ws !== socket) return;
        setStatus("reconnecting");
        scheduleReconnect();
      };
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
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        failures = 0;
        clearTimeout(retryTimer);
        connect();
      }
    }

    void load();
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      window.removeEventListener("online", onOnline);
      ws?.close();
    };
  }, [matchId, attempt, loadSide]);

  const retry = () => {
    setStatus("loading");
    setError("");
    setAttempt((n) => n + 1);
  };

  return { data, status, error, retry, chat, leaderboard, summary, sideError, retrySide: loadSide };
}
