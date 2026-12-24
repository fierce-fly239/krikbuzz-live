import { useState, type FormEvent } from "react";
import { api } from "./api";

const SUGGESTIONS = ["Who is the top scorer?", "Who is the best bowler?", "What happened in the last over?"];

export function Ask({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState<{ question: string; answer: string } | null>(null);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    setReply(null);
    try {
      const { answer } = await api<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, { body: { question: text } });
      setReply({ question: text, answer });
      setQuestion("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(question);
  }

  return (
    <section className="card ask" aria-labelledby="ask-title">
      <h3 id="ask-title">Ask the match</h3>
      <p className="muted">Answers come only from this match's data.</p>
      <form className="ask-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="ask-text">Your question</label>
        <input
          id="ask-text" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} autoComplete="off"
          placeholder="Who is the top scorer?" enterKeyHint="send" aria-describedby={error ? "ask-error" : undefined}
        />
        <button type="submit" disabled={busy || !question.trim()}>Ask</button>
      </form>
      <div className="answer" aria-live="polite">
        {busy ? "Checking the match…" : reply && <><small>{reply.question}</small>{reply.answer}</>}
      </div>
      {error && <p id="ask-error" className="error" role="alert">{error}</p>}
      <div className="suggestions" role="group" aria-label="Suggested questions">
        {SUGGESTIONS.map((s) => <button key={s} type="button" disabled={busy} onClick={() => void send(s)}>{s}</button>)}
      </div>
    </section>
  );
}
