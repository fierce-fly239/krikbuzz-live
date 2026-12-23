import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage } from "../../src/shared/messages";
import { api, type User } from "./api";
import { LoadFailed } from "./Predict";

interface Props { matchId: string; messages: ChatMessage[] | null; failed: boolean; onRetry: () => void; user: User | null; onLogin: () => void }

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function Chat({ matchId, messages, failed, onRetry, user, onLogin }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);

  // Follow new messages, unless the fan has scrolled up to read older ones.
  useEffect(() => {
    if (atBottom.current) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/matches/${encodeURIComponent(matchId)}/chat`, { body: { text } });
      setText(""); // the message itself arrives over WebSocket, like everyone else's
      atBottom.current = true;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card chat" aria-labelledby="chat-title">
      <h3 id="chat-title">Fan chat</h3>
      {messages === null ? (
        failed ? <LoadFailed what="the chat" onRetry={onRetry} /> : <p className="muted" role="status">Loading…</p>
      ) : messages.length === 0 ? (
        <p className="muted">No messages yet. Say something about the match!</p>
      ) : (
        <ol
          ref={list}
          role="log"
          aria-label="Chat messages"
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {messages.map((m) => (
            <li key={m.id} className={m.user.id === user?.id ? "mine" : undefined}>
              <span className="chat-meta">{m.user.name} · {time(m.at)}</span>
              <span className="chat-text">{m.text}</span>
            </li>
          ))}
        </ol>
      )}
      {user ? (
        <form className="chat-form" onSubmit={(e) => void send(e)}>
          <label className="sr-only" htmlFor="chat-text">Your message</label>
          <input
            id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} autoComplete="off"
            placeholder="Say something" enterKeyHint="send" aria-describedby={error ? "chat-error" : undefined}
          />
          <button type="submit" disabled={busy || !text.trim()}>Send</button>
        </form>
      ) : (
        <button onClick={onLogin}>Log in to chat</button>
      )}
      {error && <p id="chat-error" className="error" role="alert">{error}</p>}
    </section>
  );
}
